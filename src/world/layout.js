// Timberline valley macro layout. x = east, z = south (north is -z). Units: meters.
// Kept as plain data so future multiplayer modes (Control / Sabotage) can reuse the same map.

export const WORLD = {
  half: 200,          // playable half-extent (400m x 400m)
  gridHalf: 220,      // high-resolution terrain / physics grid half-extent
  boundary: 196,      // soft out-of-bounds warning
};

export const SITES = {
  insertion: { x: 42, z: 168, y: 0, name: 'Insertion Overlook' },
  outpost: { x: -6, z: -40, r: 26, name: 'Forward Outpost' },
  terminal: { x: -8, z: -46, name: 'Comms Relay Terminal' },
  mill: { x: -116, z: 6, r: 28, name: 'Western Lumber Mill' },
  tanker: { x: -104, z: 2, yaw: 0.35, name: 'Fuel Tanker' },
  tower: { x: 14, z: -168, name: 'Comms Tower' },
  helipad: { x: -78, z: 112, r: 13, name: 'Southern Helipad' },
};

// Creek centerline: flows north -> south through the valley floor.
export const CREEK = [
  [62, -236], [48, -180], [38, -128], [34, -84], [30, -58], [26, -20], [20, 14], [8, 52], [-2, 86], [-6, 120], [-14, 156], [-26, 196], [-36, 240],
];

// Old logging road: enters south-east, passes under the overlook, runs west to the mill, then north-east to the outpost.
export const ROAD = [
  [150, 214], [96, 196], [44, 186], [-6, 178], [-48, 162], [-92, 140], [-112, 104], [-120, 62], [-118, 22], [-114, -6], [-100, -30], [-72, -48], [-50, -46], [-34, -41],
];

// Ridge trail along the eastern slopes up to the outpost east gate.
export const RIDGE_TRAIL = [
  [44, 164], [74, 142], [104, 110], [124, 70], [128, 30], [116, -6], [92, -32], [60, -46], [24, -40],
];

// Creek-bed lane follows gravel banks of the creek.
export const CREEK_TRAIL = [
  [40, 166], [18, 156], [-4, 140], [-4, 112], [0, 84], [8, 56], [18, 22], [24, -4], [22, -26],
];

// Trail from outpost up to the helipad (extraction push) and from tower.
export const HELI_TRAIL = [
  [-12, -30], [-30, 0], [-46, 34], [-58, 66], [-70, 96], [-78, 112],
];

export const TOWER_TRAIL = [[8, -62], [12, -100], [14, -140], [14, -160]];

export const LANES = {
  ridge: { name: 'Ridge Trail', path: RIDGE_TRAIL },
  creek: { name: 'Creek Bed', path: CREEK_TRAIL },
  road: { name: 'Old Logging Road', path: ROAD },
};

// Hold-phase enemy approach vectors (tree lines NW and NE of the outpost) + convoy road.
export const ASSAULT_VECTORS = {
  northwest: [{ x: -70, z: -112 }, { x: -86, z: -96 }, { x: -58, z: -124 }],
  northeast: [{ x: 74, z: -110 }, { x: 88, z: -88 }, { x: 60, z: -126 }],
  convoyPath: [[-118, 22], [-114, -6], [-100, -30], [-72, -48], [-40, -50], [-26, -44]],
};

// Multiplayer-ready metadata (not used by Mission 01, but balanced around the same three lanes).
export const MP = {
  teamSpawns: { a: { x: 42, z: 170 }, b: { x: 14, z: -150 } },
  controlPoints: [
    { id: 'A', name: 'Lumber Mill', x: -112, z: 10, r: 14 },
    { id: 'B', name: 'Outpost', x: 0, z: -40, r: 14 },
    { id: 'C', name: 'Ridge Bend', x: 124, z: 40, r: 12 },
  ],
  sabotageTargets: [
    { id: 'relay', x: -3, z: -44 },
    { id: 'tanker', x: -104, z: 2 },
  ],
};

// ---------- polyline helpers ----------
export function polyDistance(poly, x, z) {
  let best = 1e9, bt = 0, acc = 0, total = 0, bx = 0, bz = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const ax = poly[i][0], az = poly[i][1], cx = poly[i + 1][0], cz = poly[i + 1][1];
    const dx = cx - ax, dz = cz - az;
    const len2 = dx * dx + dz * dz;
    let t = ((x - ax) * dx + (z - az) * dz) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + dx * t, pz = az + dz * t;
    const d = (x - px) * (x - px) + (z - pz) * (z - pz);
    const len = Math.sqrt(len2);
    if (d < best) { best = d; bt = acc + t * len; bx = px; bz = pz; }
    acc += len;
  }
  total = acc;
  return { d: Math.sqrt(best), s: bt, total, x: bx, z: bz };
}

export function polyDist(poly, x, z) {
  let best = 1e9;
  for (let i = 0; i < poly.length - 1; i++) {
    const ax = poly[i][0], az = poly[i][1];
    const dx = poly[i + 1][0] - ax, dz = poly[i + 1][1] - az;
    let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - ax - dx * t, ez = z - az - dz * t;
    const d = ex * ex + ez * ez;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

export function polyLength(poly) {
  let L = 0;
  for (let i = 0; i < poly.length - 1; i++) L += Math.hypot(poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1]);
  return L;
}

// Point + tangent at arc-length s along the polyline.
export function polyAt(poly, s) {
  for (let i = 0; i < poly.length - 1; i++) {
    const ax = poly[i][0], az = poly[i][1], bx = poly[i + 1][0], bz = poly[i + 1][1];
    const len = Math.hypot(bx - ax, bz - az);
    if (s <= len || i === poly.length - 2) {
      const t = Math.min(1, Math.max(0, s / len));
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, tx: (bx - ax) / len, tz: (bz - az) / len };
    }
    s -= len;
  }
  const p = poly[poly.length - 1];
  return { x: p[0], z: p[1], tx: 1, tz: 0 };
}

// Densify a polyline with Catmull-Rom smoothing for nicer curves.
export function smoothPoly(poly, step = 4) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = poly[Math.max(0, i - 1)], p1 = poly[i], p2 = poly[i + 1], p3 = poly[Math.min(n - 1, i + 2)];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const segs = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < segs; k++) {
      const t = k / segs, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(poly[n - 1].slice());
  return out;
}
