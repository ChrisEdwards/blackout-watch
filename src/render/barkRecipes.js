// Trunk bark recipes for texgen, authored in metres against reference photos of Pacific Northwest trees
// (old-growth Douglas-fir at Mt Hood, western red cedar, long-dead snags).
// Every trunk tile is 1 m around x 2 m tall and renders at a 1:2 aspect, so texels are square on the trunk.
// `phys: [tileWidth m, depth m]` makes texgen derive normals from the same metric height the parallax shader uses.
// Channels: albedo.a = height (1 = ridge top, 0 = furrow floor), ORM.a = where moss and algae take hold.

// Douglas-fir / pine plate bark, after Joe Taylor's tree bark breakdown (gamesartist.co.uk/tree-bark) and Pablo
// Blanes' bark materials (80.lv):
// - pieces: warped directional columns cut into segments of random length -> long rectangles running up the trunk;
// - per piece (the "flood fill" step): a random height, and a tilt so it stands out more at its bottom edge;
// - bevelled edges, with a "distance merge": seams are filled to a raised floor, so there are no black seam lines;
// - slope blur (max mode) along a wandering, mostly vertical direction chews the piece edges into bites;
// - colour from a gradient map over height in the original cork-brown palette, per-piece variation, lighter edges
//   (curvature highlight), gentle dirt in the seams that never drops below ~75% of the plate colour.
const firSrc = ({ cols, segMin, bevel }) => /* glsl */`
  vec2 barkWarp(vec2 uv){
    float wl = fbmA(uv, vec2(2.0, 1.0), 4) - 0.5;
    float ws = gnoise(uv * vec2(8.0, 6.0), vec2(8.0, 6.0)) - 0.5;
    return uv + vec2(wl * 0.14 + ws * 0.03, 0.0);
  }
  // one plate: x = seam-filled, bevelled height; y = piece id; z = 1 near the piece edge
  vec3 piece(vec2 q){
    float N = ${cols};
    float x = q.x * N + (gnoise(q * vec2(N, 2.0), vec2(N, 2.0)) - 0.5) * 0.7;
    float col = floor(x), u = fract(x), cm = mod(col, N);
    float M = ${segMin} + floor(hash12(vec2(cm, 4.4)) * 4.0);                  // segments per 2 m tile, per column
    float y = q.y * M + hash12(vec2(cm, 1.7)) * 3.0 + (gnoise(q * vec2(N * 2.0, 6.0), vec2(N * 2.0, 6.0)) - 0.5) * 0.6
            + (u - 0.5) * (hash12(vec2(cm, 8.2)) - 0.5) * 1.2;                // slanted plate ends
    float seg = floor(y), v = fract(y), sm = mod(seg, M);
    float rnd = hash12(vec2(cm, sm));
    float d = min(min(u, 1.0 - u) / N, min(v, 1.0 - v) * 2.0 / M);             // metres to the piece edge
    float bev = smoothstep(0.0, ${bevel}, d);
    float h = 0.62 + (rnd - 0.5) * 0.12 + (0.5 - v) * 0.08 * (hash12(vec2(sm, cm * 3.1)) * 2.0 - 0.6);
    return vec3(mix(0.25, h, bev), rnd, 1.0 - bev);                            // seam floor 0.38: distance merge
  }
  Surf surf(vec2 uv){
    Surf s;
    vec2 q = barkWarp(uv);
    // slope blur (max mode) along a wandering, mostly vertical direction: chewed, bitten edges
    float ang = (gnoise(q * vec2(24.0, 8.0), vec2(24.0, 8.0)) - 0.5) * 1.2;
    vec2 dir = vec2(sin(ang) * 0.006, cos(ang) * 0.01);
    vec3 P = piece(q);
    float hb = P.x;
    for (int k = 1; k <= 4; k++) hb = max(hb, piece(q + dir * float(k)).x - float(k) * 0.03);
    float g1 = gnoise(q * vec2(120.0, 10.0), vec2(120.0, 10.0));               // directional grunge / fibres
    float g2 = gnoise(q * vec2(300.0, 40.0), vec2(300.0, 40.0));
    float flake = smoothstep(0.55, 0.75, fbm(q + 3.3, 16.0, 4));               // thin flakes lifting off the faces
    float fine = fbm(q, 32.0, 4);
    // rough, corky plate surface: lumps, ridged noise, flakes, fibres (strongest on the plate faces)
    vec3 ck = worley(q + 0.13, 30.0, 1.0);
    float cork = smoothstep(0.9, 0.15, ck.x) * (0.4 + 0.6 * ck.z);
    float face = smoothstep(0.4, 0.6, hb);
    float h = clamp(hb + ((ridge(q, 16.0, 5) - 0.5) * 0.2 + (cork - 0.5) * 0.14 + flake * 0.08) * face
                 + (g1 - 0.5) * 0.14 + (g2 - 0.5) * 0.08 + (fine - 0.5) * 0.1, 0.0, 1.0);

    // gradient map over height (original cork-brown palette), per-piece variation, curvature-style edge highlight
    vec3 lo = vec3(0.27, 0.19, 0.14), mid = vec3(0.33, 0.24, 0.18), hi = vec3(0.38, 0.31, 0.26);
    vec3 c = h < 0.6 ? mix(lo, mid, smoothstep(0.25, 0.6, h)) : mix(mid, hi, smoothstep(0.6, 0.85, h));
    c *= 0.95 + 0.1 * P.y;
    c = mix(c, vec3(0.34, 0.19, 0.11), step(0.72, P.y) * 0.35);               // some plates cinnamon
    c = mix(c, c * 1.04, P.z * smoothstep(0.5, 0.7, hb));                      // slightly lighter worn edges
    c = mix(c, vec3(0.40, 0.37, 0.34), smoothstep(0.75, 0.9, h) * smoothstep(0.45, 0.7, fbmA(q + 4.1, vec2(5.0, 2.0), 4)) * 0.35);
    c *= (0.92 + 0.16 * g1) * (0.92 + 0.16 * fine);
    vec3 lw = worley(q + 0.77, 60.0, 1.0);
    c = mix(c, vec3(0.45, 0.52, 0.22), (1.0 - smoothstep(0.12, 0.25, lw.x)) * step(0.95, lw.z) * smoothstep(0.55, 0.8, h) * 0.7);

    s.albedo = c; s.height = h;
    s.ao = mix(0.8, 1.0, smoothstep(0.35, 0.65, h));
    s.rough = 0.95; s.metal = 0.0;
    s.alpha = clamp(smoothstep(0.6, 0.4, h) * 0.8 + flake * 0.1, 0.0, 1.0);
    return s;
  }`;

