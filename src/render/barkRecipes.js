// Trunk bark recipes for texgen, authored in metres against reference photos of Pacific Northwest trees
// (old-growth Douglas-fir at Mt Hood, western red cedar, long-dead snags).
// Every trunk tile is 1 m around x 2 m tall and renders at a 1:2 aspect, so texels are square on the trunk.
// `phys: [tileWidth m, depth m]` makes texgen derive normals from the same metric height the parallax shader uses.
// Channels: albedo.a = height (1 = ridge top, 0 = furrow floor), ORM.a = where moss and algae take hold.

// Mature Douglas-fir. What the photos show, and how each is built:
// - long corky plates that braid, split and rejoin, tapering to points: anisotropic Voronoi (cells ~11 x 50 cm)
//   under a sideways domain warp that drifts with height, with true border distance so furrows keep a constant
//   width in metres (F2-F1 balloons into black blobs at plate tips);
// - narrow, deep furrows whose walls show red-brown, layered cork: steep wall profile, terraced into bands;
// - ragged, chipped plate edges: two octaves of noise on the border distance;
// - plates broken into blocks by occasional cross-cracks, each block's lower end standing proud;
// - each plate a separate facet: its own height and tilt;
// - plate faces covered in thin flaky scales, grey-weathered over pinkish brown, with cinnamon patches where the
//   outer layer has flaked off, sooty mottling, pale crust lichen on the faces and green algae deep in furrows.
const firSrc = ({ ax, ay, fwMin, fwMax, wall, split }) => /* glsl */`
  Surf surf(vec2 uv){
    Surf s;
    float wx = (fbmA(uv, vec2(3.0, 4.0), 4) - 0.5) * 0.11 + (gnoise(uv * vec2(6.0, 14.0), vec2(6.0, 14.0)) - 0.5) * 0.03;
    float wy = (fbmA(uv + 0.37, vec2(4.0, 6.0), 3) - 0.5) * 0.025;
    vec2 q = uv + vec2(wx, wy);
    vec2 cellM = vec2(1.0 / ${ax}, 2.0 / ${ay});
    vec4 v = voronoiB(q, vec2(${ax}, ${ay}), 1.0, cellM);
    float across = smoothstep(0.35, 0.8, vbNx);   // 0 where a border runs across the trunk
    vec4 v2 = voronoiB(q + vec2(0.29, 0.13), vec2(${ax} * 2.0, ${ay}), 1.0, vec2(0.5 / ${ax}, 2.0 / ${ay}));
    float splitOn = step(${split}, hash12(vec2(v.y * 91.7, 3.3)));          // some broad plates fork in two
    float pid = splitOn > 0.5 ? fract(v.y + v2.y * 7.13) : v.y;
    float dm = splitOn > 0.5 ? min(v.x, v2.x + 0.004) : v.x;

    float jag = (gnoise(q * vec2(70.0, 40.0), vec2(70.0, 40.0)) - 0.5) * 0.007
              + (gnoise(q * vec2(190.0, 110.0), vec2(190.0, 110.0)) - 0.5) * 0.002;
    float fw = mix(${fwMin}, ${fwMax}, hash12(vec2(pid, 7.7))) * mix(0.3, 1.0, across);
    float de = dm - fw + jag;                                                // metres from the plate edge
    float wl = smoothstep(0.0, ${wall}, de);
    float wlT = (floor(wl * 5.0) + smoothstep(0.55, 1.0, fract(wl * 5.0))) / 5.0;   // layered cork steps
    wl = mix(wl, wlT, 0.3);

    // cross-cracks: wobbly, slightly slanted lines across a plate, 2-3 per metre, only some of them open
    float kc = 2.0 + floor(hash12(vec2(pid, 1.3)) * 3.0) * 0.5;
    float cyc = (q.y * 2.0 + v.z * cellM.x * (hash12(vec2(pid, 4.1)) - 0.5) * 1.4
              + (gnoise(q * vec2(30.0, 20.0), vec2(30.0, 20.0)) - 0.5) * 0.05) * kc + hash12(vec2(pid, 2.9)) * 3.0;
    float cIdx = mod(floor(cyc + 0.5), kc * 2.0);
    float cdist = (0.5 - abs(fract(cyc) - 0.5)) / kc;
    float cOn = step(0.3, hash12(vec2(cIdx, pid * 13.0)));
    float cw = 0.004 + 0.007 * hash12(vec2(cIdx, pid));
    float crack = cOn * (1.0 - smoothstep(0.0, cw * 1.6, cdist + jag * 0.25)) * smoothstep(0.0, 0.01, de);
    float stepUp = fract(cyc + 0.5);

    // thin flaky scales (2 x 3 cm), each lifting at its lower edge like a shingle
    vec4 sc = voronoiB(q, vec2(46.0, 64.0), 1.0, vec2(1.0 / 46.0, 2.0 / 64.0));
    float scGap = smoothstep(0.0002, 0.0009, sc.x + (gnoise(q * vec2(300.0, 300.0), vec2(300.0)) - 0.5) * 0.0012);
    float scH = hash12(vec2(sc.y, 5.5)) * 0.6 + (0.5 - sc.w) * 0.4;
    // patches where the grey outer layer has flaked off, exposing cinnamon cork a little lower
    vec4 fl = voronoiB(q + 0.51, vec2(18.0, 20.0), 1.0, vec2(1.0 / 18.0, 2.0 / 20.0));
    float off = step(0.74, hash12(vec2(fl.y, 8.8))) * smoothstep(0.001, 0.005, fl.x);

    float fine = fbm(q, 32.0, 4);
    float fib = gnoise(q * vec2(260.0, 24.0), vec2(260.0, 24.0));
    // corky lumps: blobby cells a few cm across, each raised by a random amount
    vec3 ck = worley(q + 0.13, 36.0, 1.0);
    float cork = smoothstep(0.9, 0.1, ck.x) * (0.4 + 0.6 * ck.z);
    vec2 tiltD = hash22(vec2(pid * 31.0, 1.0)) - 0.5;
    float face = 0.74 + (hash12(vec2(pid, 9.1)) - 0.5) * 0.16 + dot(v.zw, tiltD) * 0.22
               + smoothstep(0.0, 0.05, de) * 0.06
               + (fine - 0.5) * 0.14 + (ridge(q, 14.0, 5) - 0.5) * 0.22 + (cork - 0.5) * 0.16 + scH * 0.03 * scGap - (1.0 - scGap) * 0.015
               + stepUp * 0.05 * cOn - off * 0.06;
    face -= crack * 0.25;
    float bottom = 0.03 + 0.04 * fib + 0.02 * smoothstep(-0.01, 0.0, de);
    float h = mix(bottom, face, wl) + fib * 0.03 * wl * (1.0 - wl) * 4.0;

    // ---- colour (sRGB) ----
    float mott = fbmA(q + 1.3, vec2(6.0, 8.0), 4);
    float grey = smoothstep(0.42, 0.72, fbmA(q + 4.1, vec2(4.0, 5.0), 4) + (face - 0.74) * 1.5 + hash12(vec2(pid, 6.0)) * 0.25 - 0.1);
    vec3 faceC = mix(vec3(0.38, 0.27, 0.21), vec3(0.47, 0.35, 0.28), hash12(vec2(pid, 3.7)) * 0.6 + fine * 0.4);
    faceC = mix(faceC, vec3(0.47, 0.44, 0.41) * (0.9 + 0.2 * fine), grey * 0.65);
    faceC = mix(faceC, vec3(0.28, 0.21, 0.17), smoothstep(0.5, 0.75, mott) * 0.5);
    faceC *= 0.88 + 0.24 * fbm(q + 2.7, 24.0, 4);
    faceC *= (0.9 + 0.2 * cork) * (0.84 + 0.32 * gnoise(q * vec2(140.0, 90.0), vec2(140.0, 90.0))) * (0.9 + 0.2 * fib);
    faceC = mix(faceC, vec3(0.47, 0.30, 0.21), off * 0.45 * (0.5 + 0.5 * fine));
    float band = step(0.5, fract(wl * 2.5 + hash12(vec2(pid, 0.7))));
    vec3 wallC = mix(vec3(0.41, 0.30, 0.24), vec3(0.375, 0.28, 0.23), band) * (0.94 + 0.12 * fib);
    vec3 c = mix(wallC * 0.88, wallC, smoothstep(0.0, 0.3, wl));
    c = mix(c, faceC, smoothstep(0.28, 0.8, wl));
    c *= 1.0 - crack * 0.12;
    vec3 lw = worley(q + 0.77, 24.0, 1.0);
    float lich = smoothstep(0.62, 0.78, fbmA(q + 9.3, vec2(5.0, 6.0), 4)) * (1.0 - smoothstep(0.22, 0.4, lw.x))
               * step(0.45, lw.z) * smoothstep(0.85, 1.0, wl);
    c = mix(c, vec3(0.52, 0.53, 0.45), lich * 0.5);
    h += lich * 0.02;
    float algae = smoothstep(0.55, 0.75, fbmA(q + 2.2, vec2(3.0, 4.0), 3)) * (1.0 - smoothstep(0.3, 0.9, wl));
    c = mix(c, vec3(0.20, 0.21, 0.13), algae * 0.4);

    s.albedo = c; s.height = clamp(h, 0.0, 1.0);
    s.ao = mix(0.65, 1.0, smoothstep(0.02, 0.6, h)) * (1.0 - crack * 0.15);
    s.rough = 0.94 + 0.05 * (1.0 - wl) - off * 0.03; s.metal = 0.0;
    s.alpha = clamp((1.0 - wl) * 0.8 + crack * 0.6 + algae * 0.3 + (1.0 - grey) * 0.15, 0.0, 1.0);
    return s;
  }`;

