// GPU procedural PBR texture factory. Each material is a GLSL "recipe" producing height, albedo,
// roughness, AO and metalness. We render albedo / normal / ORM into render targets, read them back,
// and build mipmapped, anisotropic DataTextures (or DataArrayTextures for terrain layers).
import * as THREE from 'three';

const LIB = /* glsl */`
precision highp float;
uniform vec2 uRes;
uniform float uMode;   // 0 albedo(sRGB)+height, 1 normal, 2 ORM
uniform float uSeed;
varying vec2 vUv;

float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031 + uSeed*0.0137); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973) + uSeed*0.011); p3 += dot(p3, p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }

// periodic value noise (period in cells)
float vnoise(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  float a = hash12(mod(i, per));
  float b = hash12(mod(i+vec2(1,0), per));
  float c = hash12(mod(i+vec2(0,1), per));
  float d = hash12(mod(i+vec2(1,1), per));
  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y);
}
// periodic gradient noise
float gnoise(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*f*(f*(f*6.0-15.0)+10.0);
  vec2 ga = hash22(mod(i, per))*2.0-1.0;
  vec2 gb = hash22(mod(i+vec2(1,0), per))*2.0-1.0;
  vec2 gc = hash22(mod(i+vec2(0,1), per))*2.0-1.0;
  vec2 gd = hash22(mod(i+vec2(1,1), per))*2.0-1.0;
  float va = dot(ga, f), vb = dot(gb, f-vec2(1,0)), vc = dot(gc, f-vec2(0,1)), vd = dot(gd, f-vec2(1,1));
  return 0.5 + 0.9*mix(mix(va,vb,u.x), mix(vc,vd,u.x), u.y);
}
float fbm(vec2 uv, float baseFreq, int oct){
  float s = 0.0, a = 0.5, n = 0.0; float f = baseFreq;
  for(int i=0;i<8;i++){ if(i>=oct) break; s += a*gnoise(uv*f, vec2(f)); n += a; a *= 0.5; f *= 2.0; }
  return s/n;
}
float ridge(vec2 uv, float baseFreq, int oct){
  float s = 0.0, a = 0.5, n = 0.0; float f = baseFreq;
  for(int i=0;i<8;i++){ if(i>=oct) break; float v = 1.0-abs(gnoise(uv*f, vec2(f))*2.0-1.0); s += a*v*v; n += a; a *= 0.5; f *= 2.0; }
  return s/n;
}
// periodic worley: returns (F1, F2, cellId)
vec3 worley(vec2 uv, float freq, float jitter){
  vec2 p = uv*freq; vec2 i = floor(p), f = fract(p);
  float f1 = 9.0, f2 = 9.0; float id = 0.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g = vec2(x,y); vec2 c = mod(i+g, vec2(freq));
    vec2 o = hash22(c)*jitter;
    float d = length(g+o-f);
    if(d<f1){ f2=f1; f1=d; id = hash12(c*1.7+3.1); } else if(d<f2){ f2=d; }
  }
  return vec3(f1,f2,id);
}
// periodic anisotropic worley (freq per axis, integers): returns (F1, F2, cellId)
vec3 worleyA(vec2 uv, vec2 freq, float jitter){
  vec2 p = uv*freq; vec2 i = floor(p), f = fract(p);
  float f1 = 9.0, f2 = 9.0; float id = 0.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g = vec2(x,y); vec2 c = mod(i+g, freq);
    vec2 o = 0.5 + (hash22(c)-0.5)*jitter;
    float d = length(g+o-f);
    if(d<f1){ f2=f1; f1=d; id = hash12(c*1.7+3.1); } else if(d<f2){ f2=d; }
  }
  return vec3(f1,f2,id);
}
vec3 toLinear(vec3 c){ return pow(c, vec3(2.2)); }
`;

const FOOT = /* glsl */`
void main(){
  vec2 uv = vUv;
  if(uMode < 0.5){
    Surf s = surf(uv);
    gl_FragColor = vec4(clamp(s.albedo,0.0,1.0), clamp(s.height,0.0,1.0));
  } else if(uMode < 1.5){
    vec2 e = 1.0/uRes;
    float hL = surf(uv-vec2(e.x,0.)).height, hR = surf(uv+vec2(e.x,0.)).height;
    float hD = surf(uv-vec2(0.,e.y)).height, hU = surf(uv+vec2(0.,e.y)).height;
    float k = NSTRENGTH;
    vec3 n = normalize(vec3((hL-hR)*k, (hD-hU)*k, 1.0));
    gl_FragColor = vec4(n*0.5+0.5, 1.0);
  } else {
    Surf s = surf(uv);
    gl_FragColor = vec4(clamp(s.ao,0.,1.), clamp(s.rough,0.03,1.), clamp(s.metal,0.,1.), clamp(s.alpha,0.,1.));
  }
}`;

