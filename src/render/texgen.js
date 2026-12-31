// GPU procedural PBR texture factory. Each material is a GLSL "recipe" producing height, albedo,
// roughness, AO and metalness. We render albedo / normal / ORM into render targets, read them back,
// and build mipmapped, anisotropic DataTextures (or DataArrayTextures for terrain layers).
import * as THREE from 'three';
import { BARK_RECIPES } from './barkRecipes.js';
import { breathe } from '../boot/turns.js';
import { ShaderWatch, cardDone } from '../boot/shaders.js';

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
// periodic anisotropic fbm: freq = integer cells per tile on each axis
float fbmA(vec2 uv, vec2 freq, int oct){
  float s = 0.0, a = 0.5, n = 0.0; vec2 f = freq;
  for(int i=0;i<8;i++){ if(i>=oct) break; s += a*gnoise(uv*f, f); n += a; a *= 0.5; f *= 2.0; }
  return s/n;
}
// Periodic anisotropic Voronoi with the true distance to the cell border (Quilez's two-pass method), measured in
// metres: sites are found in cell space (so stretched cells keep pointed, tapering ends), and the border distance is
// converted through the cell size so furrows keep a constant width in metres instead of ballooning at the tips.
// freq = integer cells per tile on each axis, cellM = cell size in metres.
// Returns x = border distance (m), y = cell id, zw = p minus the cell's site (cell units).
float vbNx; // |x| of the nearest border's normal in metres (1 = border runs vertically), set by voronoiB
vec4 voronoiB(vec2 uv, vec2 freq, float jitter, vec2 cellM){
  vec2 p = uv*freq; vec2 n = floor(p), f = fract(p);
  vec2 mg = vec2(0.0), mr = vec2(0.0); float md = 8.0; float id = 0.0;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 g = vec2(float(i), float(j));
    vec2 c = mod(n+g, freq);
    vec2 r = g + 0.5 + (hash22(c)-0.5)*jitter - f;
    float d = dot(r, r);
    if(d < md){ md = d; mr = r; mg = g; id = hash12(c*1.7+3.1); }
  }
  md = 8.0;
  for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){
    vec2 g = mg + vec2(float(i), float(j));
    vec2 r = g + 0.5 + (hash22(mod(n+g, freq))-0.5)*jitter - f;
    vec2 dr = r - mr;
    if(dot(dr, dr) > 1e-6){ vec2 nc = normalize(dr); float bd = dot(0.5*(mr+r), nc) / length(nc / cellM); if(bd < md){ md = bd; vbNx = abs(normalize(nc / cellM).x); } }
  }
  return vec4(md, id, -mr);
}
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
  #ifdef PHYS
    // physical normals: height 0..1 spans PHYS_DEPTH metres, a texel spans PHYS_W / width metres in both axes
    // (the texture's aspect matches the tile's), so the normal map agrees with the parallax depth at any resolution
    float k = PHYS_DEPTH / (2.0 * PHYS_W / uRes.x);
    vec3 n = normalize(vec3((hL-hR)*k, (hD-hU)*k, 1.0));
  #else
    float k = NSTRENGTH;
    vec3 n = normalize(vec3((hL-hR)*k, (hD-hU)*k, 1.0));
  #endif
    gl_FragColor = vec4(n*0.5+0.5, 1.0);
  } else {
    Surf s = surf(uv);
    gl_FragColor = vec4(clamp(s.ao,0.,1.), clamp(s.rough,0.03,1.), clamp(s.metal,0.,1.), clamp(s.alpha,0.,1.));
  }
}`;

// Arid camouflage on ripstop twill. Shared by uniforms and the player's sleeve.
const UNIFORM_CLOTH = /* glsl */`
    float blot(vec2 uv, float f, float off, float thr){
      vec2 q = uv + vec2(fbm(uv+off, 2.0, 3), fbm(uv+off+5.3, 2.0, 3))*0.12;
      return smoothstep(thr, thr+0.025, fbm(q+off*1.7, f, 4));
    }
    Surf uniformCloth(vec2 uv){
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
  // Cast-in-place wall concrete, one tile = 2.44 m x 2.44 m: two 1.22 m plywood form panels whose joints leave thin
  // raised fins, snap-tie cones every 0.61 m (most patched with grout, a few weeping rust), the panels' wood grain
  // printed faintly into the paste, form-release blotches, bug holes and a fine aggregate speckle.
  castConcrete: { n: 2.6, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float pid = floor(uv.x * 2.0);
      float pv = hash12(vec2(pid, 7.0));
      vec2 pu = vec2(fract(uv.x * 2.0), uv.y);                 // within one 1.22 x 2.44 panel
      // form joints: a narrow fin where paste squeezed between panels, a little hollow beside it
      float dx = min(pu.x, 1.0 - pu.x) * 1.22, dy = min(uv.y, 1.0 - uv.y) * 2.44;
      float fin = smoothstep(0.004, 0.0, dx) + smoothstep(0.004, 0.0, dy);
      float lip = smoothstep(0.012, 0.004, dx) * (1.0 - smoothstep(0.004, 0.0, dx)) + smoothstep(0.012, 0.004, dy) * (1.0 - smoothstep(0.004, 0.0, dy));
      // wood grain printed by the form face (rotary-cut plywood, grain runs along the panel)
      float warp = fbmA(vec2(pu.x * 2.0, uv.y * 3.0), vec2(2.0, 3.0), 3);
      float grain = gnoise(vec2((pu.x + warp * 0.35) * 46.0 + pid * 13.0, uv.y * 3.0), vec2(46.0, 3.0));
      float grainL = smoothstep(0.55, 0.75, fract(grain * 3.0)) * 0.6;
      // snap ties: 4 x 4 per tile, a cone recess; ~70% grout-patched (lighter, smoother disc)
      vec2 tg = uv * 4.0; vec2 tc = floor(tg); vec2 tf = (fract(tg) - 0.5) * 0.61;   // metres from the tie
      float tr = length(tf);
      float th = hash12(tc + 31.0);
      float patched = step(0.3, th);
      float cone = smoothstep(0.016, 0.006, tr);
      float disc = smoothstep(0.024, 0.02, tr);
      // rust bleed below an unpatched tie: a tapering streak running down
      float bleedL = 0.08 + 0.32 * hash12(tc + 5.0);
      float below = clamp(-tf.y / bleedL, 0.0, 1.0);
      float bleed = (1.0 - patched) * step(tf.y, 0.0) * smoothstep(0.012 + below * 0.01, 0.0, abs(tf.x + sin(tf.y * 40.0) * 0.003)) * (1.0 - below);
      // pores (bug holes) and aggregate
      vec3 w = worley(uv, 34.0, 1.0);
      float bug = smoothstep(0.09, 0.03, w.x) * step(0.82, w.z);
      float agg = gnoise(uv * 380.0, vec2(380.0));
      // paste tone: per-panel pour variation, release-agent blotches, a slightly lighter "cold joint" band
      float mott = fbm(uv, 3.0, 5);
      float blot = smoothstep(0.55, 0.75, fbm(uv + 3.7, 6.0, 4));
      vec3 c = mix(vec3(0.39, 0.385, 0.37), vec3(0.50, 0.49, 0.47), mott);
      c *= 0.93 + 0.12 * pv;
      c = mix(c, c * vec3(0.86, 0.87, 0.88), blot * 0.6);
      c *= 1.0 - grainL * 0.06;
      c *= 0.96 + 0.08 * agg;
      c = mix(c, c * vec3(1.07, 1.07, 1.05), disc * patched);       // grout patch, a shade lighter than the paste
      c = mix(c, vec3(0.30, 0.30, 0.29), cone * (1.0 - patched));  // open cone
      c = mix(c, vec3(0.44, 0.25, 0.12), bleed * 0.75);            // rust run
      c *= 1.0 - bug * 0.45;
      c = mix(c, c * 1.08, fin);
      float h = 0.55 + mott * 0.12 + fin * 0.25 - lip * 0.08 - grainL * 0.03 - cone * (1.0 - patched) * 0.45 - disc * patched * 0.03 - bug * 0.35 + agg * 0.03;
      s.albedo = c; s.height = h;
      s.rough = 0.86 - blot * 0.08 - disc * patched * 0.1 + bug * 0.1;
      s.ao = 1.0 - cone * (1.0 - patched) * 0.6 - bug * 0.5 - lip * 0.2; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // Interior plywood sheathing, one 1.22 m x 2.44 m sheet (aspect 2): rotary-cut softwood face with cathedral grain,
  // football patches, a few knots, screw heads every 8 in along the edges and the hidden studs, scuffed and handled.
  plywood: { n: 2.2, aspect: 2, seed: 1, src: /* glsl */`
    // Face veneer the way mills make it: 2-4 peeled strips edge-glued across the sheet, each its own tone and grain
    // phase; long, low-contrast, domain-warped growth lines with fibre streaks; routed boat patches over knots; screw
    // rows on the edges and studs. Seeded, so several sheets never match.
    Surf surf(vec2 uv){
      Surf s;
      vec2 m = vec2(uv.x * 1.22, uv.y * 2.44);
      float s1 = 0.22 + 0.22 * hash12(vec2(1.0, 3.0)), s2 = s1 + 0.24 + 0.26 * hash12(vec2(2.0, 3.0));
      float strip = uv.x < s1 ? 0.0 : (uv.x < s2 ? 1.0 : 2.0);
      float sv = hash12(vec2(strip, 5.0)), sv2 = hash12(vec2(strip, 9.0));
      float joint = min(abs(uv.x - s1), abs(uv.x - s2)) * 1.22;
      // growth lines: mostly along the sheet, warped at two scales so they drift, merge and arch
      float w1 = fbmA(uv * vec2(3.0, 1.0) + strip * 1.7, vec2(3.0, 1.0), 5) - 0.5;
      float w2 = fbmA(uv * vec2(9.0, 2.0) + 3.1 + strip, vec2(9.0, 2.0), 4) - 0.5;
      float gx = uv.x * 38.0 + w1 * 9.0 + w2 * 2.5 + strip * 7.3 + sv * 3.0;
      float ring = fract(gx);
      float late = smoothstep(0.72, 0.88, ring) * (1.0 - smoothstep(0.9, 1.0, ring));
      float fib = gnoise(vec2(uv.x * 420.0, uv.y * 10.0), vec2(420.0, 10.0));
      float fib2 = gnoise(vec2(uv.x * 160.0 + w1 * 20.0, uv.y * 4.0), vec2(160.0, 4.0));
      // boat patches and tight knots
      vec2 cs = vec2(0.305, 0.61); vec2 cell = floor(m / cs);
      vec2 cc = (cell + 0.3 + 0.4 * hash22(cell + 3.0)) * cs;
      float dP = length((m - cc) / vec2(0.03, 0.08));
      float has = step(0.86, hash12(cell + 11.0));
      float patchIn = has * smoothstep(1.0, 0.95, dP);
      float patchLine = has * smoothstep(0.07, 0.0, abs(dP - 1.0));
      vec2 kc = (cell + 0.5 + 0.3 * (hash22(cell + 7.0) - 0.5)) * cs;
      float dK = length((m - kc) / vec2(0.011, 0.018));
      float knot = step(0.94, hash12(cell + 21.0)) * (1.0 - has) * smoothstep(1.3, 0.5, dK);
      float sx = min(min(abs(m.x - 0.019), abs(m.x - 1.201)), min(abs(m.x - 0.406), abs(m.x - 0.813)));
      float sy = abs(fract(m.y / 0.203 + hash12(vec2(floor(m.x / 0.4), 2.0)) * 0.1) - 0.5) * 0.203;
      float sd = length(vec2(sx, sy));
      float screw = smoothstep(0.0042, 0.003, sd);
      float dimple = smoothstep(0.007, 0.0042, sd) * (1.0 - screw);
      float edge = smoothstep(0.005, 0.0, min(min(m.x, 1.22 - m.x), min(m.y, 2.44 - m.y)));
      // tone: pale yellow-tan to warm pinkish-brown per strip, slightly greyed by age
      vec3 lo = mix(vec3(0.66, 0.55, 0.41), vec3(0.62, 0.47, 0.35), sv);
      vec3 c = mix(lo, lo * vec3(0.84, 0.78, 0.72), late * 0.45);
      c *= 0.93 + 0.1 * sv2;
      c *= 0.97 + 0.05 * fib + 0.04 * fib2;
      c = mix(c, c * 0.9, smoothstep(0.003, 0.0, joint) * 0.6);
      c = mix(c, lo * 1.06, patchIn * 0.5);
      c = mix(c, vec3(0.40, 0.31, 0.22), patchLine * 0.5);
      c = mix(c, vec3(0.36, 0.25, 0.16), knot * 0.85);
      c = mix(c, vec3(0.30, 0.30, 0.31), screw);
      c *= 1.0 - dimple * 0.1;
      c *= 1.0 - edge * 0.55;
      c = mix(c, vec3(dot(c, vec3(0.33))), 0.12);
      s.albedo = c;
      s.height = 0.6 - late * 0.03 - knot * 0.04 - patchLine * 0.05 - dimple * 0.15 + screw * 0.03 - edge * 0.5 + fib * 0.02;
      s.rough = 0.78 + late * 0.05 - screw * 0.3; s.ao = 1.0 - edge * 0.5 - dimple * 0.25; s.metal = screw * 0.8; s.alpha = 1.0;
      return s;
    }` },
  // Sealed slab floor, one tile = 2 m x 2 m: saw-cut control joints on the tile edge, power-trowel swirls in the
  // sealer's sheen, boot scuffs, chair-caster arcs, drips and a cured-in grime gradient.
  slabFloor: { n: 2.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 m = uv * 2.0;
      float joint = smoothstep(0.004, 0.0015, min(min(m.x, 2.0 - m.x), min(m.y, 2.0 - m.y)));
      float mott = fbm(uv, 3.0, 6);
      // trowel swirls: arcs around jittered centres
      vec3 w = worley(uv, 5.0, 1.0);
      float swirl = sin(w.x * 70.0 + w.z * 20.0) * 0.5 + 0.5;
      // scuffs: short dark strokes in random directions
      float sc = 0.0;
      for (int i = 0; i < 3; i++) {
        vec2 q = uv * (6.0 + float(i) * 3.0) + float(i) * 1.7;
        vec2 cell = floor(q), f = fract(q) - 0.5;
        float a = hash12(cell + float(i)) * 6.2831;
        vec2 d = vec2(cos(a), sin(a));
        float along = dot(f, d), across = dot(f, vec2(-d.y, d.x));
        sc += step(0.55, hash12(cell + 9.0)) * smoothstep(0.03, 0.0, abs(across)) * smoothstep(0.3, 0.1, abs(along));
      }
      float stain = smoothstep(0.62, 0.8, fbm(uv + 4.2, 4.0, 5));
      float agg = gnoise(uv * 300.0, vec2(300.0));
      vec3 c = mix(vec3(0.33, 0.33, 0.32), vec3(0.45, 0.445, 0.43), mott);
      c *= 0.96 + 0.08 * agg;
      c *= 1.0 - stain * 0.2;
      c *= 1.0 - min(sc, 1.0) * 0.12;
      c *= 1.0 - joint * 0.55;
      s.albedo = c;
      s.height = 0.6 + mott * 0.05 - joint * 0.5 + agg * 0.02;
      s.rough = 0.5 + swirl * 0.015 + mott * 0.1 + stain * 0.12 + min(sc, 1.0) * 0.1 + joint * 0.3;
      s.ao = 1.0 - joint * 0.6; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // Galvanized corrugated sheet, one tile = 1 m across x 1.2 m along the run (corrugation is in the geometry):
  // zinc spangle crystals, dull white-rust bloom, red rust running down the valleys from fastener rows and the
  // sheet's lower end, and a few scratches through the coating.
  galvanized: { n: 2.0, aspect: 1.2, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 m = vec2(uv.x, uv.y * 1.2);
      vec3 sp = worley(uv * vec2(1.0, 1.2), 26.0, 1.0);
      float spangle = hash12(vec2(sp.z * 91.0, 3.0));
      float valley = 0.5 + 0.5 * cos(uv.x * 13.0 * 6.2831);        // matches the geometry's 13 per metre: 1 in valleys
      float fast = smoothstep(0.006, 0.003, length(vec2((fract(uv.x * 13.0) - 0.5) / 13.0, (fract(m.y / 0.6) - 0.5) * 0.6)));
      // rust: weeps down the run (v) from the fasteners, pools in valleys, heavier toward the low end
      float run = fbmA(vec2(uv.x * 40.0, uv.y * 2.0), vec2(40.0, 2.0), 4);
      float weep = smoothstep(0.55, 0.8, run) * valley * (0.4 + 0.6 * smoothstep(0.6, 0.0, uv.y));
      float blot = smoothstep(0.62, 0.78, fbm(uv + 2.3, 4.0, 5));
      float rust = clamp(weep * 0.9 + blot * 0.7, 0.0, 1.0);
      float white = smoothstep(0.55, 0.75, fbm(uv + 7.7, 6.0, 4)) * (1.0 - rust);
      float scratch = smoothstep(0.985, 1.0, gnoise(vec2(uv.x * 3.0, uv.y * 140.0), vec2(3.0, 140.0)));
      vec3 zinc = vec3(0.56, 0.58, 0.59) * (0.88 + 0.2 * spangle);
      vec3 rustC = mix(vec3(0.27, 0.12, 0.05), vec3(0.50, 0.27, 0.11), fbm(uv * 3.0, 9.0, 3));
      vec3 c = mix(zinc, vec3(0.70, 0.70, 0.66), white * 0.6);
      c = mix(c, rustC, rust);
      c = mix(c, vec3(0.22, 0.22, 0.22), fast);
      c = mix(c, vec3(0.75, 0.76, 0.76), scratch * (1.0 - rust));
      s.albedo = c; s.height = 0.55 - rust * 0.1 + fast * 0.2 - scratch * 0.05;
      // weathered zinc is dull: a matte grey with only a soft sheen, never a mirror
      s.rough = mix(0.68 + 0.1 * spangle, 0.92, max(rust, white * 0.7));
      s.ao = 1.0 - fast * 0.4; s.metal = mix(0.45, 0.02, max(rust, white)); s.alpha = 1.0;
      return s;
    }` },
  // Rough-sawn structural timber, tile 0.4 m x 2 m along the grain: band-saw arcs, raised grain, drying checks,
  // weathered silver-brown with darker water-stained ends of the tile.
  roughTimber: { n: 3.5, aspect: 5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 m = vec2(uv.x * 0.4, uv.y * 2.0);
      float w = fbmA(uv * vec2(2.0, 1.0), vec2(2.0, 1.0), 4) - 0.5;
      float grain = fract(uv.x * 14.0 + w * 2.5 + gnoise(vec2(uv.x * 6.0, uv.y * 3.0), vec2(6.0, 3.0)) * 0.6);
      float late = smoothstep(0.7, 0.9, grain) * (1.0 - smoothstep(0.92, 1.0, grain));
      float saw = 0.5 + 0.5 * sin((m.y + m.x * 0.08 + sin(m.x * 9.0) * 0.004) / 0.0045 * 6.2831);
      float fib = gnoise(vec2(uv.x * 200.0, uv.y * 12.0), vec2(200.0, 12.0));
      float check = smoothstep(0.012, 0.0, abs(fract(uv.x * 2.0 + w * 0.5) - 0.5) - 0.488) * smoothstep(0.62, 0.8, fbmA(vec2(uv.x * 2.0, uv.y * 1.0), vec2(2.0, 1.0), 3));
      float weather = fbm(uv + 1.7, 3.0, 5);
      vec3 fresh = vec3(0.55, 0.42, 0.29), grey = vec3(0.44, 0.42, 0.39);
      vec3 c = mix(fresh, grey, smoothstep(0.3, 0.7, weather));
      c *= 1.0 - late * 0.18;
      c *= 0.94 + 0.08 * fib + 0.05 * saw;
      c *= 1.0 - check * 0.35;
      s.albedo = c; s.height = 0.6 - late * 0.06 + saw * 0.04 + fib * 0.03 - check * 0.35;
      s.rough = 0.88; s.ao = 1.0 - check * 0.7; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // Painted board-and-batten siding, tile 1.2 m x 2.4 m: 0.3 m boards with battens over the joints (also in the
  // normal), barn-red paint chalked by sun, peeling to grey wood along the grain, worst near the bottom.
  siding: { n: 4.0, aspect: 2, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 m = vec2(uv.x * 1.2, uv.y * 2.4);
      float bx = fract(m.x / 0.3) * 0.3;
      float batten = smoothstep(0.034, 0.03, abs(bx - 0.15) ) ;
      float battenEdge = smoothstep(0.004, 0.0, abs(abs(bx - 0.15) - 0.032));
      float board = floor(m.x / 0.3);
      float bv = hash12(vec2(board, 4.0));
      float w = fbmA(vec2(uv.x * 4.0, uv.y * 2.0), vec2(4.0, 2.0), 4);
      float grain = gnoise(vec2(uv.x * 60.0 + w * 10.0, uv.y * 4.0), vec2(60.0, 4.0));
      // peeling: grain-aligned flakes, more toward the bottom of the wall and on the boards' faces
      float flake = fbmA(vec2(uv.x * 24.0, uv.y * 6.0) + board, vec2(24.0, 6.0), 5);
      float peel = smoothstep(0.62, 0.7, flake + bv * 0.06);
      float peelEdge = smoothstep(0.6, 0.62, flake + bv * 0.06) - peel;
      vec3 paint = vec3(0.42, 0.12, 0.08) * (0.9 + 0.15 * bv);
      paint = mix(paint, vec3(0.52, 0.30, 0.26), smoothstep(0.45, 0.8, fbm(uv + 3.0, 3.0, 4)) * 0.45); // chalking
      vec3 wood = vec3(0.42, 0.40, 0.36) * (0.85 + 0.2 * grain);
      vec3 c = mix(paint, wood, peel);
      c = mix(c, c * 0.6, peelEdge);
      c *= 1.0 - battenEdge * 0.45;
      c *= 0.95 + 0.06 * grain;
      s.albedo = c; s.height = 0.4 + batten * 0.45 - peel * 0.04 + peelEdge * 0.03;
      s.rough = mix(0.62, 0.9, peel); s.ao = 1.0 - battenEdge * 0.6; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // Log end grain (a whole round fills the tile): growth rings around an off-centre pith, radial drying checks,
  // a sapwood band, chainsaw kerf marks, and the mill's spray-paint scale mark.
  endGrain: { n: 3.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 p = uv - vec2(0.52, 0.48);
      float r = length(p), a = atan(p.y, p.x);
      float wob = gnoise(vec2(a * 2.0, r * 4.0) + 3.0, vec2(12.6, 4.0)) * 0.03;
      float ring = fract((r + wob) * 38.0);
      float late = smoothstep(0.75, 0.92, ring);
      float sap = smoothstep(0.36, 0.44, r);
      float bark = smoothstep(0.46, 0.49, r + wob);
      float chk = 0.0;
      for (int i = 0; i < 5; i++) { float ca = float(i) * 1.37 + 0.4; float da = abs(mod(a - ca + 3.14159, 6.28318) - 3.14159); chk += smoothstep(0.02, 0.0, da * r) * smoothstep(0.42, 0.1, r) * step(0.08, r); }
      float kerf = 0.5 + 0.5 * sin((p.x * 0.8 + p.y) * 160.0 + gnoise(p * 9.0, vec2(9.0)) * 4.0);
      vec3 heart = vec3(0.62, 0.42, 0.26), sapC = vec3(0.78, 0.66, 0.48);
      vec3 c = mix(heart, sapC, sap);
      c *= 1.0 - late * 0.22;
      c *= 0.93 + 0.07 * kerf;
      c = mix(c, vec3(0.16, 0.11, 0.07), clamp(chk, 0.0, 1.0) * 0.8);
      float paint = smoothstep(0.035, 0.02, abs(length(p - vec2(-0.08, 0.1)) - 0.12)) * step(p.x, 0.0);
      paint += smoothstep(0.03, 0.015, abs(p.x - 0.12)) * step(abs(p.y + 0.05), 0.16);
      c = mix(c, vec3(0.85, 0.75, 0.1), clamp(paint, 0.0, 1.0) * 0.85 * (0.7 + 0.3 * kerf));
      c = mix(c, vec3(0.2, 0.15, 0.1), bark);
      s.albedo = c; s.height = 0.6 - late * 0.05 - chk * 0.5 + kerf * 0.04 - bark * 0.2;
      s.rough = 0.8; s.ao = 1.0 - chk * 0.6; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // Sawdust and chips: fine speckle of pale fibres, darker wet clumps, curls of planer shavings.
  sawdust: { n: 5.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float f1 = gnoise(uv * 300.0, vec2(300.0)), f2 = gnoise(uv * 90.0, vec2(90.0));
      vec3 w = worley(uv, 40.0, 1.0);
      float chip = smoothstep(0.25, 0.1, w.x) * step(0.7, w.z);
      float wet = smoothstep(0.5, 0.7, fbm(uv, 5.0, 5));
      vec3 c = mix(vec3(0.72, 0.58, 0.40), vec3(0.58, 0.44, 0.29), f2);
      c *= 0.88 + 0.2 * f1;
      c = mix(c, vec3(0.82, 0.70, 0.52), chip * 0.6);
      c = mix(c, c * 0.62, wet * 0.6);
      s.albedo = c; s.height = 0.5 + f1 * 0.2 + chip * 0.3 + f2 * 0.15;
      s.rough = 0.95 - wet * 0.3; s.ao = 0.75 + 0.25 * f1; s.metal = 0.0; s.alpha = 1.0;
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
  // One whole sandbag unwrapped, 0.96 x 0.72 m: a 52 x 34 cm top in the middle with the sides folded out round it. Woven
  // polypropylene tape (3 mm), tension folds running in from the ends and corners, a serged side seam, a hemmed end and a
  // gathered neck, damp and splash low on the sides. Near neutral: the mesh's vertex colour is the cloth.
  sandbag: { n: 5.0, aspect: 0.75, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 P = (uv - 0.5) * vec2(0.96, 0.72), q = abs(P) - vec2(0.26, 0.17);
      float rim = max(q.x, q.y); bool side = q.y > q.x; float along = side ? P.x : P.y, neck = step(0.0, P.x) * (side ? 0.0 : 1.0);
      vec2 w = uv * vec2(320.0, 240.0), cell = floor(w), f = fract(w) - 0.5;
      float over = mod(cell.x + cell.y, 2.0), warp = 1.0 - 3.4 * f.x * f.x, weft = 1.0 - 3.4 * f.y * f.y;
      float weave = over > 0.5 ? warp * (1.0 - 1.3 * f.y * f.y) : weft * (1.0 - 1.3 * f.x * f.x);
      float tape = over > 0.5 ? hash12(vec2(cell.x, 7.0)) : hash12(vec2(11.0, cell.y));
      float fine = hash12(floor(uv * vec2(1024.0, 768.0)));
      float lump = fbm(uv + 0.37, 5.0, 4), broad = fbm(uv + 1.9, 2.0, 3);
      // folds: tight at the neck, looser at the hem, long soft ones down the sides
      float wob = (fbm(uv + 4.0, 6.0, 3) - 0.5) * 0.09;
      float g1 = gnoise(vec2((along + wob * rim * 8.0) * (neck > 0.5 ? 58.0 : 34.0), rim * 5.0 + 3.0 + uSeed), vec2(512.0)), g2 = gnoise(vec2((along + wob) * 17.0 + 40.0, rim * 3.0 + 9.0), vec2(512.0));
      float fold = 1.0 - abs(g1 * 2.0 - 1.0), pull = smoothstep(-0.13, 0.05, rim) * (side ? 0.45 : 1.0); fold = pow(clamp(fold, 0.0, 1.0), 2.0);
      vec2 cr = abs(P) - vec2(0.25, 0.16); float corner = smoothstep(0.16, 0.0, length(cr)); float dg = 1.0 - abs(gnoise(vec2((cr.x - cr.y) * 38.0 + 60.0, (cr.x + cr.y) * 5.0 + 20.0), vec2(512.0)) * 2.0 - 1.0);
      float sag = 1.0 - abs(gnoise(vec2(P.x * 7.0 + wob * 14.0 + 30.0, P.y * 16.0 + wob * 30.0 + 50.0 + uSeed), vec2(512.0)) * 2.0 - 1.0);
      float h = lump * 0.42 + broad * 0.25 + fold * pull * 0.55 + pow(dg, 3.0) * corner * 0.35 + pow(sag, 5.0) * 0.16 + (g2 - 0.5) * pull * 0.3;
      // side seam on one long edge, hem across one end, the neck's cord on the other
      float sm = P.y - 0.225, seam = smoothstep(0.007, 0.003, abs(sm)), st = side && P.y > 0.0 ? smoothstep(0.016, 0.012, abs(sm)) * step(0.45, fract(P.x / 0.009 + sm * 38.0)) : 0.0; seam *= side && P.y > 0.0 ? 1.0 : 0.0;
      float hm = P.x + 0.315, hem = side || P.x > 0.0 ? 0.0 : smoothstep(0.0175, 0.015, abs(hm)), hs = side || P.x > 0.0 ? 0.0 : smoothstep(0.0022, 0.001, min(abs(hm - 0.010), abs(hm - 0.004))) * step(0.35, fract(P.y / 0.010));
      float cord = neck * smoothstep(0.006, 0.003, abs(P.x - 0.345 + (g1 - 0.5) * 0.012));
      h += seam * 0.16 + hem * 0.12 + cord * 0.35 - hs * 0.15;
      vec3 c = vec3(0.80, 0.78, 0.73) * (0.94 + 0.12 * tape) * (0.87 + 0.13 * weave) * (0.95 + 0.10 * fine);
      c *= 0.80 + 0.32 * clamp(h, 0.0, 1.2);
      c = mix(c, c * vec3(0.62, 0.56, 0.48), smoothstep(0.50, 0.72, fbm(uv + 7.0, 4.0, 5)) * 0.45);                     // dirt ground into the cloth
      c = mix(c, vec3(0.60, 0.50, 0.36) * (0.8 + 0.4 * fine), (1.0 - weave) * 0.14 + smoothstep(0.5, 0.2, fold) * pull * 0.18); // sand in the weave
      float damp = smoothstep(0.02, 0.17, rim + (fbm(uv + 2.0, 9.0, 4) - 0.5) * 0.14); c = mix(c, c * vec3(0.50, 0.43, 0.35), damp * 0.55);
      c = mix(c, vec3(0.86, 0.85, 0.80), (st * 0.5 + hs * 0.7)); c = mix(c, vec3(0.42, 0.37, 0.28), cord * 0.7);
      // a few split tapes, with frayed ends
      float fr = smoothstep(0.70, 0.76, fbm(uv + uSeed * 1.7, 22.0, 3)) * step(0.4, hash12(vec2(uSeed, 11.0))); c = mix(c, vec3(0.88, 0.86, 0.80), fr * step(0.55, over > 0.5 ? hash12(vec2(cell.x, 3.0)) : 0.2) * 0.7);
      s.albedo = c; s.height = h * 0.72 + weave * 0.03 * (1.0 + fr);
      s.rough = 0.88 + 0.08 * lump; s.ao = clamp(0.62 + 0.5 * h - seam * 0.1, 0.0, 1.0); s.metal = 0.0; s.alpha = 1.0;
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
  // Weapon flats. Phosphate bloom, cutter grain, rubbed patches and fine drag marks.
  phosphate: { n: 1.2, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float cloud = fbm(uv, 4.0, 5);
      float grit = gnoise(uv*420.0,vec2(420.0));
      float lines = fbmA(uv, vec2(210.,5.), 2);
      float rub = smoothstep(.48,.78,cloud*.75+lines*.25);
      vec2 skew = vec2(uv.x+uv.y,uv.y);
      float scar = smoothstep(.77,.94,gnoise(skew*vec2(400.,12.),vec2(400.,12.)))*smoothstep(.54,.72,cloud);
      s.albedo = vec3(.14,.15,.165)*(.55+.55*grit+.32*lines+.68*rub)+.31*scar;
      s.height = .21*grit+.14*lines-.14*scar;
      s.rough = .69-.24*rub-.12*scar+.07*(grit-.5);
      s.ao=1.; s.metal=.32+.42*rub; s.alpha=1.; return s;
    }` },
  checkering: { n: 3.5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 p=abs(fract(uv*32.)-.5);
      float top=1.-smoothstep(.14,.48,max(p.x,p.y));
      float fleck=gnoise(uv*240.,vec2(240.));
      s.albedo=vec3(.085+.09*top+.05*fleck);
      s.height=top*.76+fleck*.18; s.rough=.84-.25*top;
      s.ao=1.; s.metal=0.; s.alpha=1.; return s;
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
  // HESCO basket: welded galvanised mesh over a geotextile liner packed with sand. Seed re-rolls liner colour
  // (sand, olive, grey), how rusted and bent the mesh is, how much sand weeps from the seams and the mud splash.
  hesco: { n: 5.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float pick = hash12(vec2(uSeed, 5.0));
      vec3 liner = pick < 0.35 ? vec3(0.50,0.45,0.33) : pick < 0.6 ? vec3(0.40,0.41,0.30) : pick < 0.8 ? vec3(0.44,0.43,0.38) : vec3(0.55,0.49,0.36);
      vec2 wuv = uv * 8.0 + vec2(fbm(uv, 3.0, 3), fbm(uv + 4.0, 3.0, 3)) * 0.05 * hash12(vec2(uSeed, 6.0));   // mesh is never perfectly square
      vec2 g = fract(wuv);
      float wire = max(smoothstep(0.06, 0.0, abs(g.x - 0.5) - 0.44), smoothstep(0.06, 0.0, abs(g.y - 0.5) - 0.44));
      float lump = fbm(uv, 5.0, 5);
      float bulge = pow(abs(sin(uv.x * 25.133)), 0.5) * 0.0 + fbm(uv * vec2(1.0, 2.0), 4.0, 3);                 // sand pressing out between wires
      vec2 w = uv * 180.0;
      float weave = (sin(w.x * 3.14159) * 0.5 + 0.5) * (sin(w.y * 3.14159) * 0.5 + 0.5);
      vec3 fabric = liner * (0.75 + lump * 0.4) * (0.88 + weave * 0.15);
      fabric = mix(fabric, fabric * vec3(1.2, 1.15, 1.05), smoothstep(0.5, 1.0, uv.y) * 0.4);
      float mud = smoothstep(0.4, 0.0, fract(uv.y * 0.5 + 0.0)) * 0.0 + smoothstep(0.65, 0.95, fbm(uv + uSeed, 4.0, 4));
      fabric = mix(fabric, vec3(0.22,0.17,0.11), mud * 0.5);
      fabric = mix(fabric, vec3(0.62,0.55,0.40), smoothstep(0.7, 0.9, fbm(uv * 2.0 + 9.0 + uSeed, 6.0, 3)) * 0.35);   // spilled sand
      float rust = smoothstep(0.5, 0.78, fbm(uv + 2.0 + uSeed, 5.0, 4)) * hash12(vec2(uSeed, 8.0));
      vec3 steel = mix(vec3(0.42,0.44,0.42), vec3(0.38,0.20,0.10), rust);
      vec3 c = mix(fabric, steel, wire);
      s.albedo = c; s.height = bulge * 0.45 + lump * 0.2 + wire * 0.5; s.rough = mix(0.95, 0.5 + rust * 0.4, wire); s.ao = (0.65 + 0.35 * lump) * (1.0 - wire * 0.1); s.metal = wire * 0.8 * (1.0 - rust); s.alpha = 1.0;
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
  clothCamo: { n: 3.0, src: UNIFORM_CLOTH + 'Surf surf(vec2 uv){return uniformCloth(uv);}' },
  // Sleeve UVs are measured from the wrist. Two rows of lockstitch bind
  // the folded cuff, with thread highlights and a recessed channel below.
  sleeve: { n: 2.6, src: UNIFORM_CLOTH + /* glsl */`
    Surf surf(vec2 uv){
      Surf s=uniformCloth(uv);
      float seam=abs(abs(uv.y-0.075)-0.021);
      float channel=1.-smoothstep(0.0002,0.0021,seam);
      float stitch=channel*smoothstep(0.05,0.2,abs(fract(uv.x*124.)-0.5));
      float lint=hash12(floor(uv*uRes))-0.5;
      s.albedo*=0.94+lint*0.19-channel*0.55;
      s.albedo=mix(s.albedo,vec3(0.68,0.57,0.41),stitch*0.66);
      s.height+=0.16*lint-0.15*channel+0.25*stitch;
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
  // UV bands in weapons/hands.js. Keep seam relief, thread and wear registered
  // to the same cut lines on the palm, digits and moulded knuckle pads.
  tacticalGlove: { n: 2.6, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float u=abs(uv.x-0.5), v=uv.y;
      float grain=hash12(floor(uv*uRes))-0.5;
      float nap=fbm(uv,64.,3)-0.5, dirt=fbm(uv,9.,4)-0.5;
      float knit=sin(uv.x*1068.14+1.5*sin(v*1120.))*cos(v*860.);
      float edge=u-0.185+0.036*cos(22.*v)+0.012*sin(v*52.);
      float cut=min(-edge,0.32-v-0.05*cos(u*19.));
      float run=v*61.;
      float rubber=0., deboss=0., crease=0.;
      if(v>0.5 && v<0.81){
        // Separate thumb and finger islands. The two carbon-coloured
        // guards float on ribbed stretch fabric across the joint.
        float x=(fract(uv.x*2.)-0.5)/0.96;
        float t=(v-0.51)/0.29;
        float joint=t+0.026*cos(12.566*x)+0.019*nap;
        float fold=min(abs(joint-0.36),abs(joint-0.61));
        crease=(1.-smoothstep(0.002,0.03,fold))*(0.6+nap);
        float side=abs(x)-0.218-0.025*cos(t*12.);
        cut=min(-side*0.36,(0.77-joint)*0.29);
        run=t*29.;
        if(uv.x<0.5){
          vec2 d=vec2(abs(x)*0.78,min(abs(joint-0.214),abs(joint-0.485)))-vec2(0.078,0.076);
          float panel=length(max(d,0.))+min(max(d.x,d.y),0.)-0.025;
          rubber=1.-smoothstep(-0.005,0.005,panel);
          deboss=rubber*(1.-smoothstep(0.004,0.015,abs(fract(joint*26.)-0.5)*0.06));
          cut=min(cut,abs(panel)*0.32);
        }else{
          // Reinforced thumb saddle, crosswise seam and flex ribs.
          float saddle=0.29*(t-0.50-0.06*cos(x*12.566));
          cut=min(abs(cut),abs(saddle));
          run=abs(saddle)<0.02 ? x*26. : run;
          float rib=abs(fract(joint*26.)-0.5);
          deboss=(1.-smoothstep(0.04,0.27,rib))*(1.-smoothstep(0.04,0.095,abs(joint-0.655)));
        }
      }
      float suede=1.-smoothstep(-0.002,0.002,cut);
      if(uv.x>0.5 && v>0.5 && v<0.81) suede=0.78;
      float seam=abs(cut);
      if(v>0.34 && v<0.5){
        seam=abs(abs(v-0.433)-0.049);
        run=uv.x*66.;
        // The fastening tab has a box stitch with crossed load paths.
        vec2 box=abs(vec2(uv.x-0.563,v-0.433));
        if(box.x<0.047 && box.y<0.041){
          float crossLine=abs(box.x-box.y);
          float border=abs(max(box.x,box.y)-0.034);
          seam=min(border,crossLine)+0.009;
          run=border<crossLine ? min(box.x,box.y)*73. : box.x*102.;
        }
        rubber=1.-smoothstep(0.047,0.05,abs(v-0.433));
      }
      if(v>0.81){
        rubber=1.;
        float stripe=abs(v-0.90)-0.013*cos(u*4.);
        seam=abs(stripe)>0.021 ? abs(fract(stripe*60.)-0.5)*0.016 : 0.1;
        deboss=1.-smoothstep(0.12,0.31,length(fract(uv*vec2(9.,64.))-0.5));
      }
      float groove=1.-smoothstep(0.001,0.005,seam);
      float thread=(1.-smoothstep(0.0005,0.0023,abs(seam-0.009)))*
                   smoothstep(0.08,0.22,abs(fract(run)-0.5))*step(v,0.81);
      float wear=smoothstep(0.10,0.38,dirt+nap*0.6+0.2*(1.-smoothstep(0.,0.024,seam)));
      vec3 c=mix(vec3(0.55,0.46,0.33),vec3(0.44,0.355,0.265),suede);
      c=mix(c,vec3(0.32,0.275,0.219),rubber);
      float relief=mix(knit*0.14,nap*0.35,suede)*(1.-rubber)+grain*0.16;
      float valleys=0.5*groove+0.32*deboss+0.52*crease;
      c*=max(0.18,1.+relief+0.42*dirt-valleys);
      c=mix(c,vec3(0.77,0.66,0.48),0.23*wear+0.55*thread);
      s.albedo=c;
      s.height=0.5+relief-0.44*valleys+0.24*thread;
      s.rough=0.9-0.19*rubber-0.1*wear;
      s.ao=1.-0.46*groove; s.metal=0.; s.alpha=1.;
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
  // Amber varnish over thin laminations. The dark ply boundaries and fine
  // pores follow the same grain, but only exposed wood has strong relief.
  rifleWood: { n: 1.6, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float flow = fbmA(uv, vec2(2., 6.), 4);
      vec2 q = vec2(uv.x, uv.y + .043 * flow);
      float ply = smoothstep(.43,.5,abs(fract(q.y*52.)-.5));
      float grain = fbmA(q, vec2(4., 74.), 3);
      float pore = gnoise(q*vec2(24.,330.), vec2(24.,330.));
      float scuff = smoothstep(.65,.82,fbm(uv,5.,5)*.75 + pore*.25);
      vec3 stain = mix(vec3(.28,.105,.045),vec3(.69,.38,.17),.65*grain + .35*flow);
      s.albedo = mix(stain*(.91+.21*pore-.19*ply),vec3(.68,.47,.28),.7*scuff);
      s.height = (.12*pore+.06*grain)*(1.+scuff) - .04*ply;
      s.rough = .34+.14*grain+.32*scuff; s.ao=1.; s.metal=0.; s.alpha=1.; return s;
    }` },
  // Moulded composite magazine and grip. Dark clumps of fibre in translucent brown resin.
  rifleResin: { n: 1.1, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float cloud=fbm(uv,5.,5);
      vec2 q=vec2(uv.x+uv.y+.085*cloud,uv.y);
      float fibre=fbmA(q,vec2(87.,14.),3);
      float fleck=smoothstep(.62,.82,fibre*.65+cloud*.35);
      float rub=smoothstep(.51,.77,fbm(uv,3.,4));
      s.albedo=mix(vec3(.33,.12,.058),vec3(.66,.32,.135),.48*cloud+.52*fibre)*(1.-.52*fleck);
      s.height=.09*fibre-.06*fleck; s.rough=.52-.18*rub+.09*fleck;
      s.ao=1.; s.metal=0.; s.alpha=1.; return s;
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
// seeded sheet variants: a wall of plywood never repeats the same sheet side by side
RECIPES.plywoodB = { ...RECIPES.plywood, seed: 7 };
RECIPES.plywoodC = { ...RECIPES.plywood, seed: 13 };

Object.assign(RECIPES, BARK_RECIPES);

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function makeMaterial(recipe) {
  const phys = recipe.phys ? `#define PHYS\n#define PHYS_W ${recipe.phys[0].toFixed(4)}\n#define PHYS_DEPTH ${recipe.phys[1].toFixed(4)}\n` : '';
  const frag = LIB + `\n#define NSTRENGTH ${(recipe.n || 1).toFixed(2)}\n${phys}struct Surf { vec3 albedo; float height; float rough; float ao; float metal; float alpha; };\n` + recipe.src + FOOT;
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: frag,
    uniforms: { uRes: { value: new THREE.Vector2(512, 512) }, uMode: { value: 0 }, uSeed: { value: recipe.seed ?? 1 } },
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
    this.cache = {}; this.late = []; this.prepared = false;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
  }

  _material(name) { return RECIPES[name]._mat ??= makeMaterial(RECIPES[name]); }

  /** one picture of a recipe (mode 0 albedo, 1 normal, 2 ORM), drawn into a target of its own */
  _draw(name, size, mode, h, seed, then = () => {}) {
    const mat = this._material(name), recipe = RECIPES[name];
    mat.uniforms.uSeed.value = seed ?? recipe.seed ?? 1;
    mat.uniforms.uRes.value.set(size, h);
    mat.uniforms.uMode.value = mode;
    this.quad.material = mat;
    const rt = new THREE.WebGLRenderTarget(size, h, { type: THREE.UnsignedByteType, depthBuffer: false });
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.cam);
    then(); // while the picture is still bound
    this.renderer.setRenderTarget(prev);
    return rt;
  }
  /** the picture's bytes, at once: the page is held until the graphics card has drawn it */
  _renderRaw(name, size, mode, h = size, seed = null) {
    const rt = this._draw(name, size, mode, h, seed), buf = new Uint8Array(size * h * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, size, h, buf);
    rt.dispose();
    return buf;
  }
  /** the same without holding the page: a fence says when the bytes are there. (three.js's readRenderTargetPixelsAsync first asks the card
   *  what formats it reads, and that answer waits behind every picture under way: 130 to 190 ms) */
  async _paint(name, size, mode, h = size, seed = null) {
    const gl = this.renderer.getContext(), P = gl.PIXEL_PACK_BUFFER, store = gl.createBuffer(), buf = new Uint8Array(size * h * 4);
    const rt = this._draw(name, size, mode, h, seed, () => { gl.bindBuffer(P, store); gl.bufferData(P, buf.byteLength, gl.STREAM_READ); gl.readPixels(0, 0, size, h, gl.RGBA, gl.UNSIGNED_BYTE, 0); gl.bindBuffer(P, null); });
    await cardDone(gl);
    gl.bindBuffer(P, store); gl.getBufferSubData(P, 0, buf); gl.bindBuffer(P, null); gl.deleteBuffer(store); rt.dispose();
    return buf;
  }

  /**
   * Paint everything a level will ask for, behind the loading screen: shaders compiled side by side, a few pictures under way at once, and
   * each texture sent to the card. After this get() and getArray() only look up. wanted: 'name', 'name@1024' or [names, size] for an
   * array; tell(done, total, name) counts textures. What a level asks for and didn't list is painted late, holding the page: see `late`.
   */
  async prepare(wanted, tell = () => {}) {
    const sets = [], jobs = [];
    for (const w of wanted) {
      if (Array.isArray(w)) { const [names, size] = w, data = [0, 1, 2].map(() => new Uint8Array(size * size * 4 * names.length)); let left = names.length;
        names.forEach((n, i) => sets.push({ n, name: n, size, h: size, seed: null, store: p => { p.forEach((b, m) => data[m].set(b, i * size * size * 4)); return --left ? null : this._storeArray(names, size, data); } }));
      } else { const [n, s] = w.split('@'), size = +(s ?? 512); if (!this.cache[n + size]) sets.push({ n, ...this._spec(n, size), size, store: p => this._store(n, size, p) }); }
    }
    const watch = new ShaderWatch(this.renderer), first = [...new Set(sets.map(s => s.name))], like = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: false }), prev = this.renderer.getRenderTarget();
    for (const n of first) { this.quad.material = this._material(n); this.renderer.setRenderTarget(like); this.renderer.compile(this.scene, this.cam); this.renderer.setRenderTarget(prev); await breathe(); }
    await watch.settle(); await watch.introduce(); like.dispose();
    let done = 0; const next = sets[Symbol.iterator](); tell(0, sets.length, '');
    const painter = async () => { for (const s of next) {
      const pictures = []; for (const mode of [0, 1, 2]) { pictures.push(await this._paint(s.name, s.size, mode, s.h, s.seed)); await breathe(); }
      const made = s.store(pictures); for (const t of made ? [made.map ?? made.albedo, made.normalMap ?? made.normal, made.orm] : []) { this.renderer.initTexture(t); await breathe(); }
      tell(++done, sets.length, s.n);
    } };
    jobs.push(painter(), painter(), painter()); await Promise.all(jobs);
    this.prepared = true;
  }

  _tex(data, size, srgb, wrap = true, h = size) {
    const t = new THREE.DataTexture(data, size, h, THREE.RGBAFormat, THREE.UnsignedByteType);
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

  // Returns { map, normalMap, orm } for a recipe. A recipe with `aspect` renders size x (size * aspect) texels so
  // a non-square tile keeps square texels (equal density around and along a trunk).
  // A name like 'sandbag~3' is the same recipe re-rolled with seed 3: every noise field and palette pick differs,
  // so a handful of variants stops a repeated material from reading as one tiled photo.
  get(fullName, size = 512) {
    const key = fullName + size;
    if (this.cache[key]) return this.cache[key];
    if (this.prepared) this.late.push(`${fullName}@${size}`);
    const { name, seed, h } = this._spec(fullName, size);
    return this._store(fullName, size, [0, 1, 2].map(mode => this._renderRaw(name, size, mode, h, seed)));
  }
  _spec(fullName, size) {
    const [name, sd] = fullName.split('~');
    return { name, seed: sd === undefined ? null : 1 + Number(sd) * 7.31, h: Math.round(size * (RECIPES[name].aspect || 1)) };
  }
  _store(fullName, size, [alb, nor, orm]) {
    const { name, h } = this._spec(fullName, size), card = !!RECIPES[name].card;
    if (card) for (let i = 0; i < size * h; i++) alb[i * 4 + 3] = orm[i * 4 + 3]; // alpha into albedo
    const set = {
      map: this._tex(alb, size, true, !card, h),
      normalMap: this._tex(nor, size, false, !card, h),
      orm: this._tex(orm, size, false, !card, h),
      raw: import.meta.env.DEV ? { alb, nor, orm, size, h } : null, // CPU copies only for __dev.tex
    };
    return (this.cache[fullName + size] = set);
  }

  // Build texture arrays for terrain layers.
  getArray(names, size = 1024) {
    const key = names.join() + size; if (this.cache[key]) return this.cache[key];
    if (this.prepared) this.late.push(`[${names}]@${size}`);
    return this._storeArray(names, size, [0, 1, 2].map(mode => {
      const data = new Uint8Array(size * size * 4 * names.length);
      names.forEach((n, i) => data.set(this._renderRaw(n, size, mode), i * size * size * 4));
      return data;
    }));
  }
  _storeArray(names, size, data) {
    const make = (mode, srgb) => {
      const t = new THREE.DataArrayTexture(data[mode], size, size, names.length);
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
    return (this.cache[names.join() + size] = { albedo: make(0, true), normal: make(1, false), orm: make(2, false) });
  }
}
