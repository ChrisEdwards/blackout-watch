// Mission 02's generated textures: the dry seabed's six ground layers, and the steel, paint, rust and rope of its ships.
// Same format as src/render/texgen.js; albedo is authored in display space.
import { RECIPES } from '../../render/texgen.js';

export const DRY_LAYERS = ['drySand', 'saltCrust', 'crackedMud', 'limestone', 'shellBed', 'saltTrack'];

Object.assign(RECIPES, {
  // wind-rippled sand, tile 2.4 m: asymmetric ripples that fork and die out, coarse grains caught in the troughs
  drySand: { n: 5.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float w1 = fbm(uv, 2.0, 4) - 0.5, w2 = fbm(uv + 3.3, 5.0, 3) - 0.5;
      float ph = (uv.x + uv.y) * 14.0 + w1 * 5.0 + w2 * 1.6;
      float f = fract(ph);
      float rip = f < 0.68 ? smoothstep(0.0, 0.68, f) : 1.0 - smoothstep(0.68, 1.0, f);
      float amp = 0.35 + 0.65 * smoothstep(0.3, 0.6, fbm(uv + 7.0, 3.0, 3));
      float grain = gnoise(uv * 420.0, vec2(420.0)), g2 = hash12(floor(uv * 700.0));
      float coarse = (1.0 - rip) * smoothstep(0.45, 0.8, fbm(uv * 1.0 + 1.1, 24.0, 3));
      float tone = fbm(uv + 2.0, 3.0, 5);
      vec3 c = mix(vec3(0.63, 0.51, 0.36), vec3(0.74, 0.62, 0.46), tone);
      c = mix(c, vec3(0.50, 0.40, 0.30), coarse * 0.6);
      c *= 0.93 + 0.1 * rip * amp + 0.10 * (grain - 0.5) + 0.05 * (g2 - 0.5);
      s.albedo = c; s.height = 0.35 + rip * amp * 0.42 + grain * 0.05; s.rough = 0.94; s.ao = 0.86 + 0.14 * rip; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // salt pan, tile 5 m: polygons with raised, crumbling pressure ridges, windows of stained brine crust inside
  saltCrust: { n: 7.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 q = uv + (vec2(fbm(uv, 4.0, 4), fbm(uv + 5.0, 4.0, 4)) - 0.5) * 0.09;
      vec4 v = voronoiB(q, vec2(5.0), 0.95, vec2(1.0));
      float jag = fbm(uv, 40.0, 3);
      float ridge = smoothstep(0.085, 0.0, v.x + (jag - 0.5) * 0.07);
      float crack = smoothstep(0.012, 0.0, abs(v.x - 0.006 + (jag - 0.5) * 0.02));
      vec3 w = worley(uv, 38.0, 1.0); float pop = smoothstep(0.32, 0.05, w.x) * step(0.55, w.z);
      float mott = fbm(uv + v.y * 3.0, 6.0, 5), fine = gnoise(uv * 260.0, vec2(260.0));
      vec3 c = mix(vec3(0.71, 0.66, 0.58), vec3(0.87, 0.85, 0.80), smoothstep(0.35, 0.65, mott));
      c = mix(c, vec3(0.70, 0.54, 0.44), smoothstep(0.62, 0.8, fbm(uv + 9.0, 3.0, 4)) * 0.45);
      c = mix(c, vec3(0.93, 0.92, 0.89), ridge * 0.8);
      c = mix(c, vec3(0.38, 0.32, 0.26), crack * 0.75);
      c *= 0.95 + 0.08 * fine; c = mix(c, c * 1.06, pop);
      s.albedo = c; s.height = 0.35 + ridge * 0.42 * (0.7 + 0.6 * jag) - crack * 0.35 + pop * 0.07 + mott * 0.06 + fine * 0.02;
      s.rough = 0.72 - ridge * 0.05 + mott * 0.12; s.ao = 1.0 - crack * 0.6; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // lake-bed clay, tile 3 m: two generations of drying cracks, plates curling up at the rim
  crackedMud: { n: 9.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 q = uv + (vec2(fbm(uv, 6.0, 3), fbm(uv + 4.0, 6.0, 3)) - 0.5) * 0.05;
      vec4 a = voronoiB(q, vec2(7.0), 0.9, vec2(0.43)), b = voronoiB(q + 0.37, vec2(19.0), 0.95, vec2(0.158));
      float big = 1.0 - smoothstep(0.008, 0.022, a.x), sm = (1.0 - smoothstep(0.002, 0.007, b.x)) * step(0.35, fract(a.y * 7.0));
      float crack = max(big, sm * 0.7);
      float curl = smoothstep(0.075, 0.02, a.x) * (1.0 - big);
      float grain = fbm(uv, 60.0, 3), tone = fract(a.y * 13.7);
      vec3 c = mix(vec3(0.40, 0.35, 0.285), vec3(0.53, 0.47, 0.39), tone * 0.6 + grain * 0.4);
      c = mix(c, vec3(0.72, 0.68, 0.61), curl * 0.45 + smoothstep(0.6, 0.8, fbm(uv + 8.0, 5.0, 4)) * 0.4);
      c = mix(c, vec3(0.12, 0.10, 0.08), crack * 0.9);
      s.albedo = c; s.height = 0.55 + curl * 0.2 + tone * 0.06 - crack * 0.55 + grain * 0.05; s.rough = 0.9; s.ao = 1.0 - crack * 0.7; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // bluff rock, tile 5 m: bedded pale limestone and clay, undercut beds, vertical joints, shell hash
  limestone: { n: 7.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float w = fbmA(uv, vec2(3.0, 2.0), 4) - 0.5;
      float y = uv.y * 11.0 + w * 1.6; float id = mod(floor(y), 11.0), f = fract(y);
      float hard = step(0.45, hash12(vec2(id, 3.0)));
      float bed = smoothstep(0.0, 0.14, f) * (1.0 - smoothstep(0.86, 1.0, f));
      float jx = uv.x * 6.0 + hash12(vec2(id, 9.0)) * 6.0 + (fbm(uv, 12.0, 3) - 0.5) * 0.7;
      float joint = smoothstep(0.05, 0.0, abs(fract(jx) - 0.5)) * hard;
      float rough = fbm(uv, 14.0, 5), pit = smoothstep(0.24, 0.05, worley(uv, 26.0, 1.0).x);
      vec3 c = mix(vec3(0.55, 0.46, 0.36), vec3(0.73, 0.66, 0.55), hard * 0.7 + rough * 0.3);
      c = mix(c, vec3(0.60, 0.42, 0.29), smoothstep(0.6, 0.78, fbm(uv + 5.0, 4.0, 4)) * 0.5);
      c *= 0.84 + 0.2 * bed; c *= 1.0 - joint * 0.45; c *= 1.0 - pit * 0.18;
      s.albedo = c; s.height = 0.3 + hard * 0.3 * bed + rough * 0.24 - joint * 0.35 - pit * 0.15; s.rough = 0.92; s.ao = (0.6 + 0.4 * bed) * (1.0 - joint * 0.4); s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // strand line, tile 2 m: cockle shells and shell hash over grey silt
  shellBed: { n: 8.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float base = fbm(uv, 30.0, 4);
      vec3 c = mix(vec3(0.46, 0.41, 0.34), vec3(0.58, 0.52, 0.44), base); float h = 0.2 + base * 0.15, r = 0.92;
      for (int L = 0; L < 3; L++) {
        float fr = L == 0 ? 60.0 : (L == 1 ? 34.0 : 21.0);
        vec2 p = uv * fr, i = floor(p), f = fract(p) - 0.5; vec2 cell = mod(i, vec2(fr)) + float(L) * 17.0;
        vec2 rnd = hash22(cell); vec2 d = f - (rnd - 0.5) * 0.35; float a = hash12(cell + 5.0) * 6.283;
        d = mat2(cos(a), -sin(a), sin(a), cos(a)) * d; d.x *= 1.25; float R = 0.17 + 0.16 * hash12(cell + 2.0);
        float m = smoothstep(R, R - 0.05, length(d)) * step(hash12(cell + 8.0), L == 2 ? 0.45 : 0.75);
        float ang = atan(d.x, d.y + R * 0.9), ribs = 0.5 + 0.5 * cos(ang * 26.0), rings = 0.5 + 0.5 * sin(length(d + vec2(0.0, R * 0.9)) / R * 16.0);
        float dome = sqrt(max(0.0, 1.0 - dot(d, d) / (R * R)));
        vec3 sc = mix(vec3(0.86, 0.81, 0.72), vec3(0.72, 0.52, 0.40), step(0.72, hash12(cell + 4.0))); sc = mix(sc, vec3(0.45, 0.42, 0.40), step(0.9, hash12(cell + 6.0)));
        c = mix(c, sc * (0.78 + 0.16 * ribs + 0.1 * rings), m); h = mix(h, 0.35 + float(L) * 0.1 + dome * 0.3 + ribs * 0.05, m); r = mix(r, 0.6, m);
      }
      s.albedo = c; s.height = h; s.rough = r; s.ao = 0.7 + 0.3 * smoothstep(0.2, 0.6, h); s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // vehicle track, tile 4 m: crust ground to powder, tread blocks along both ways, crushed plates
  saltTrack: { n: 5.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float tone = fbm(uv, 4.0, 5), grain = fbm(uv, 50.0, 3);
      vec4 v = voronoiB(uv, vec2(26.0), 1.0, vec2(0.154)); float chip = step(0.6, v.y) * smoothstep(0.004, 0.02, v.x);
      vec2 t = uv * vec2(8.0, 40.0); float tread = smoothstep(0.2, 0.3, fract(t.y + step(0.5, fract(t.x)) * 0.5)) * smoothstep(0.35, 0.6, fbmA(uv + 2.0, vec2(8.0, 1.0), 3));
      vec3 c = mix(vec3(0.56, 0.48, 0.38), vec3(0.71, 0.65, 0.56), tone);
      c = mix(c, vec3(0.80, 0.77, 0.71), chip * 0.35); c *= 0.92 + 0.1 * grain; c *= 1.0 - tread * 0.07;
      s.albedo = c; s.height = 0.45 + chip * 0.15 + grain * 0.14 - tread * 0.12 + tone * 0.1; s.rough = 0.92; s.ao = 0.95; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },

  // ship's paint, tile 3 m: a neutral coat (tinted per piece) of many brushed layers, chalked, blistered and chipped.
  // height carries the chips, alpha-free; the ship material mixes scale rust in where the coat has failed.
  shipPaint: { n: 1.5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float mott = fbm(uv, 4.0, 5), peel = fbm(uv + 2.0, 150.0, 2), lap = fbmA(uv, vec2(5.0, 70.0), 3);
      vec4 v = voronoiB(uv + (vec2(fbm(uv, 7.0, 3), fbm(uv + 5.0, 7.0, 3)) - 0.5) * 0.10, vec2(22.0), 1.0, vec2(0.136));   // hairline crazing where it has dried out
      float craze = smoothstep(0.0028, 0.0008, v.x) * smoothstep(0.54, 0.66, fbm(uv + 9.0, 5.0, 4));
      float c = 0.86 + 0.13 * (mott - 0.5) + 0.05 * (lap - 0.5) + 0.05 * (peel - 0.5);
      s.albedo = vec3(c) * mix(vec3(1.0), vec3(0.97, 0.93, 0.85), smoothstep(0.45, 0.7, mott)) * (1.0 - craze * 0.4);
      s.height = 0.5 + peel * 0.035 + lap * 0.04 + mott * 0.06 - craze * 0.05; s.rough = 0.6; s.ao = 1.0; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // where paint fails, tile 3 m. Not a picture: read from the orm map. r = how readily each flake lets go (angular chips
  // with ragged rims), g = runs of rust water, b = broad cloud used at large scales, all centred on 0.5
  paintWear: { n: 1.0, src: /* glsl */`
    float sp(float x, float k){ return clamp((x - 0.5) * k + 0.5, 0.0, 1.0); }
    Surf surf(vec2 uv){
      Surf s;
      vec2 q = uv + (vec2(fbm(uv, 16.0, 4), fbm(uv + 3.0, 16.0, 4)) - 0.5) * 0.045;
      float e = sp(fbm(uv + 1.7, 9.0, 7), 1.9), c1 = worley(q, 26.0, 1.0).z, c2 = worley(q + 0.31, 64.0, 1.0).z;
      s.ao = clamp(e * 0.68 + c1 * 0.20 + c2 * 0.12, 0.0, 1.0);
      s.rough = sp(fbmA(uv + 5.0, vec2(38.0, 2.0), 4), 2.0); s.metal = sp(fbm(uv + 8.0, 3.0, 6), 2.1);
      s.albedo = vec3(s.ao, s.rough, s.metal); s.height = 0.5; s.alpha = 1.0;
      return s;
    }` },
  // forty years of scale, tile 3 m: pitted dark oxide, blistered, dusted with fresh orange
  scaleRust: { n: 6.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float big = fbm(uv, 4.0, 6), mid = fbm(uv + 4.0, 18.0, 5), fine = fbm(uv + 7.0, 110.0, 3);
      vec3 w = worley(uv + (vec2(mid) - 0.5) * 0.03, 34.0, 1.0); float blister = smoothstep(0.42, 0.05, w.x) * step(0.45, w.z);
      float pit = smoothstep(0.30, 0.05, worley(uv + 0.5, 90.0, 1.0).x) * smoothstep(0.4, 0.6, mid);
      vec3 c = mix(vec3(0.275, 0.200, 0.165), vec3(0.440, 0.285, 0.195), smoothstep(0.34, 0.62, mid));
      c = mix(c, vec3(0.640, 0.420, 0.245), smoothstep(0.50, 0.72, big) * smoothstep(0.35, 0.65, fine) * 0.85);
      c = mix(c, vec3(0.36, 0.29, 0.25), blister * 0.35); c *= 1.0 - pit * 0.55; c *= 0.82 + 0.36 * fine;
      s.albedo = c; s.height = 0.35 + mid * 0.22 + blister * 0.16 + fine * 0.13 - pit * 0.18; s.rough = 0.94; s.ao = 1.0 - pit * 0.45; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
  // sun-split hull planking for the trawlers, tile 1.2 m x 2.4 m along the grain: caulked seams, paint flaking off grey wood
  boatPlank: { n: 4.0, aspect: 2, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float px = uv.x * 8.0, b = floor(px), f = fract(px);
      float seam = smoothstep(0.07, 0.02, min(f, 1.0 - f)), bv = hash12(vec2(b, 4.0));
      float w = fbmA(uv, vec2(4.0, 2.0), 4), grain = gnoise(vec2(uv.x * 90.0 + w * 12.0, uv.y * 5.0), vec2(90.0, 5.0));
      float split = smoothstep(0.93, 1.0, gnoise(vec2(uv.x * 48.0, uv.y * 2.0 + b), vec2(48.0, 2.0)) + 0.12) ;
      float flake = smoothstep(0.435, 0.455, fbmA(uv + b, vec2(26.0, 5.0), 6) * 0.8 + fbmA(uv, vec2(150.0, 12.0), 3) * 0.2 + 0.09 * (bv - 0.5) + 0.035);
      vec3 wood = mix(vec3(0.46, 0.42, 0.37), vec3(0.62, 0.575, 0.51), grain) * (0.85 + 0.25 * bv), paint = vec3(0.92) * (0.86 + 0.14 * w);
      float butt = smoothstep(0.004, 0.0015, abs(fract(uv.y + bv) - 0.5));
      vec3 c = mix(wood, paint, flake); c *= 1.0 - max(seam, butt) * 0.6; c *= 1.0 - split * 0.55;
      s.albedo = c; s.height = 0.5 + flake * 0.12 + grain * 0.08 - seam * 0.35 - split * 0.3 - butt * 0.3; s.rough = 0.88 - flake * 0.12; s.ao = 1.0 - seam * 0.5 - split * 0.4; s.metal = 0.0;
      s.alpha = flake; return s;
    }` },
  // bare softwood gone grey, eight boards across a 1.2 m tile, 3.4 m along: growth rings, knots the grain flows round, drying checks
  oldBoard: { n: 5.0, aspect: 2, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float b = floor(uv.x * 8.0), f = fract(uv.x * 8.0), bv = hash12(vec2(b, 4.0)); vec2 m = vec2((f - 0.5) * 0.15, uv.y * 3.4);
      vec2 kc = vec2((hash12(vec2(b, 9.0)) - 0.5) * 0.09, (0.15 + 0.7 * hash12(vec2(b, 11.0))) * 3.4), kd = m - kc; float kr = length(kd * vec2(1.0, 0.62)), kn = 0.008 + 0.010 * hash12(vec2(b, 13.0));
      float bend = 0.030 * exp(-dot(kd * vec2(16.0, 7.0), kd * vec2(16.0, 7.0))) * sign(kd.x);                         // grain parts round the knot
      float wav = (fbmA(uv + b * 0.13, vec2(8.0, 2.0), 4) - 0.5) * 0.05, gx = m.x + wav - bend + bv * 3.0;
      float ring = 0.5 + 0.5 * sin(gx * 520.0 + (fbmA(uv, vec2(24.0, 3.0), 3) - 0.5) * 9.0), fib = gnoise(vec2(uv.x * 300.0, uv.y * 14.0), vec2(300.0, 14.0));
      float check = smoothstep(0.71, 0.80, gnoise(vec2(uv.x * 72.0, uv.y * 3.0 + b), vec2(72.0, 3.0))) * smoothstep(0.35, 0.6, fib);
      float knot = smoothstep(kn, kn * 0.7, kr), halo = smoothstep(kn * 2.4, kn, kr), soil = fbm(uv + bv, 5.0, 5), edge = smoothstep(0.0, 0.05, min(f, 1.0 - f));
      vec3 c = mix(vec3(0.400, 0.335, 0.270), vec3(0.610, 0.545, 0.460), ring * 0.55 + fib * 0.45) * (0.78 + 0.44 * bv);
      c = mix(c, vec3(0.55, 0.535, 0.505), smoothstep(0.45, 0.68, soil) * 0.55); c = mix(c, vec3(0.24, 0.165, 0.115), max(knot * 0.85, halo * 0.35)); c *= (1.0 - check * 0.75) * mix(0.6, 1.0, edge);
      s.albedo = c; s.height = 0.5 + ring * 0.05 + fib * 0.07 - check * 0.30 + knot * 0.05 - (1.0 - edge) * 0.2; s.rough = 0.9 - knot * 0.2; s.ao = 1.0 - check * 0.5; s.metal = 0.0; s.alpha = 1.0; return s;
    }` },
  // knotted trawl net, a cut-out card: diamond mesh, a few torn cells, weed and silt caught in it
  trawlNet: { n: 3.0, card: true, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 q = uv * 16.0 + (vec2(fbm(uv, 3.0, 3), fbm(uv + 2.0, 3.0, 3)) - 0.5) * 1.6; vec2 r = vec2(q.x + q.y, q.x - q.y) * 0.7071;
      vec2 f = abs(fract(r) - 0.5); float d = min(0.5 - f.x, 0.5 - f.y); vec2 i = floor(r);
      float twine = smoothstep(0.085, 0.045, d), knot = smoothstep(0.2, 0.12, length(vec2(0.5 - f.x, 0.5 - f.y)));
      float torn = step(0.93, hash12(i + 3.0)) * 0.0; float weed = smoothstep(0.66, 0.74, fbm(uv + 3.0, 9.0, 4));
      float a = max(max(twine, knot) * (1.0 - torn), weed);
      vec3 c = mix(vec3(0.20, 0.30, 0.27), vec3(0.36, 0.34, 0.24), fbm(uv, 5.0, 3)); c = mix(c, vec3(0.45, 0.38, 0.27), weed);
      s.albedo = c * (0.75 + 0.35 * knot); s.height = a * 0.5 + knot * 0.3; s.rough = 0.95; s.ao = 1.0; s.metal = 0.0; s.alpha = a; return s;
    }` },
  // desert garnish net, tile 1.3 m: 5 cm knotted net carrying cloth cut into curling tongues, laid like scales in three layers.
  // Patches of three desert colours run across it; about a third of it is holes. Alpha = cloth or cord.
  garnish: { n: 7.0, card: true, src: /* glsl */`
    float tongue(vec2 p, float r){ // a leaf cut round three sides: broad, blunt, ragged at the tip
      float w = 0.40 * r * (1.0 - 0.35 * smoothstep(-0.2, 0.75, p.y)); return max(abs(p.x) - w, abs(p.y - 0.12) - 0.56 * r);
    }
    Surf surf(vec2 uv){
      Surf s;
      const float N = 15.0; float top = -1.0, cover = 0.0, tone = 0.0, curl = 0.0; vec2 at = uv;
      for (int l = 0; l < 3; l++) {
        vec2 q = uv * N + float(l) * vec2(0.37, 0.61), i = floor(q);
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 c = i + vec2(x, y), k = mod(c, vec2(N)) + float(l) * 31.0; vec2 h = hash22(k); float h3 = hash12(k + 7.7);
          if (h3 < 0.42) continue;
          vec2 p = q - c - 0.5 - (h - 0.5) * 0.7; float a = (h.x - 0.5) * 2.6 + (h.y > 0.5 ? 3.1416 : 0.0) + (gnoise(q * 0.4, vec2(N)) - 0.5) * 2.0; p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
          p.x += 0.16 * p.y * p.y * (h.x - 0.5) * 4.0; float d = tongue(p, 0.8 + 0.55 * h.y) + (gnoise(uv * 90.0, vec2(90.0)) - 0.5) * 0.10;
          float z = float(l) * 0.3 + h3 * 0.28 + 0.25 * smoothstep(-0.4, 0.7, p.y);
          if (d < 0.0 && z > top) { top = z; cover = 1.0; tone = h3; curl = smoothstep(-0.4, 0.75, p.y) - 0.6 * smoothstep(0.12, 0.0, -d); at = (c + 0.5) / N; }
        }
      }
      vec2 g = uv * 26.0 + (vec2(fbm(uv, 4.0, 2), fbm(uv + 3.0, 4.0, 2)) - 0.5) * 1.4; vec2 e = 0.5 - abs(fract(g) - 0.5); float cord = smoothstep(0.075, 0.045, min(e.x, e.y));
      float b1 = fbm(at + 1.0, 3.0, 3), b2 = fbm(at + 5.0, 4.0, 3);
      vec3 c = vec3(0.70, 0.60, 0.44); c = mix(c, vec3(0.50, 0.39, 0.27), step(0.53, b1)); c = mix(c, vec3(0.46, 0.45, 0.32), step(0.58, b2));
      c *= (0.84 + 0.30 * tone) * (0.72 + 0.36 * clamp(curl, 0.0, 1.0)); vec2 w = fract(uv * 512.0) - 0.5; c *= 0.94 + 0.10 * hash12(floor(uv * 512.0));
      c = mix(vec3(0.34, 0.29, 0.20), c, cover);
      s.albedo = c; s.height = cover > 0.5 ? 0.3 + top * 0.45 + curl * 0.22 : cord * 0.2; s.rough = 0.95; s.ao = cover > 0.5 ? 0.55 + 0.45 * clamp(top + 0.25, 0.0, 1.0) : 0.7; s.metal = 0.0; s.alpha = max(cover, cord); return s;
    }` },
  // proofed cotton duck, tile 2 m: 1 mm weave with slubs, puckers and creases from folding, sun-bleach, tide marks, grease and dust.
  // Neutral: vertex colour is the cloth
  duck: { n: 6.0, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 px = uv * 1024.0; float slubX = gnoise(vec2(uv.x * 512.0, uv.y * 24.0), vec2(512.0, 24.0)), slubY = gnoise(vec2(uv.x * 24.0, uv.y * 512.0), vec2(24.0, 512.0));
      float wv = (slubX + slubY) * 0.5, fine = hash12(floor(px));
      vec2 q = uv + (vec2(fbm(uv, 3.0, 2), fbm(uv + 4.0, 3.0, 2)) - 0.5) * 0.045;
      // creases hang down the cloth (v) from wherever it is pulled: a few long sharp ones, many short soft ones, and some on the bias
      float l1 = 1.0 - abs(gnoise(vec2(q.x * 9.0, q.y * 2.0), vec2(9.0, 2.0)) * 2.0 - 1.0), l2 = 1.0 - abs(gnoise(vec2(q.x * 26.0, q.y * 5.0 + 0.4), vec2(26.0, 5.0)) * 2.0 - 1.0), l3 = 1.0 - abs(gnoise(vec2((q.x + q.y) * 11.0, (q.x - q.y) * 4.0), vec2(22.0, 8.0)) * 2.0 - 1.0);
      float cr = pow(l1, 9.0) + 0.45 * pow(l2, 7.0) * smoothstep(0.4, 0.6, fbm(uv + 3.0, 4.0, 2)) + 0.5 * pow(l3, 12.0), pk = pow(ridge(q + 0.3, 9.0, 3), 4.0), broad = fbm(uv + 6.0, 2.0, 4);
      vec2 fo = abs(fract(uv * vec2(2.0, 2.5) + 0.25) - 0.5); float crease = max(smoothstep(0.012, 0.0, fo.x), smoothstep(0.015, 0.0, fo.y)) * smoothstep(0.45, 0.7, fbm(uv + 8.0, 5.0, 2));
      vec3 c = vec3(0.76, 0.75, 0.71) * (0.90 + 0.18 * wv) * (0.96 + 0.08 * fine);
      c *= 0.92 + 0.16 * broad; c *= 0.99 + 0.025 * cr - 0.04 * pk; c = mix(c, vec3(0.88, 0.86, 0.80), crease * 0.12);
      float tide = fbm(uv + 2.7, 3.0, 5), edge = smoothstep(0.030, 0.0, abs(tide - 0.58)); c *= 1.0 - 0.05 * edge - 0.07 * smoothstep(0.52, 0.66, tide);
      c = mix(c, vec3(0.30, 0.27, 0.22), smoothstep(0.68, 0.86, fbm(uv + 9.1, 7.0, 4)) * 0.16);
      s.albedo = c; s.height = 0.3 + cr * 0.26 + pk * 0.06 + broad * 0.35 + crease * 0.08 + wv * 0.03; s.rough = 0.90; s.ao = 0.80 + 0.2 * clamp(cr + pk, 0.0, 1.0); s.metal = 0.0; s.alpha = 1.0; return s;
    }` },
});
