// Mission 02 "Dead Water": the Karasu Basin. Everything the engine needs to know about this place (contract: see
// src/levels/timberline/index.js). Design and status: docs/dead-water.md.
import * as THREE from 'three';
import './recipes.js';
import { DRY_LAYERS } from './recipes.js';
import { makeDataTextures } from '../../world/terrainMesh.js';
import { PhysicsWorld } from '../../world/physics.js';
import { createGrass } from '../../world/vegetation.js';
import { U, setAmbientVolume, setLightWalls } from '../../render/shared.js';
import { DryTerrain } from './terrain.js';
import { createGround } from './ground.js';
import { Storm, createSand, WEATHER, ORDER } from './storm.js';
import { SITES, SHIP as S, CHANNEL, TRACK, RUN_IN, QUAY, SLIP } from './layout.js';
import { Site } from './site.js';
import { buildShip, SHIP_AMBIENT, SHIP_LIGHT, HATCH2, HATCH3 } from './ship.js';
import { buildHarbour } from './harbour.js';
import { buildFleet, TRAWLERS } from './fleet.js';
import { buildRadar } from './radar.js';
import { DeadWater } from './mission.js';
import { BEATS } from './briefing.js';

const H = S.house;
const inHull = p => p.x > S.x0 && p.x < S.x1 && p.z > S.z0 && p.z < S.z1 && p.y < S.deck - 0.3;
const inHouse = p => p.x > H.x0 && p.x < H.x1 && p.z > H.z0 && p.z < H.z1 && p.y < S.roof;
const under = (p, h) => p.x > h[0] && p.x < h[1] && p.z > h[2] && p.z < h[3];
const HULL0 = new THREE.Vector3(S.x0, -2, S.z0), HULL1 = new THREE.Vector3(S.x1 + 0.6, S.deck, S.z1), HOUSE0 = new THREE.Vector3(H.x0, S.deck, H.z0), HOUSE1 = new THREE.Vector3(H.x1, S.roof, H.z1), NONE0 = new THREE.Vector3(1, 1, 1), NONE1 = new THREE.Vector3(-1, -1, -1);
const RIM_DUST = new THREE.Vector3(0.62, 0.36, 0.16), _sun = new THREE.Color();
const rect = (x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
const rot = (x, z, yaw, L, B) => [[-L, -B], [L * 0.6, -B], [L, 0], [L * 0.6, B], [-L, B], [-L, -B]].map(([u, v]) => [x + u * Math.cos(yaw) + v * Math.sin(yaw), z - u * Math.sin(yaw) + v * Math.cos(yaw)]);

export default {
  id: 'drysea',
  mapCaption: 'TACTICAL MAP · KARASU BASIN · 400M × 400M · M TO CLOSE',
  endsub: 'DEAD WATER · NETWORK COPIED · WRAITH-ONE EXFILTRATED',
  tips: [
    'The storm wall is real. It closes in for as long as you take to reach the freighter.',
    'The shipping channel is three metres deep. Stay in it and most rifles on the seabed can\'t see you.',
    'There are two ways aboard: through the break in the hull, or up the sand drift to the main deck.',
    'Destroy the dust radar and Shadow 2-1 comes in sixteen seconds sooner, with no gun truck behind you.',
    'In the storm nobody can see past thirty metres. That includes them.',
    'Lost? Channel buoys are lit red on one side, green on the other. The lighthouse is home.',
    'Work lamps below decks can be shot out.',
  ],
  phases: { insertion: 'CROSS THE SEABED', hold: 'HOLD THE BRIDGE', escape: 'ABANDON SHIP', extract: 'FOLLOW THE LIGHT', lz: 'EXTRACTION · SALT PAN', board: 'EXTRACTION', complete: 'COMPLETE' },
  landmark: SITES.lighthouse,
  textures: ['boatPlank', 'trawlNet', 'castConcrete', 'concrete', 'paintedMetal', 'rustSteel', 'container', 'sandbag', 'planks', 'grating', 'galvanized', 'camo', 'polymer', 'gunmetal', 'fde'],
  ao: { strength: 0.95, radius: 1.2, far: 42 },
  fxLights: 5,
  barkSkip: { contact: [1], clear: [0] },
  weather: { table: WEATHER, order: ORDER, windAngle: 1.75, flash: 0.16 },
  createPrecipitation: createSand,
  beds: { forest: 0, wind: 0.5 },
  exclusion: () => false,

  sheltered: p => inHouse(p) || (inHull(p) && !under(p, HATCH2) && !under(p, HATCH3)),
  enclosure: p => (inHouse(p) ? (p.y > S.bridge - 0.5 ? 0.75 : 1) : inHull(p) ? (p.x < S.bulk2 ? 1 : 0.8) : 0),

  async build(game, step) {
    const { ctx, scene } = game;
    setAmbientVolume(SHIP_AMBIENT); setLightWalls(SHIP_LIGHT);
    await step(0.16, 'Draining the Karasu Basin');
    const terrain = ctx.terrain = new DryTerrain(); terrain.build();
    ctx.physics = new PhysicsWorld(terrain);
    await step(0.3, 'Running the Meridian Star aground');
    const st = game.structures = ctx.structures = new Site(ctx);
    scene.add(st.build([buildShip, buildHarbour, buildFleet, buildRadar]));
    st.lz = new THREE.Vector3(SITES.lz.x, terrain.heightAt(SITES.lz.x, SITES.lz.z) + 0.05, SITES.lz.z);
    ctx.interactables.push(...st.interactables);
    await step(0.56, 'Baking the salt crust');
    const dt = makeDataTextures(terrain); U.uHeightTex.value = dt.height; U.uMaskTex.value = dt.mask; U.uMask2Tex.value = dt.mask2;
    scene.add(createGround(terrain, ctx.tex.getArray([...DRY_LAYERS, 'concrete'], 1024)));
    ctx.noGrass.push([(S.x0 + S.x1) / 2, S.cz, (S.x1 - S.x0) / 2 + 4, 11]);
    scene.add(game.grass = createGrass(ctx, { dry: [0.52, 0.43, 0.26], lush: [0.30, 0.27, 0.15], density: 0.32, height: 0.85 }));
    game.roofs = [];
    await step(0.7, 'Raising the storm');
    game.storm = ctx.storm = new Storm(game);
  },

  update(game, dt) {
    const { ctx, storm } = game, cur = ctx.weather.cur, st = ctx.structures, c = ctx.camera.position;
    storm.update(dt);
    U.uRim.value.set(0.5, 0.6, 0.8).lerp(RIM_DUST, cur.sand); // an amber edge in amber air, not a ghost
    // indoors the storm stays outside the windows
    const box = c.y > S.deck ? inHouse(c) : c.x > S.x0 && c.x < S.x1 + 0.6 && c.z > S.z0 && c.z < S.z1;
    U.uFogIn0.value.copy(!box ? NONE0 : c.y > S.deck ? HOUSE0 : HULL0); U.uFogIn1.value.copy(!box ? NONE1 : c.y > S.deck ? HOUSE1 : HULL1);
    st.shafts.uShaft.value = THREE.MathUtils.clamp(cur.sun / 6, 0, 1) * 0.55; st.shafts.uShaftC.value.copy(_sun.copy(cur.sunColor));
  },

  createMission: ctx => new DeadWater(ctx),
  briefing: { head: 'MISSION 02 · DEAD WATER · KARASU BASIN', beats: BEATS, descent: [112, 40, 196], landing: SITES.insertion, line: 'wr.k.insert' },

  shots: [
    { a: [70, 3.2, 156], b: [62, 3.6, 150], look: [10, 0, -60] },         // the seabed from the bluff, storm behind the ship
    { a: [26, 1.4, -34], b: [21, 1.9, -46], look: [2, 6, -70] },          // up at the break
    { a: [-40, 1.6, 84], b: [-46, 2.0, 76], look: [-76, 2.4, 52] },       // trawlers against the sun
    { a: [38, 1.5, 104], b: [30, 2.4, 100], look: [-14, 15, 138] },       // crane over the empty harbour
    { a: [124, 2.0, 20], b: [120, 2.4, 14], look: [111, 4, 0] },          // the radar turning
    { a: [58, 1.6, 150], b: [55, 1.9, 156], look: [80, 13, 171] },        // the dead lighthouse
  ],

  map: {
    ground: (s, x, z) => (z > QUAY.z ? [70 + s * 60, 62 + s * 54, 48 + s * 44] : [46 + s * 62, 42 + s * 54, 34 + s * 42]),
    lines: [
      [CHANNEL, 'rgba(24,40,52,0.75)', 9], [CHANNEL, 'rgba(120,170,200,0.7)', 1.2, [4, 4]], [TRACK, 'rgba(220,190,140,0.8)', 2.5], [RUN_IN, 'rgba(220,190,140,0.5)', 1.5, [4, 4]],
      [[[QUAY.x0, QUAY.z], [QUAY.x1, QUAY.z]], 'rgba(235,230,215,0.85)', 2.5], [[[SLIP.x, SLIP.z0], [SLIP.x, SLIP.z1]], 'rgba(235,230,215,0.6)', 4],
      [rot(-29, -70, 0, 33, 9), 'rgba(255,179,71,0.95)', 2.5], [rect(H.x0, H.x1, H.z0, H.z1), 'rgba(255,179,71,0.8)', 1.5], [rot(SITES.bow.x, SITES.bow.z, -0.32, 23, 9), 'rgba(200,160,110,0.8)', 2],
      ...TRAWLERS.map(t => [rot(t[0], t[1], t[2], t[5] / 2, t[5] * 0.16), 'rgba(210,220,225,0.75)', 1.2]),
    ],
    sites: [[{ x: -27, z: -84 }, 'MV MERIDIAN STAR', '#ffb347'], [SITES.radar, 'DUST RADAR', '#8fe3ff'], [SITES.lz, 'SALT PAN LZ', '#7dff9a'], [SITES.trawlers, 'TRAWLERS', '#d8dee2'], [SITES.lighthouse, 'LIGHTHOUSE', '#ff3a2a'], [SITES.insertion, 'INSERTION', '#e9eef2']],
  },

  radio: { liftoff: ['df.board', 'k.complete'], boarded: 'wr.board' },
  bonus: s => ({ stat: [s.radar ? 'DESTROYED' : 'STILL TURNING', 'DUST RADAR'], score: s.radar ? 60 : 0 }),
};
