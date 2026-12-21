// Karasu Basin layout: x = east, z = south (north is -z). The plan and the reasons are in docs/dead-water.md.
export const SITES = {
  insertion: { x: 64, z: 160 },
  lighthouse: { x: 80, z: 171 },
  crane: { x: -14, z: 141 },
  slipway: { x: 34, z: 130 },
  ship: { x: -27, z: -70 },
  bow: { x: 41, z: -63 },
  radar: { x: 112, z: 0 },
  trawlers: { x: -72, z: 62 },
  lz: { x: 4, z: 100 },
  terminal: { x: -39.4, z: -70 }, // the wheelhouse chart console (y: ship.js)
};

// the freighter's stern half. Decks are feet heights; hull walls are 1 m thick so the 1 m heightfield can climb the outside
export const SHIP = {
  x0: -58, x1: 4, z0: -79, z1: -61, cz: -70,       // outer hull
  iz0: -78, iz1: -62,                              // inner faces
  hold: 1.0, tween: 5.0, deck: 9.0, bdeck: 12.2, bridge: 15.4, roof: 18.4,
  bulk1: -15, bulk2: -34,                          // hold 2 | hold 3 | engine room
  house: { x0: -55, x1: -36, z0: -76.5, z1: -63.5 }, // superstructure
};

export const QUAY = { x0: -62, x1: 102, z: 128, y: 7, back: 150 };
export const SLIP = { x: 34, hw: 5, z0: 150, z1: 110 }; // boat ramp from the quay apron (z0) down to the seabed (z1)

// dredged shipping channel, harbour -> through the broken freighter -> open basin
export const CHANNEL = [[33, 108], [25, 88], [14, 60], [6, 34], [7, 8], [12, -18], [12.5, -44], [11, -70], [16, -98], [38, -138], [82, -196]];
// graded tracks the mercenaries drive
export const TRACK = [[-205, -4], [-150, -20], [-104, -30], [-66, -42], [-36, -47], [-6, -43], [24, -40], [58, -30], [88, -14], [108, -3]];
export const RUN_IN = [[-196, 40], [-150, 34], [-112, 24], [-80, 30], [-52, 52], [-34, 76], [-20, 92]]; // the technical's way to the LZ
export const PATH_DOWN = [[64, 160], [56, 153], [47, 149], [38, 148], [34, 146]]; // lighthouse bluff -> slipway

// buoys along the channel, numbered from the sea like the real thing: [index along the channel 0..1, side]
export const BUOYS = [0.03, 0.1, 0.17, 0.24, 0.31, 0.38, 0.455, 0.53].flatMap((t, i) => [[t, -1, i], [t + 0.012, 1, i]]);