export const BARK_RECIPES = {
  // younger mature fir: plates ~11 cm across, furrows 1-3 cm
  barkFir: { aspect: 2, phys: [1.0, 0.035], seed: 1, src: firSrc({ ax: '8.0', ay: '4.0', fwMin: '0.0019', fwMax: '0.0055', wall: '0.031', split: '0.6' }) },
  // old-growth fir: broader, longer plates, wider and deeper furrows
  barkFirOld: { aspect: 2, phys: [1.0, 0.045], seed: 7, src: firSrc({ ax: '6.0', ay: '3.0', fwMin: '0.0026', fwMax: '0.007', wall: '0.038', split: '0.45' }) },

  // Western red cedar: long fibrous strips ~4 cm wide that interweave in a shallow net (strips sit at different
  // depths), split lengthwise, and peel at their edges. Grey weathering over red-brown, red where freshly peeled.
  barkCedar: { aspect: 2, phys: [1.0, 0.025], seed: 3, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      float wx = (fbmA(uv, vec2(2.0, 3.0), 4) - 0.5) * 0.14 + (gnoise(uv * vec2(5.0, 9.0), vec2(5.0, 9.0)) - 0.5) * 0.025;
      vec2 q = uv + vec2(wx, 0.0);
      vec4 v = voronoiB(q, vec2(28.0, 3.0), 1.0, vec2(1.0 / 28.0, 2.0 / 3.0));
      vec4 v2 = voronoiB(q + vec2(0.17, 0.4), vec2(56.0, 4.0), 1.0, vec2(1.0 / 56.0, 2.0 / 4.0));
      float id = v.y;
      float jag = (gnoise(q * vec2(90.0, 30.0), vec2(90.0, 30.0)) - 0.5) * 0.003;
      float fw = mix(0.0012, 0.0045, hash12(vec2(id, 7.0)));
      float de = v.x - fw + jag;
      float strip = smoothstep(-0.002, 0.01, de);
      float sp = 1.0 - smoothstep(0.0004, 0.0014, v2.x);                    // lengthwise splits within a strip
      float fib = gnoise(q * vec2(420.0, 10.0), vec2(420.0, 10.0));
      float fib2 = gnoise(q * vec2(150.0, 6.0), vec2(150.0, 6.0));
      float layer = hash12(vec2(id, 3.0));
      float crown = smoothstep(0.0, 0.015, de);
      float lift = step(0.72, hash12(vec2(id, 5.0))) * (1.0 - smoothstep(0.002, 0.012, de)) * strip;
      float h = strip * (0.5 + layer * 0.25 + crown * 0.1 + fib * 0.08 + fib2 * 0.06) - sp * 0.12 + lift * 0.15;
      float weather = smoothstep(0.2, 0.65, fbmA(q + 3.0, vec2(3.0, 2.0), 4) * 0.7 + layer * 0.3 + (h - 0.6) * 0.4);
      vec3 red = mix(vec3(0.38, 0.24, 0.17), vec3(0.47, 0.31, 0.22), fib2 * 0.5 + hash12(vec2(id, 2.0)) * 0.5);
      vec3 grey = mix(vec3(0.42, 0.38, 0.34), vec3(0.52, 0.48, 0.44), fib * 0.5 + fib2 * 0.5);
      vec3 c = mix(red, grey, weather * 0.9);
      c = mix(c, red * 1.1, lift * 0.4);
      c *= 0.92 + 0.14 * fib;
      c = mix(c * 0.8, c, smoothstep(0.0, 0.5, strip));
      c *= 1.0 - sp * 0.12;
      s.albedo = c; s.height = clamp(h, 0.0, 1.0);
      s.ao = mix(0.65, 1.0, smoothstep(0.0, 0.5, h));
      s.rough = 0.95; s.metal = 0.0;
      s.alpha = clamp((1.0 - strip) * 0.7 + (1.0 - weather) * 0.2 + sp * 0.3, 0.0, 1.0);
      return s;
    }` },

  // Long-dead snag: bark mostly sloughed off, silver-grey weathered wood with long drying checks, bark beetle
  // galleries engraved where the bark fell away (egg gallery up the middle, larval tunnels branching sideways),
  // rot staining, and a few islands of thick bark left clinging on.
  barkSnag: { aspect: 2, phys: [1.0, 0.04], seed: 5, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec2 q = uv + vec2((fbmA(uv, vec2(2.0, 3.0), 4) - 0.5) * 0.05, 0.0);
      float grain = gnoise(q * vec2(220.0, 6.0), vec2(220.0, 6.0));
      float grain2 = gnoise(q * vec2(70.0, 3.0), vec2(70.0, 3.0));
      vec4 ck = voronoiB(q, vec2(9.0, 2.0), 1.0, vec2(1.0 / 9.0, 1.0));
      float check = (1.0 - smoothstep(0.0008, 0.004, ck.x)) * step(0.4, hash12(vec2(ck.y, 1.0)));
      float island = smoothstep(0.56, 0.66, fbmA(uv + 9.1, vec2(2.0, 1.0), 5));
      vec4 vb = voronoiB(q, vec2(10.0, 5.0), 1.0, vec2(0.1, 0.4));
      float plate = smoothstep(0.003, 0.012, vb.x);
      // beetle galleries
      vec4 gc = voronoiB(q + 0.3, vec2(7.0, 5.0), 0.8, vec2(1.0 / 7.0, 0.4));
      float gOn = step(0.45, hash12(vec2(gc.y, 6.0)));
      float gx = abs(gc.z) / 7.0, gy = abs(gc.w) * 0.4;
      float egg = (1.0 - smoothstep(0.001, 0.0022, gx)) * (1.0 - smoothstep(0.10, 0.12, gy));
      float t = gc.w * 0.4 / 0.007 + (gnoise(q * vec2(80.0, 80.0), vec2(80.0)) - 0.5) * 0.8;
      float dl = (0.5 - abs(fract(t) - 0.5)) * 0.007;
      float larv = (1.0 - smoothstep(0.0004, 0.0009, dl)) * (1.0 - smoothstep(0.02, 0.05 + 0.02 * hash12(vec2(floor(t), gc.y)), gx)) * step(gy, 0.1);
      float gal = gOn * max(egg, larv * 0.7) * (1.0 - island);
      float fine = fbm(q, 20.0, 4);
      float hw = 0.45 + grain * 0.12 + grain2 * 0.1 - check * 0.4 - gal * 0.18;
      float hb = 0.7 + plate * 0.3;
      float h = mix(hw, hb, island);
      vec3 wood = mix(vec3(0.38, 0.36, 0.33), vec3(0.54, 0.52, 0.48), grain * 0.6 + fine * 0.4);
      wood = mix(wood, vec3(0.34, 0.27, 0.20), smoothstep(0.55, 0.8, fbmA(uv + 4.0, vec2(3.0, 4.0), 4)) * 0.6);
      wood = mix(wood, vec3(0.30, 0.22, 0.15), gal * 0.7);
      wood *= 1.0 - check * 0.25;
      vec3 bk = mix(vec3(0.28, 0.21, 0.17), mix(vec3(0.33, 0.25, 0.2), vec3(0.4, 0.33, 0.28), fine), plate);
      vec3 c = mix(wood, bk, island);
      s.albedo = c; s.height = clamp(h, 0.0, 1.0);
      s.rough = mix(0.8, 0.93, island); s.ao = 0.35 + 0.65 * h; s.metal = 0.0;
      s.alpha = clamp(check * 0.6 + island * 0.4 + (1.0 - h) * 0.3, 0.0, 1.0);
      return s;
    }` },

  // Micro detail (25 cm tile): flaky scales, pits and fibres for the last metre or two, blended over the bark's
  // normals with reoriented normal mapping and faded out with distance. Albedo is a grey multiplier around 0.5.
  barkMicro: { phys: [0.25, 0.004], seed: 9, src: /* glsl */`
    Surf surf(vec2 uv){
      Surf s;
      vec4 sc = voronoiB(uv, vec2(10.0, 8.0), 1.0, vec2(0.025, 0.03125));
      float gap = smoothstep(0.0002, 0.0012, sc.x);
      float scH = hash12(vec2(sc.y, 5.0)) * 0.5 + (0.5 - sc.w) * 0.35;
      float pit = 1.0 - smoothstep(0.0, 0.22, worley(uv, 40.0, 1.0).x);
      float fine = fbm(uv, 16.0, 5);
      float fibr = gnoise(uv * vec2(120.0, 12.0), vec2(120.0, 12.0));
      float h = 0.5 + (scH - 0.5) * 0.5 * gap - (1.0 - gap) * 0.3 + (fine - 0.5) * 0.4 + fibr * 0.1 - pit * 0.2;
      s.albedo = vec3(0.5 * (0.85 + 0.3 * fine) * mix(0.75, 1.0, gap) * (1.0 - pit * 0.25));
      s.height = clamp(h, 0.0, 1.0); s.rough = 0.9; s.ao = 1.0; s.metal = 0.0; s.alpha = 1.0;
      return s;
    }` },
};
