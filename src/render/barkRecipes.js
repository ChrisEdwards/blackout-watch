// Trunk bark recipes for texgen, authored in metres against reference photos of Pacific Northwest trees
// (old-growth Douglas-fir at Mt Hood, western red cedar, long-dead snags).
// Every trunk tile is 1 m around x 2 m tall and renders at a 1:2 aspect, so texels are square on the trunk.
// `phys: [tileWidth m, depth m]` makes texgen derive normals from the same metric height the parallax shader uses.
// Channels: albedo.a = height (1 = ridge top, 0 = furrow floor), ORM.a = where moss and algae take hold.

// Old-growth fibrous bark (Douglas-fir / sequoia-style), matched to the user's reference photo:
// - long fibrous ridges, 10-15 cm wide, running metres up the trunk and braiding: very tall anisotropic Voronoi
//   cells (true border distance in metres) under a strong sideways drift, some ridges forking in two;
// - furrows that open and close along their length, dark brown, never black;
// - torn, stringy ridge edges: edge noise stretched along the trunk, not nibbled isotropically;
// - stringy fibre relief and vertical streaking across every ridge face, the odd diagonal tear;
// - rust red-brown with ash-grey weathering running in vertical streaks, tiny yellow-green lichen specks.
const firSrc = ({ ax, ay, fwMin, fwMax, wall, split }) => /* glsl */`
  Surf surf(vec2 uv){
    Surf s;
    float wx = (fbmA(uv, vec2(3.0, 2.0), 4) - 0.5) * 0.16 + (gnoise(uv * vec2(6.0, 5.0), vec2(6.0, 5.0)) - 0.5) * 0.06
             + (gnoise(uv * vec2(14.0, 12.0), vec2(14.0, 12.0)) - 0.5) * 0.02;
    vec2 q = uv + vec2(wx, 0.0);
    vec2 cellM = vec2(1.0 / ${ax}, 2.0 / ${ay});
    vec4 v = voronoiB(q, vec2(${ax}, ${ay}), 1.0, cellM);
    float across = smoothstep(0.35, 0.8, vbNx);
    vec4 v2 = voronoiB(q + vec2(0.29, 0.13), vec2(${ax} * 2.0, ${ay} + 1.0), 1.0, vec2(0.5 / ${ax}, 2.0 / (${ay} + 1.0)));
    float splitOn = step(${split}, hash12(vec2(v.y * 91.7, 3.3)));
    float pid = splitOn > 0.5 ? fract(v.y + v2.y * 7.13) : v.y;
    float dm = splitOn > 0.5 ? min(v.x, v2.x + 0.003) : v.x;

    // torn fibrous edges, and furrows that open and close along their length
    float jag = (gnoise(q * vec2(40.0, 3.0), vec2(40.0, 3.0)) - 0.5) * 0.014 + (gnoise(q * vec2(90.0, 6.0), vec2(90.0, 6.0)) - 0.5) * 0.01
              + (gnoise(q * vec2(260.0, 22.0), vec2(260.0, 22.0)) - 0.5) * 0.005;
    float open = gnoise(q * vec2(5.0, 6.0) + vec2(pid * 7.0, 0.0), vec2(5.0, 6.0));
    float fw = mix(${fwMin}, ${fwMax}, smoothstep(0.25, 0.8, open)) * mix(0.35, 1.0, across);
    float de = dm - fw * across + jag + (1.0 - across) * 0.03;    // ridges meeting end to end merge: no notch
    float wl = smoothstep(0.0, ${wall}, de);

    // fibre relief: long stringy ridges across each face, plus finer strands
    float fibA = 1.0 - abs(gnoise(q * vec2(110.0, 4.0), vec2(110.0, 4.0)) * 2.0 - 1.0);
    float fibB = gnoise(q * vec2(320.0, 12.0), vec2(320.0, 12.0));
    float fine = fbm(q, 32.0, 4);
    // rare diagonal tears where strips have pulled away
    float tc = (q.y * 2.0 + q.x * 0.8 + (gnoise(q * vec2(20.0, 8.0), vec2(20.0, 8.0)) - 0.5) * 0.1) * 3.0;
    float tear = step(0.8, hash12(vec2(mod(floor(tc + 0.5), 6.0), pid * 13.0)))
               * (1.0 - smoothstep(0.0, 0.006, (0.5 - abs(fract(tc) - 0.5)) / 3.0)) * smoothstep(0.0, 0.01, de);
    vec2 tiltD = hash22(vec2(pid * 31.0, 1.0)) - 0.5;
    float face = 0.72 + (hash12(vec2(pid, 9.1)) - 0.5) * 0.1 + dot(v.zw, tiltD) * 0.08
               + smoothstep(0.0, 0.05, de) * 0.06 + fibA * 0.18 + (fibB - 0.5) * 0.08 + (fine - 0.5) * 0.08;
    face -= tear * 0.25;
    float h = mix(0.04 + 0.05 * fibB, face, wl);

    // ---- colour (sRGB) ----
    // the original cork-brown palette, with cinnamon strands and light grey weathering
    vec3 rust = mix(vec3(0.25, 0.18, 0.13), vec3(0.38, 0.31, 0.26), hash12(vec2(pid, 3.7)) * 0.5 + fibB * 0.3 + fine * 0.2);
    rust = mix(rust, vec3(0.34, 0.17, 0.09), smoothstep(0.45, 0.8, fbmA(q + 5.5, vec2(7.0, 2.0), 3)) * 0.45);
    float ash = smoothstep(0.5, 0.75, fbmA(q + 4.1, vec2(5.0, 1.0), 4) + (face - 0.72) * 1.2 + hash12(vec2(pid, 6.0)) * 0.2 - 0.05);
    vec3 faceC = mix(rust, vec3(0.40, 0.36, 0.33) * (0.9 + 0.2 * fine), ash * 0.3);
    faceC *= (0.86 + 0.28 * fibB) * (0.9 + 0.2 * fibA);
    faceC = mix(faceC, faceC * 0.7, smoothstep(0.55, 0.8, fbmA(q + 1.3, vec2(6.0, 2.0), 4)) * 0.6);   // darker streaks
    // furrows are derived from the plate colour and never drop below ~75% of it: no dark outlines, by construction
    vec3 wallC = faceC * vec3(0.88, 0.84, 0.82) * (0.95 + 0.1 * fibB);
    vec3 c = mix(faceC * vec3(0.78, 0.74, 0.72), wallC, smoothstep(0.0, 0.35, wl));
    c = mix(c, faceC, smoothstep(0.35, 0.85, wl));
    c *= 1.0 - tear * 0.1;
    // tiny yellow-green lichen specks
    vec3 lw = worley(q + 0.77, 60.0, 1.0);
    float lich = (1.0 - smoothstep(0.12, 0.25, lw.x)) * step(0.93, lw.z) * smoothstep(0.6, 1.0, wl);
    c = mix(c, vec3(0.50, 0.58, 0.22), lich * 0.8);

    s.albedo = c; s.height = clamp(h, 0.0, 1.0);
    s.ao = mix(0.8, 1.0, smoothstep(0.02, 0.6, h));
    s.rough = 0.95; s.metal = 0.0;
    s.alpha = clamp((1.0 - wl) * 0.8 + tear * 0.4 + (1.0 - ash) * 0.1, 0.0, 1.0);
    return s;
  }`;

export const BARK_RECIPES = {
  // mature fir: ridges ~12 cm across, furrows 0.6-3 cm
  barkFir: { aspect: 2, phys: [1.0, 0.03], seed: 1, src: firSrc({ ax: '8.0', ay: '2.0', fwMin: '0.002', fwMax: '0.008', wall: '0.03', split: '0.55' }) },
  // old-growth: broader ridges, wider, deeper furrows
  barkFirOld: { aspect: 2, phys: [1.0, 0.035], seed: 7, src: firSrc({ ax: '6.0', ay: '2.0', fwMin: '0.0025', fwMax: '0.01', wall: '0.036', split: '0.4' }) },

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