// Deadwood (snags, fallen logs, stumps): fibrous weathered wood, built the standard Substance Designer way (see the cypress breakdown by Peter Sekula on
// 80.lv and Nikola Damjanov's Substance Academy bark series):
// - height from directional "linear grain" noise (stretched along the trunk) at several scales, warped sideways by
//   a large and a small Perlin noise so strands wander, braid and merge; no cells, so no drawn border lines;
// - a slope blur (max-mode smear along a noise-driven, mostly vertical direction) that shreds ridge edges into fibres;
// - colour from one gradient map over height (red-brown lows, cinnamon mids, tan-grey tops) plus a "tops" mask for
//   weathering, so furrows and ridges always blend continuously.
const deadSrc = ({ ax }) => /* glsl */`
  vec2 deadWarp(vec2 uv){
    float wl = fbmA(uv, vec2(2.0, 1.0), 4) - 0.5;
    float ws = gnoise(uv * vec2(10.0, 6.0), vec2(10.0, 6.0)) - 0.5;
    return uv + vec2(wl * 0.18 + ws * 0.04, 0.0);
  }
  // broad ridges: plateau-shaped bands of linear grain, braided by a second, finer band
  float deadBase(vec2 q){
    float g1 = gnoise(q * vec2(${ax}, 1.0), vec2(${ax}, 1.0));
    float g2 = gnoise(q * vec2(${ax} * 3.0, 3.0), vec2(${ax} * 3.0, 3.0));
    float g3 = gnoise(q * vec2(${ax} * 7.0, 5.0), vec2(${ax} * 7.0, 5.0));
    return smoothstep(0.36, 0.56, g1 * 0.55 + g2 * 0.3 + g3 * 0.15);
  }
  Surf surf(vec2 uv){
    Surf s;
    vec2 q = deadWarp(uv);
    // slope blur (max mode): smear the ridges along a wandering, mostly vertical direction -> torn fibrous edges
    float ang = (gnoise(q * vec2(30.0, 10.0), vec2(30.0, 10.0)) - 0.5) * 0.9;
    vec2 dir = vec2(sin(ang) * 0.012, cos(ang) * 0.022);
    float hb = deadBase(q);
    for (int k = 1; k <= 5; k++) hb = max(hb, deadBase(q + dir * float(k)) * (1.0 - float(k) * 0.07));
    float f1 = gnoise(q * vec2(90.0, 8.0), vec2(90.0, 8.0));
    float f2 = gnoise(q * vec2(260.0, 16.0), vec2(260.0, 16.0));
    float fine = fbm(q, 32.0, 4);
    float fm = 1.0 - abs(gnoise(q * vec2(40.0, 4.0), vec2(40.0, 4.0)) * 2.0 - 1.0);   // stringy strands
    float h = 0.06 + hb * 0.55 + fm * 0.2 * (0.3 + hb) + (f1 - 0.5) * 0.28 * (0.4 + hb) + (f2 - 0.5) * 0.12 + (fine - 0.5) * 0.08;
    h = clamp(h, 0.0, 1.0);

    // gradient map over height: red-brown lows, cinnamon mids, tan-grey tops (none of it near black)
    vec3 c0 = vec3(0.26, 0.16, 0.11), c1 = vec3(0.33, 0.20, 0.13), c2 = vec3(0.37, 0.27, 0.20), c3 = vec3(0.41, 0.35, 0.30);
    vec3 c = h < 0.4 ? mix(c0, c1, h / 0.4) : h < 0.75 ? mix(c1, c2, (h - 0.4) / 0.35) : mix(c2, c3, (h - 0.75) / 0.25);
    // cinnamon strands, grey weathering on the tops (height selector), broad tonal variation
    float strand = smoothstep(0.45, 0.8, fbmA(q + 5.5, vec2(${ax} * 1.0, 2.0), 3));
    c = mix(c, vec3(0.36, 0.19, 0.11), strand * 0.35 * smoothstep(0.3, 0.7, h));
    float tops = smoothstep(0.7, 0.9, h) * smoothstep(0.45, 0.7, fbmA(q + 4.1, vec2(5.0, 1.0), 4));
    c = mix(c, vec3(0.42, 0.39, 0.36), tops * 0.4);
    c *= (0.9 + 0.2 * f2) * (0.9 + 0.2 * fbmA(q + 1.3, vec2(3.0, 2.0), 3));
    // tiny yellow-green lichen specks
    vec3 lw = worley(q + 0.77, 60.0, 1.0);
    c = mix(c, vec3(0.45, 0.52, 0.22), (1.0 - smoothstep(0.12, 0.25, lw.x)) * step(0.94, lw.z) * smoothstep(0.5, 0.8, h) * 0.8);

    s.albedo = c; s.height = h;
    s.ao = mix(0.8, 1.0, smoothstep(0.05, 0.6, h));
    s.rough = 0.95; s.metal = 0.0;
    s.alpha = clamp((1.0 - hb) * 0.8 + (1.0 - tops) * 0.1, 0.0, 1.0);
    return s;
  }`;

export const BARK_RECIPES = {
  // deadwood: fibrous grain for snags, fallen logs and stumps
  barkDead: { aspect: 2, phys: [1.0, 0.03], seed: 11, src: deadSrc({ ax: '8.0' }) },
  // mature fir: plates ~12 cm wide, 30-50 cm long
  barkFir: { aspect: 2, phys: [1.0, 0.045], seed: 1, src: firSrc({ cols: '8.0', segMin: '2.0', bevel: '0.012' }) },
  // old-growth: broader, longer plates
  barkFirOld: { aspect: 2, phys: [1.0, 0.055], seed: 7, src: firSrc({ cols: '6.0', segMin: '2.0', bevel: '0.016' }) },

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