// Recipes: albedo values are authored in sRGB (display) space.
export const RECIPES = {
  forestFloor: { n: 9.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float base = fbm(uv, 4.0, 5);
      // pine needle strands: stretched noise in several directions
      float needles = 0.0;
      for(int k=0;k<5;k++){
        float m = float(k) - 2.0; // integer shear keeps the tile periodic
        vec2 q = (mod(float(k),2.0) < 1.0) ? vec2(uv.x + uv.y*m, uv.y) : vec2(uv.y + uv.x*m, uv.x);
        float l = gnoise(vec2(q.x*160.0, q.y*20.0), vec2(160.0,20.0));
        float strand = smoothstep(0.84, 0.95, gnoise(vec2(q.x*140.0, q.y*16.0), vec2(140.0,16.0)) );
        needles = max(needles, strand * (0.6+0.4*l));
      }
      vec3 w = worley(uv, 10.0, 1.0);
      float twig = smoothstep(0.05, 0.0, abs(gnoise(uv*vec2(24.,3.),vec2(24.,3.))-0.5)) * step(0.82, hash12(floor(uv*12.)));
      float h = base*0.55 + needles*0.35 + (1.0-w.x)*0.15 + twig*0.2;
      vec3 duff = mix(vec3(0.16,0.11,0.07), vec3(0.27,0.19,0.12), base);
      vec3 needleCol = mix(vec3(0.30,0.20,0.11), vec3(0.42,0.29,0.16), hash12(floor(uv*64.0)));
      vec3 c = mix(duff, needleCol, needles);
      c = mix(c, vec3(0.20,0.24,0.10), smoothstep(0.62,0.78, fbm(uv+3.1, 3.0, 3))*0.6); // moss creep
      c = mix(c, vec3(0.35,0.27,0.18), twig);
      c *= 0.85 + 0.3*hash12(floor(uv*256.0))*0.5;
      s.albedo = c; s.height = h; s.rough = 0.88 - needles*0.1; s.ao = 0.55 + 0.45*h; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  moss: { n: 7.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec3 w = worley(uv, 14.0, 1.0);
      float clump = smoothstep(1.0, 0.0, w.x);
      float fine = fbm(uv, 32.0, 4);
      float h = clump*0.6 + fine*0.4;
      vec3 a = vec3(0.10,0.15,0.05), b = vec3(0.22,0.29,0.09), dry = vec3(0.32,0.29,0.16);
      vec3 c = mix(a, b, h);
      c = mix(c, dry, smoothstep(0.6,0.85, fbm(uv+7.0, 3.0, 3))*0.55);
      c *= 0.75 + 0.5*fine;
      s.albedo = c; s.height = h; s.rough = 0.92; s.ao = 0.45 + 0.55*clump; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  mud: { n: 5.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float b = fbm(uv, 3.0, 6);
      float cr = worley(uv, 6.0, 0.9).x;
      float h = b*0.8 + smoothstep(0.0,0.4,cr)*0.1 + gnoise(uv*80.0, vec2(80.0))*0.05;
      vec3 c = mix(vec3(0.13,0.09,0.06), vec3(0.30,0.22,0.15), h);
      float pebble = smoothstep(0.12, 0.05, worley(uv, 40.0, 1.0).x) * step(0.7, hash12(floor(uv*40.0)));
      c = mix(c, vec3(0.38,0.35,0.31), pebble);
      h += pebble*0.25;
      float wetLow = smoothstep(0.45, 0.3, h);
      s.albedo = c * (1.0 - wetLow*0.35); s.height = h; s.rough = mix(0.85, 0.35, wetLow); s.ao = 0.6+0.4*h; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  granite: { n: 6.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float b = fbm(uv, 3.0, 6);
      float r = ridge(uv, 2.0, 5);
      vec3 w = worley(uv, 5.0, 1.0);
      float crack = smoothstep(0.035, 0.0, w.y - w.x);
      float speck = step(0.83, hash12(floor(uv*420.0)));
      float speckD = step(0.9, hash12(floor(uv*300.0)+7.0));
      float h = b*0.5 + r*0.4 - crack*0.35;
      vec3 c = mix(vec3(0.30,0.30,0.29), vec3(0.52,0.51,0.48), b);
      c = mix(c, vec3(0.78,0.76,0.72), speck*0.6);
      c = mix(c, vec3(0.08,0.08,0.08), speckD*0.7);
      c *= 1.0 - crack*0.5;
      // lichen patches
      float lich = smoothstep(0.66, 0.74, fbm(uv+11.0, 6.0, 4));
      c = mix(c, vec3(0.55,0.58,0.42), lich*0.5);
      s.albedo = c; s.height = h; s.rough = 0.78 - speck*0.2; s.ao = 0.5+0.5*h; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  gravel: { n: 10.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec3 w = worley(uv, 22.0, 1.0);
      vec3 w2 = worley(uv+0.37, 47.0, 1.0);
      float st = smoothstep(0.75, 0.15, w.x);
      float st2 = smoothstep(0.7, 0.2, w2.x);
      float h = max(st*0.9, st2*0.55);
      float id = (st > st2*0.6) ? w.z : w2.z;
      vec3 c = mix(vec3(0.22,0.21,0.20), vec3(0.42,0.40,0.36), id);
      c = mix(c, vec3(0.36,0.29,0.22), step(0.75, fract(id*7.3))*0.6);
      c = mix(c, vec3(0.16,0.2,0.12), step(0.85, fract(id*13.1))*0.6);
      c = mix(vec3(0.14,0.12,0.10), c, smoothstep(0.02, 0.25, h));
      s.albedo = c * (0.85+0.3*gnoise(uv*120.0, vec2(120.0))); s.height = h; s.rough = 0.7; s.ao = 0.35+0.65*h; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  roadDirt: { n: 5.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float b = fbm(uv, 4.0, 6);
      vec3 w = worley(uv, 30.0, 1.0);
      float grit = smoothstep(0.3, 0.05, w.x) * step(0.55, w.z);
      float h = b*0.7 + grit*0.3;
      vec3 c = mix(vec3(0.27,0.21,0.15), vec3(0.45,0.37,0.27), b);
      c = mix(c, vec3(0.50,0.47,0.42), grit*0.6);
      s.albedo = c; s.height = h; s.rough = 0.86; s.ao = 0.65+0.35*h; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  bark: { n: 12.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      // Douglas-fir: thick corky ridges separated by deep vertical furrows
      float warp = (gnoise(uv * vec2(3.0, 1.0), vec2(3.0, 1.0)) - 0.5) * 0.12 + (gnoise(uv * vec2(9.0, 3.0), vec2(9.0, 3.0)) - 0.5) * 0.04;
      float rx = (uv.x + warp) * 9.0;
      float cell = floor(rx);
      float fx = fract(rx);
      float ridgeW = 0.62 + 0.25 * hash12(vec2(cell, 1.0));
      float ridge = smoothstep(0.0, 0.18, fx) * smoothstep(1.0, 1.0 - 0.18, fx);
      // ridges break into long plates
      float plateBreak = smoothstep(0.92, 1.0, gnoise(vec2(cell * 3.17, uv.y * 4.0), vec2(1e3, 4.0)));
      ridge *= 1.0 - plateBreak * 0.8;
      float fine = fbm(uv * vec2(1.0, 0.35), 32.0, 4);
      float h = ridge * (0.75 + 0.25 * fine) * ridgeW;
      vec3 furrow = vec3(0.045, 0.03, 0.022);
      vec3 cork = mix(vec3(0.24, 0.17, 0.12), vec3(0.36, 0.3, 0.26), fine);
      vec3 inner = vec3(0.36, 0.16, 0.08);
      vec3 c = mix(furrow, cork, smoothstep(0.1, 0.6, h));
      c = mix(c, inner, smoothstep(0.55, 0.8, fine) * (1.0 - ridge) * 0.6);
      c = mix(c, vec3(0.2, 0.26, 0.12), smoothstep(0.64, 0.78, fbm(uv + 5.0, 3.0, 4)) * 0.45 * ridge); // moss/lichen
      s.albedo = c; s.height = h; s.rough = 0.92; s.ao = 0.25 + 0.75 * smoothstep(0.0, 0.5, h); s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // ---- trunk barks. One tile = 1.0 m around x 2.5 m tall (the trunk UVs match), so features are authored
  // with vertical cell counts 2.5x smaller per metre. Albedo alpha = height (for parallax), ORM alpha = where moss
  // and lichen take hold (furrows, rough plates).
  barkFir: { n: 9.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      // Mature Douglas-fir: broad, flat-topped corky ridges that run long, braid, split and rejoin, separated by
      // deep, narrow, dark furrows. Elongated Voronoi (cells ~11 cm x 80 cm) under a strong sideways domain warp
      // that changes with height, so ridges wander and never line up.
      float wx = (fbm(vec2(uv.x * 0.5, uv.y) + 0.31, 3.0, 4) - 0.5) * 0.22 + (gnoise(uv * vec2(7.0, 2.0), vec2(7.0, 2.0)) - 0.5) * 0.08;
      float wy = (fbm(uv + 0.57, 2.0, 3) - 0.5) * 0.1;
      vec2 q = uv + vec2(wx, wy);
      vec3 w = worleyA(q, vec2(8.0, 2.0), 1.0);
      vec3 w2 = worleyA(q + vec2(0.37, 0.21), vec2(14.0, 2.0), 1.0);
      float edge = min(w.y - w.x, (w2.y - w2.x) * 1.4 + 0.3 * step(0.45, w2.z) + 0.03);   // a second net splits some ridges
      float wall = smoothstep(0.06, 0.24 + 0.1 * w.z, edge);       // steep furrow walls, furrows ~3 cm wide
      float top = smoothstep(0.25, 0.7, edge);                      // slight crown on the flat ridge tops
      float lam = gnoise(vec2(q.x * 40.0, q.y * 120.0), vec2(40.0, 120.0));
      float flake = smoothstep(0.6, 0.78, gnoise(q * vec2(30.0, 45.0), vec2(30.0, 45.0)));
      float cross = smoothstep(0.84, 0.96, gnoise(vec2(q.x * 18.0, q.y * 30.0), vec2(18.0, 30.0))) * wall;
      float fine = fbm(q, 24.0, 4);
      float h = wall * (0.62 + 0.18 * top + 0.12 * lam + 0.08 * fine) - cross * 0.3 - flake * 0.05 * wall;
      h = clamp(h, 0.0, 1.0);
      vec3 furrow = mix(vec3(0.035, 0.022, 0.016), vec3(0.11, 0.06, 0.035), smoothstep(0.0, 0.3, h));
      vec3 cork = mix(vec3(0.25, 0.18, 0.13), vec3(0.38, 0.31, 0.26), fine * 0.6 + w.z * 0.4);
      cork = mix(cork, vec3(0.47, 0.43, 0.39), flake * 0.4 + top * 0.12);           // weathered grey scale on top
      cork = mix(cork, vec3(0.34, 0.17, 0.09), smoothstep(0.7, 0.9, fine) * 0.35);    // cinnamon where scales flaked off
      vec3 c = mix(furrow, cork, smoothstep(0.35, 0.6, h));
      c *= 1.0 - cross * 0.55;
      float lich = smoothstep(0.62, 0.74, fbm(uv + 7.3, 4.0, 4)) * wall;
      c = mix(c, vec3(0.5, 0.55, 0.43), lich * 0.5);                                  // pale crust lichen on ridges
      s.albedo = c; s.height = h; s.rough = 0.93 - flake * 0.05; s.ao = 0.15 + 0.85 * smoothstep(0.05, 0.6, h); s.metal = 0.0;
      s.alpha = clamp(1.0 - wall * 0.7 + lich * 0.3, 0.0, 1.0);
      return s;
    }` },
  barkCedar: { n: 7.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      // Western red cedar: long fibrous strips that interweave in a shallow net, grey outer weathering over red-brown.
      vec2 wv = vec2(fbm(uv * vec2(1.0, 1.0) + 0.2, 3.0, 4) - 0.5, 0.0);
      vec2 q = uv + wv * 0.08;
      vec3 w = worleyA(q, vec2(16.0, 2.0), 0.9);
      float edge = w.y - w.x;
      float strip = smoothstep(0.0, 0.3, edge);
      float fib = gnoise(vec2(q.x * 260.0, q.y * 10.0), vec2(260.0, 10.0));
      float fib2 = gnoise(vec2(q.x * 110.0, q.y * 5.0), vec2(110.0, 5.0));
      float peel = smoothstep(0.7, 0.85, gnoise(vec2(q.x * 30.0, q.y * 6.0), vec2(30.0, 6.0))) * strip;
      float fine = fbm(q, 16.0, 4);
      float h = strip * (0.6 + 0.25 * fib + 0.15 * fib2) * (0.85 + 0.25 * w.z) - peel * 0.12;
      h = clamp(h, 0.0, 1.0);
      vec3 red = mix(vec3(0.36, 0.17, 0.09), vec3(0.5, 0.27, 0.15), fine);
      vec3 grey = mix(vec3(0.38, 0.33, 0.29), vec3(0.56, 0.52, 0.47), fib * 0.6 + fine * 0.4);
      float weather = smoothstep(0.45, 0.75, fbm(q * vec2(2.0, 1.0) + 3.0, 4.0, 4) + h * 0.25) * 0.85;
      vec3 c = mix(red, grey, weather);
      c = mix(c, red * 1.1, peel);                                                 // freshly peeled strips show red
      c = mix(vec3(0.08, 0.045, 0.03), c, smoothstep(0.03, 0.3, h));
      c *= 0.85 + 0.25 * fib;
      s.albedo = c; s.height = h; s.rough = 0.9; s.ao = 0.3 + 0.7 * smoothstep(0.0, 0.5, h); s.metal = 0.0;
      s.alpha = clamp(1.0 - smoothstep(0.1, 0.6, h) * 0.6, 0.0, 1.0);
      return s;
    }` },
  barkSnag: { n: 7.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      // Long-dead snag: bark mostly sloughed off, silver weathered wood with spiralling checks and a few bark islands.
      vec2 q = uv + vec2(uv.y * 0.12 + (fbm(uv + 1.7, 3.0, 4) - 0.5) * 0.06, 0.0);
      float grain = gnoise(vec2(q.x * 180.0, q.y * 6.0), vec2(180.0, 6.0));
      float grain2 = sin((q.x + (fbm(uv, 2.0, 3) - 0.5) * 0.08) * 6.2831 * 40.0) * 0.5 + 0.5;
      vec3 w = worleyA(q, vec2(7.0, 2.0), 0.9);
      float check = smoothstep(0.05, 0.0, w.y - w.x) * step(0.35, w.z);               // deep drying cracks
      float barkIsland = smoothstep(0.6, 0.66, fbm(uv + 9.1, 3.0, 4));
      vec3 bw = worleyA(q, vec2(11.0, 5.0), 0.95);
      float plate = smoothstep(0.0, 0.4, bw.y - bw.x);
      float fine = fbm(q, 20.0, 4);
      float hw = 0.45 + grain * 0.15 + grain2 * 0.08 - check * 0.4;
      float hb = 0.55 + plate * 0.45;
      float h = clamp(mix(hw, hb, barkIsland), 0.0, 1.0);
      vec3 wood = mix(vec3(0.42, 0.4, 0.37), vec3(0.62, 0.6, 0.56), grain * 0.6 + fine * 0.4);
      wood = mix(wood, vec3(0.32, 0.26, 0.2), smoothstep(0.55, 0.8, fbm(uv + 4.0, 3.0, 4)) * 0.6);  // rot stain
      wood *= 1.0 - check * 0.75;
      vec3 bk = mix(vec3(0.07, 0.05, 0.035), mix(vec3(0.24, 0.18, 0.14), vec3(0.34, 0.29, 0.25), fine), plate);
      vec3 c = mix(wood, bk, barkIsland);
      s.albedo = c; s.height = h; s.rough = mix(0.8, 0.93, barkIsland); s.ao = 0.35 + 0.65 * h; s.metal = 0.0;
      s.alpha = clamp(check * 0.6 + barkIsland * 0.4 + (1.0 - h) * 0.3, 0.0, 1.0);
      return s;
    }` },
  concrete: { n: 3.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float b = fbm(uv, 4.0, 6);
      float pores = step(0.92, hash12(floor(uv*512.0)));
      float streak = fbm(vec2(uv.x*16.0, uv.y*1.0), 1.0, 3);
      float formLine = smoothstep(0.006, 0.0, abs(fract(uv.y*4.0)-0.5)-0.49);
      float h = b*0.6 - pores*0.3 - formLine*0.2 + 0.3;
      vec3 c = mix(vec3(0.42,0.42,0.40), vec3(0.60,0.59,0.56), b);
      c *= 1.0 - smoothstep(0.5, 0.8, streak)*0.35;   // water staining
      c = mix(c, vec3(0.25,0.30,0.18), smoothstep(0.7,0.85, fbm(uv+2.0,3.0,4))*0.4); // algae
      c *= 1.0 - pores*0.4 - formLine*0.25;
      s.albedo = c; s.height = h; s.rough = 0.9 - b*0.15; s.ao = 0.7+0.3*h; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  paintedMetal: { n: 4.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float rustN = fbm(uv, 4.0, 6);
      float rust = smoothstep(0.58, 0.72, rustN + (fbm(vec2(uv.x*2.0, uv.y*12.0), 1.0, 3)-0.5)*0.3);
      float scratch = smoothstep(0.97, 1.0, gnoise(vec2(uv.x*120.0, uv.y*3.0), vec2(120.0,3.0))) ;
      float h = 0.6 - rust*0.15 + gnoise(uv*200.0,vec2(200.0))*0.03;
      vec3 paint = vec3(0.24,0.27,0.20); // olive drab
      vec3 rustC = mix(vec3(0.30,0.12,0.05), vec3(0.52,0.26,0.10), fbm(uv*3.0, 8.0, 3));
      vec3 c = mix(paint*(0.85+0.3*fbm(uv,8.0,3)), rustC, rust);
      c = mix(c, vec3(0.6,0.6,0.58), scratch*(1.0-rust));
      s.albedo = c; s.height = h; s.rough = mix(0.55, 0.92, rust) - scratch*0.3; s.ao = 1.0; s.metal = scratch*0.9; s.alpha=1.0;
      return s;
    }` },
  rustSteel: { n: 4.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float r = fbm(uv, 5.0, 6);
      float rust = smoothstep(0.42, 0.62, r);
      vec3 steel = vec3(0.45,0.45,0.46);
      vec3 rustC = mix(vec3(0.25,0.10,0.04), vec3(0.55,0.30,0.12), fbm(uv,16.0,4));
      s.albedo = mix(steel, rustC, rust); s.height = 0.5 - rust*0.2 + fbm(uv,40.0,3)*0.1;
      s.rough = mix(0.4, 0.95, rust); s.ao = 1.0; s.metal = 1.0 - rust; s.alpha=1.0;
      return s;
    }` },
  planks: { n: 4.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float rows = 6.0;
      float row = floor(uv.y*rows);
      float rv = hash12(vec2(row, 3.0));
      float seam = smoothstep(0.03, 0.0, abs(fract(uv.y*rows)-0.5)-0.47);
      float xoff = rv;
      float endSeam = smoothstep(0.004, 0.0, abs(fract(uv.x*1.0 + xoff)-0.5)-0.498);
      float grain = gnoise(vec2(uv.x*8.0, uv.y*rows*10.0 + gnoise(uv*vec2(4.0,24.0),vec2(4.0,24.0))*3.0), vec2(8.0, rows*10.0));
      float rings = smoothstep(0.4,0.6, fract(grain*6.0));
      vec3 c = mix(vec3(0.30,0.22,0.15), vec3(0.47,0.36,0.25), rings*0.5 + rv*0.5);
      c *= 0.7 + 0.3*fbm(uv, 6.0, 3);   // weathering
      c = mix(c, vec3(0.30,0.30,0.29), smoothstep(0.55,0.8, fbm(uv+9.0, 4.0, 4))*0.5);
      c *= 1.0 - seam*0.7 - endSeam*0.6;
      s.albedo = c; s.height = 0.6 - seam*0.5 - endSeam*0.4 + rings*0.05; s.rough = 0.85; s.ao = 1.0 - seam*0.6; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  sandbag: { n: 7.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 w = uv*vec2(160.0);
      float weave = (sin(w.x*3.14159)*0.5+0.5)*(sin(w.y*3.14159)*0.5+0.5);
      float lump = fbm(uv, 4.0, 4);
      float h = weave*0.25 + lump*0.75;
      vec3 c = mix(vec3(0.38,0.33,0.22), vec3(0.55,0.49,0.35), lump);
      c *= 0.85 + weave*0.2;
      c = mix(c, vec3(0.22,0.18,0.12), smoothstep(0.6,0.8, fbm(uv+1.0,5.0,4))*0.6); // dirt
      s.albedo = c; s.height = h; s.rough = 0.95; s.ao = 0.6+0.4*lump; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  camo: { n: 3.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float a = fbm(uv, 3.0, 4), b = fbm(uv+4.3, 4.0, 4), d = fbm(uv+8.1, 6.0, 3);
      vec3 c = vec3(0.30,0.30,0.22);          // khaki base
      c = mix(c, vec3(0.20,0.24,0.14), step(0.52, a)); // green
      c = mix(c, vec3(0.24,0.17,0.11), step(0.58, b)); // brown
      c = mix(c, vec3(0.06,0.06,0.05), step(0.64, d)); // black
      vec2 w = uv*vec2(220.0);
      float weave = (sin(w.x*3.14159)*0.5+0.5)*(sin(w.y*3.14159)*0.5+0.5);
      c *= 0.9 + weave*0.15;
      s.albedo = c; s.height = 0.5 + weave*0.2 + a*0.2; s.rough = 0.95; s.ao = 1.0; s.metal=0.0; s.alpha=1.0;
      return s;
    }` },
  polymer: { n: 2.5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float st = gnoise(uv*300.0, vec2(300.0))*0.6 + gnoise(uv*90.0, vec2(90.0))*0.4;
      float wear = smoothstep(0.7, 0.85, fbm(uv, 6.0, 4));
      s.albedo = mix(vec3(0.07,0.07,0.075), vec3(0.16,0.16,0.15), wear*0.6 + st*0.1);
      s.height = st; s.rough = 0.62 - wear*0.15; s.ao = 1.0; s.metal = 0.0; s.alpha=1.0;
      return s;
    }` },
  gunmetal: { n: 1.5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float brush = gnoise(vec2(uv.x*600.0, uv.y*6.0), vec2(600.0,6.0));
      float wear = smoothstep(0.72, 0.86, fbm(uv, 5.0, 5));
      s.albedo = mix(vec3(0.09,0.09,0.10), vec3(0.42,0.42,0.43), wear);
      s.height = brush*0.4; s.rough = mix(0.42, 0.28, wear) + brush*0.06; s.ao = 1.0; s.metal = mix(0.75, 1.0, wear); s.alpha=1.0;
      return s;
    }` },
  fde: { n: 2.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float st = gnoise(uv*260.0, vec2(260.0));
      float wear = smoothstep(0.7, 0.85, fbm(uv, 6.0, 4));
      s.albedo = mix(vec3(0.48,0.40,0.29), vec3(0.32,0.27,0.20), wear*0.5 + st*0.15);
      s.height = st; s.rough = 0.7; s.ao = 1.0; s.metal = 0.0; s.alpha=1.0;
      return s;
    }` },
  container: { n: 6.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float rib = 0.5 + 0.5 * sin(uv.x * 6.28318 * 24.0);
      rib = smoothstep(0.2, 0.8, rib);
      float rustN = fbm(uv, 4.0, 6);
      float drip = fbm(vec2(uv.x * 24.0, uv.y * 2.0), 1.0, 4);
      float rust = smoothstep(0.6, 0.75, rustN + (drip - 0.5) * 0.4 + (1.0 - uv.y) * 0.08);
      float dent = fbm(uv, 3.0, 3);
      vec3 paint = vec3(0.62, 0.62, 0.62) * (0.85 + 0.25 * fbm(uv, 12.0, 3));
      vec3 rustC = mix(vec3(0.28, 0.11, 0.05), vec3(0.5, 0.25, 0.1), fbm(uv, 20.0, 3));
      vec3 c = mix(paint, rustC, rust);
      c *= 0.85 + rib * 0.15;
      c *= 1.0 - smoothstep(0.55, 0.9, drip) * 0.25 * (1.0 - rust);
      s.albedo = c; s.height = rib * 0.8 + dent * 0.2; s.rough = mix(0.5, 0.9, rust); s.ao = 0.75 + 0.25 * rib; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  hesco: { n: 5.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 g = fract(uv * 8.0);
      float wire = max(smoothstep(0.06, 0.0, abs(g.x - 0.5) - 0.44), smoothstep(0.06, 0.0, abs(g.y - 0.5) - 0.44));
      float lump = fbm(uv, 6.0, 5);
      vec2 w = uv * 180.0;
      float weave = (sin(w.x * 3.14159) * 0.5 + 0.5) * (sin(w.y * 3.14159) * 0.5 + 0.5);
      vec3 fabric = mix(vec3(0.40, 0.36, 0.26), vec3(0.55, 0.50, 0.38), lump) * (0.88 + weave * 0.15);
      fabric = mix(fabric, vec3(0.25, 0.2, 0.14), smoothstep(0.55, 0.8, fbm(uv + 3.0, 4.0, 4)) * 0.6);
      vec3 c = mix(fabric, vec3(0.35, 0.36, 0.34), wire);
      s.albedo = c; s.height = lump * 0.5 + wire * 0.5; s.rough = mix(0.95, 0.45, wire); s.ao = 0.7 + 0.3 * lump; s.metal = wire * 0.8; s.alpha = 1.0;
      return s;
    }` },
  grating: { n: 4.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 g = fract(uv * vec2(16.0, 48.0));
      float bar = max(step(g.x, 0.18), step(g.y, 0.3));
      float rust = smoothstep(0.55, 0.75, fbm(uv, 4.0, 5));
      vec3 c = mix(vec3(0.32, 0.33, 0.33), vec3(0.4, 0.2, 0.09), rust);
      s.albedo = c * (0.4 + 0.6 * bar); s.height = bar; s.rough = mix(0.5, 0.9, rust); s.ao = 0.3 + 0.7 * bar; s.metal = (1.0 - rust) * bar; s.alpha = 1.0;
      return s;
    }` },
  // Alpha cards (non-tiling)
  firBranch: { n: 4.0, card: true, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      // uv.x along branch (0 trunk -> 1 tip), uv.y across. Dense Douglas-fir spray with ragged edges.
      float x = uv.x, y = uv.y - 0.5, ay = abs(y);
      float w = 0.48 * pow(max(sin(3.14159 * min(x * 1.06, 1.0)), 0.0), 0.5) * (1.0 - 0.25 * x);
      float inside = w - ay;
      float sb = x - ay * 0.85;                       // sheared coordinate: sub-branches angle toward the tip
      float sub = abs(fract(sb * 11.0) - 0.5);
      float twig = smoothstep(0.035, 0.0, sub) * step(0.03, ay) * step(ay, w * 0.9);
      float stem = smoothstep(0.016, 0.0, ay) * step(0.02, x);
      // needles: high frequency streaks along the sub-branch direction
      float n1 = vnoise(vec2(sb * 140.0, ay * 34.0 + x * 9.0), vec2(1e4));
      float n2 = vnoise(vec2(x * 60.0 - ay * 40.0, ay * 80.0), vec2(1e4));
      float n3 = vnoise(uv * 18.0, vec2(1e4));
      float tuft = 1.0 - smoothstep(0.08, 0.5, sub);
      float dens = 0.38 + tuft * 0.35 + (n1 - 0.5) * 0.55 + (n2 - 0.5) * 0.35 + (n3 - 0.5) * 0.3;
      float edge = smoothstep(-0.02, 0.07, inside + (n3 - 0.5) * 0.08);
      float needleMask = smoothstep(0.42, 0.5, dens) * edge;
      float a = max(needleMask, max(twig * edge, stem));
      float tone = n2 * 0.6 + n3 * 0.4;
      vec3 c = mix(vec3(0.035, 0.07, 0.03), vec3(0.12, 0.2, 0.07), tone);
      c = mix(c, vec3(0.22, 0.32, 0.1), smoothstep(0.7, 1.0, x) * 0.6 + smoothstep(0.75, 1.0, 1.0 - inside / max(w, 0.01)) * 0.3);   // fresh tips + edges catch light
      c *= 0.7 + 0.5 * smoothstep(0.0, 0.3, inside);
      c = mix(c, vec3(0.16, 0.1, 0.06), max(stem, twig * (1.0 - needleMask)) * 0.9);
      s.albedo = c; s.height = needleMask * (0.5 + 0.5 * n1); s.rough = 0.7; s.ao = 0.5 + 0.5 * smoothstep(0.0, 0.25, inside); s.metal = 0.0;
      s.alpha = a;
      return s;
    }` },
  fernFrond: { n: 3.0, card: true, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      // uv.y along frond (0 base -> 1 tip), uv.x across (0..1)
      float t = uv.y, x = uv.x - 0.5;
      float w = 0.5 * sin(3.14159*pow(t,0.8)) * (1.0 - t*0.35);
      float rachis = smoothstep(0.03, 0.0, abs(x));
      float k = t*28.0;
      float seg = fract(k);
      float side = abs(x)/max(w, 0.001);
      // pinnae: elongated leaflets angled toward tip
      float leaf = 0.0;
      float py = seg - side*0.45;
      float lw = 0.32*(1.0-side*0.7);
      leaf = smoothstep(lw, lw*0.5, abs(py-0.5)) * step(side, 1.0);
      float a = max(leaf, rachis) * step(0.04, t);
      vec3 c = mix(vec3(0.06,0.16,0.04), vec3(0.18,0.34,0.08), leaf*(0.4+0.6*side) );
      c = mix(c, vec3(0.30,0.36,0.12), smoothstep(0.85,1.0,t)*0.5);
      c = mix(c, vec3(0.14,0.18,0.06), rachis);
      s.albedo = c; s.height = leaf*0.6; s.rough = 0.55; s.ao = 0.5+0.5*t; s.metal = 0.0;
      s.alpha = smoothstep(0.3, 0.6, a);
      return s;
    }` },

  // ---- soldier kit (one texture array; UVs are in metres, scaled per layer in the soldier shader) ----
  // uniform cloth: arid multi-tone camo on ripstop twill. Tile = 0.6 m.
  clothCamo: { n: 3.0, src: /* glsl */`
    float blot(vec2 uv, float f, float off, float thr){
      vec2 q = uv + vec2(fbm(uv+off, 2.0, 3), fbm(uv+off+5.3, 2.0, 3))*0.12;
      return smoothstep(thr, thr+0.025, fbm(q+off*1.7, f, 4));
    }
    Surf surf(vec2 uv){
      Surf s;
      vec3 c = vec3(0.56,0.50,0.39);                                     // tan base
      c = mix(c, vec3(0.64,0.59,0.47), blot(uv, 3.0, 1.0, 0.56)*0.8);    // pale sand
      c = mix(c, vec3(0.40,0.40,0.27), blot(uv, 3.0, 4.0, 0.55));        // olive
      c = mix(c, vec3(0.43,0.32,0.21), blot(uv, 4.0, 7.0, 0.58));        // brown
      c = mix(c, vec3(0.28,0.30,0.20), blot(uv, 6.0, 9.0, 0.62));        // dark green
      c = mix(c, vec3(0.20,0.16,0.12), blot(uv, 8.0, 12.0, 0.66));       // dark brown flecks
      // ripstop grid (5 mm) over a fine twill
      vec2 g = fract(uv*120.0);
      float rip = max(smoothstep(0.9, 0.97, g.x), smoothstep(0.9, 0.97, g.y));
      float twill = sin((uv.x + uv.y)*3.14159*900.0)*0.5+0.5;
      float wear = fbm(uv+2.0, 5.0, 4);
      c *= 0.9 + twill*0.07 + rip*0.06;
      c = mix(c, c*vec3(0.78,0.72,0.64), smoothstep(0.55,0.8,wear)*0.5);  // grime
      s.albedo = c; s.height = 0.45 + rip*0.25 + twill*0.12 + wear*0.15; s.rough = 0.93 - rip*0.05; s.ao = 0.85 + 0.15*twill; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // 500D cordura (plain). Tile = 0.25 m.
  nylon: { n: 2.5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 w = uv*vec2(260.0);
      float weave = (sin(w.x*3.14159)*0.5+0.5)*(sin(w.y*3.14159)*0.5+0.5);
      float mott = fbm(uv, 6.0, 5);
      float scuff = smoothstep(0.62, 0.8, fbm(uv+3.0, 9.0, 4));
      vec3 c = vec3(0.50) * (0.88 + mott*0.2) * (0.92 + weave*0.12);
      c = mix(c, vec3(0.62,0.6,0.55), scuff*0.35);
      s.albedo = c; s.height = weave*0.35 + mott*0.3; s.rough = 0.8 - scuff*0.1; s.ao = 0.9+0.1*weave; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // PALS / MOLLE webbing rows on cordura. Tile = 0.254 m (5 rows, bar-tacks every 36 mm).
  molle: { n: 5.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 w = uv*vec2(260.0);
      float weave = (sin(w.x*3.14159)*0.5+0.5)*(sin(w.y*3.14159)*0.5+0.5);
      float row = fract(uv.y*5.0);
      float strap = smoothstep(0.02, 0.06, row) * smoothstep(0.52, 0.48, row);
      float rib = sin(uv.y*5.0*3.14159*2.0*14.0)*0.5+0.5;                 // webbing weave
      float col = fract(uv.x*7.0);
      float tack = smoothstep(0.05, 0.0, abs(col-0.5)) * strap;           // bar-tack stitching
      float mott = fbm(uv, 6.0, 4);
      vec3 c = vec3(0.50) * (0.88 + mott*0.18) * (0.92 + weave*0.1);
      c *= mix(1.0, 0.93 + rib*0.06, strap);
      c *= 1.0 - tack*0.15;
      c *= 1.0 - (1.0-strap)*0.16;                                         // gap shadow between rows
      s.albedo = c; s.height = strap*0.55 + rib*strap*0.08 - tack*0.2 + weave*0.1; s.rough = 0.78; s.ao = 0.7 + 0.3*strap; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // rib knit (balaclava, beanie, cuffs). Tile = 0.15 m.
  knit: { n: 4.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float cx = uv.x*48.0, cy = uv.y*64.0;
      float v = abs(fract(cx)-0.5)*2.0;
      float stitch = 1.0 - abs(fract(cy + v*0.5) - 0.5)*2.0;               // chevron stitches
      float rib = smoothstep(0.0, 0.5, 1.0 - v);
      float fuzz = gnoise(uv*400.0, vec2(400.0));
      vec3 c = vec3(0.42) * (0.75 + rib*0.2 + stitch*0.1 + fuzz*0.08);
      s.albedo = c; s.height = rib*0.5 + stitch*0.3 + fuzz*0.1; s.rough = 0.97; s.ao = 0.6 + 0.4*rib; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // roughout leather / suede (boots, gloves). Tile = 0.2 m.
  leather: { n: 3.5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec3 w = worley(uv, 40.0, 1.0);
      float pebble = smoothstep(0.0, 0.5, w.x);
      float crease = smoothstep(0.05, 0.0, abs(gnoise(uv*vec2(30.0,6.0), vec2(30.0,6.0))-0.5)) * fbm(uv+1.0, 3.0, 3);
      float scuff = smoothstep(0.6, 0.78, fbm(uv+7.0, 6.0, 4));
      vec3 c = vec3(0.48) * (0.85 + pebble*0.15) * (1.0 - crease*0.3);
      c = mix(c, vec3(0.62), scuff*0.3);
      s.albedo = c; s.height = pebble*0.4 - crease*0.4; s.rough = 0.72 - scuff*0.12; s.ao = 0.8 + 0.2*pebble; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // laminated rifle furniture. Tile = 0.3 m, grain along u.
  rifleWood: { n: 1.5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float warp = fbm(uv*vec2(1.0,3.0), 3.0, 4)*0.35;
      float grain = sin((uv.y*3.0 + warp)*3.14159*2.0*14.0)*0.5+0.5;
      float fine = gnoise(vec2(uv.x*12.0, uv.y*300.0), vec2(12.0,300.0));
      float wear = smoothstep(0.65, 0.82, fbm(uv+4.0, 5.0, 4));
      vec3 c = mix(vec3(0.36,0.17,0.08), vec3(0.52,0.27,0.12), grain*0.7 + fine*0.3);
      c = mix(c, vec3(0.62,0.40,0.22), wear*0.4);
      s.albedo = c; s.height = grain*0.3 + fine*0.2; s.rough = 0.45 + wear*0.25; s.ao = 1.0; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // skin. Tile = 0.1 m.
  skin: { n: 1.2, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float pore = gnoise(uv*300.0, vec2(300.0));
      float blotch = fbm(uv, 4.0, 4);
      vec3 c = mix(vec3(0.62,0.44,0.34), vec3(0.70,0.50,0.40), blotch);
      c *= 0.95 + pore*0.08;
      s.albedo = c; s.height = pore*0.3; s.rough = 0.55; s.ao = 1.0; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
};

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function makeMaterial(recipe) {
  const frag = LIB + `\n#define NSTRENGTH ${recipe.n.toFixed(2)}\nstruct Surf { vec3 albedo; float height; float rough; float ao; float metal; float alpha; };\n` + recipe.src + FOOT;
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: frag,
    uniforms: { uRes: { value: new THREE.Vector2(512, 512) }, uMode: { value: 0 }, uSeed: { value: 1 } },
    depthTest: false, depthWrite: false,
  });
}

export class TexGen {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.cache = {};
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
  }

  _renderRaw(name, size, mode) {
    const recipe = RECIPES[name];
    if (!recipe._mat) recipe._mat = makeMaterial(recipe);
    const mat = recipe._mat;
    mat.uniforms.uRes.value.set(size, size);
    mat.uniforms.uMode.value = mode;
    this.quad.material = mat;
    const rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.UnsignedByteType, depthBuffer: false });
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.cam);
    const buf = new Uint8Array(size * size * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, buf);
    this.renderer.setRenderTarget(prev);
    rt.dispose();
    return buf;
  }

  _tex(data, size, srgb, wrap = true) {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = Math.min(8, this.maxAniso);
    t.flipY = false;
    t.needsUpdate = true;
    return t;
  }

  // Returns { map, normalMap, orm } for a recipe.
  get(name, size = 512) {
    const key = name + size;
    if (this.cache[key]) return this.cache[key];
    const card = !!RECIPES[name].card;
    const alb = this._renderRaw(name, size, 0);
    const nor = this._renderRaw(name, size, 1);
    const orm = this._renderRaw(name, size, 2);
    if (card) for (let i = 0; i < size * size; i++) alb[i * 4 + 3] = orm[i * 4 + 3]; // alpha into albedo
    const set = {
      map: this._tex(alb, size, true, !card),
      normalMap: this._tex(nor, size, false, !card),
      orm: this._tex(orm, size, false, !card),
      raw: { alb, nor, orm, size },
    };
    this.cache[key] = set;
    return set;
  }

  // Build texture arrays for terrain layers.
  getArray(names, size = 1024) {
    const L = names.length;
    const make = (mode, srgb) => {
      const data = new Uint8Array(size * size * 4 * L);
      names.forEach((n, i) => data.set(this._renderRaw(n, size, mode), i * size * size * 4));
      const t = new THREE.DataArrayTexture(data, size, size, L);
      t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = Math.min(8, this.maxAniso);
      t.needsUpdate = true;
      return t;
    };
    return { albedo: make(0, true), normal: make(1, false), orm: make(2, false) };
  }
}
