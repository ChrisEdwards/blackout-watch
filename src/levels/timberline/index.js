// Mission 01 "Timberline Blackout": the Cascade valley. Everything the engine needs to know about this place.
import { Terrain } from '../../world/terrain.js';
import { createTerrainMesh, makeDataTextures, TERRAIN_LAYERS } from '../../world/terrainMesh.js';
import { PhysicsWorld } from '../../world/physics.js';
import { Forest, createGrass } from '../../world/vegetation.js';
import { Props } from '../../world/props.js';
import { Structures } from '../../world/structures.js';
import { createCreek } from '../../world/water.js';
import { SITES, ROAD, CREEK, RIDGE_TRAIL, CREEK_TRAIL, HELI_TRAIL } from '../../world/layout.js';
import { Mission01 } from '../../mission/mission01.js';
import { U } from '../../render/shared.js';
import { BEATS } from './briefing.js';

const S = SITES;

export default {
  id: 'timberline',
  mapCaption: 'TACTICAL MAP · TIMBERLINE VALLEY · 400M × 400M · M TO CLOSE',
  endsub: 'TIMBERLINE BLACKOUT · RELAY NEUTRALIZED · WRAITH-ONE EXFILTRATED',
  tips: [
    'Rain masks sprinting footsteps — storms are the Recon archetype\'s best friend.',
    'Shoot out the outpost floodlights to deny enemy sightlines during the hold.',
    'Dense ridge fog compresses sightlines to ~30m. Shotguns and pulse darts shine.',
    'Destroying the fuel tanker at the lumber mill stops the enemy convoy from reinforcing the outpost.',
    'The blinking red beacon on the 120ft comms tower always marks north.',
    'Crouch in ferns and grass to stay concealed. Sprinting makes you easier to spot.',
  ],
  phases: { insertion: 'INSERTION & RECON', hold: 'PHASE B · HOLD', extract: 'EXTRACTION', lz: 'EXTRACTION · LZ', board: 'EXTRACTION', complete: 'COMPLETE' },
  landmark: S.tower, // red dot on the compass
  textures: ['bark', 'firBranch', 'fernFrond', 'granite', 'moss', 'concrete', 'paintedMetal', 'rustSteel', 'container', 'hesco', 'sandbag', 'planks', 'grating', 'camo', 'polymer', 'gunmetal', 'fde'],

  exclusion(x, z, m = 0) {
    const near = (s, r) => (x - s.x) ** 2 + (z - s.z) ** 2 < (r + m) ** 2;
    return near(S.outpost, 40) || near(S.mill, 34) || near(S.helipad, 23) || near(S.tower, 12) || near(S.insertion, 10);
  },

  /** builds the world into the scene; step(k, label) paints the loading bar */
  async build(game, step) {
    const { ctx, scene } = game, tex = ctx.tex;
    await step(0.16, 'Sculpting Timberline valley');
    const terrain = ctx.terrain = new Terrain();
    terrain.build();
    ctx.physics = new PhysicsWorld(terrain);
    await step(0.3, 'Growing Douglas firs and western red cedars');
    const forest = game.forest = new Forest(ctx);
    scene.add(forest.build());
    await step(0.42, 'Placing granite boulders and deadfall');
    scene.add(new Props(ctx).build());
    await step(0.5, 'Raising the forward outpost and comms tower');
    const st = game.structures = ctx.structures = new Structures(ctx);
    scene.add(st.build());
    ctx.interactables.push(...st.interactables); // the outpost's supply crates (they were built but never registered)
    await step(0.58, 'Blending terrain layers');
    const dt = makeDataTextures(terrain);
    U.uHeightTex.value = dt.height; U.uMaskTex.value = dt.mask; U.uMask2Tex.value = dt.mask2;
    scene.add(createTerrainMesh(terrain, tex.getArray(TERRAIN_LAYERS, 1024)));
    scene.add(createCreek(terrain));
    await step(0.66, 'Seeding grass and ground mist');
    game.grass = createGrass(ctx);
    scene.add(game.grass);
    const O = S.outpost, M = S.mill, T = S.tower;
    ctx.noGrass.push([M.x - 12, M.z - 2, 10.2, 6.2], [M.x + 12, M.z + 10, 3.1, 2.6], [T.x + 4.5, T.z + 3, 2.3, 2.1]);
    game.roofs = [[O.x - 3, O.z - 6, 5.3, 3.8], [M.x - 12, M.z - 2, 11, 7], [M.x + 12, M.z + 10, 3.4, 2.9]];
    await step(0.72, 'Painting the dusk sky');
  },

  // how enclosed the acoustic space under each roof is: the concrete TOC is a closed room, the site office nearly so,
  // and the mill is an open-sided shed (src/audio/audio.js setRoom)
  roofRooms: [1, 0.4, 0.85],

  createMission: ctx => new Mission01(ctx),
  briefing: { head: 'MISSION 01 · TIMBERLINE BLACKOUT · CASCADE RANGE', beats: BEATS, descent: [70, 70, 222], landing: S.insertion, line: 'wr.insert' },

  // curated, slow title dolly shots across the valley (heights are relative to the ground)
  shots: [
    { a: [-46, 2.0, -47], b: [-58, 2.4, -47], look: [-140, 8, -36] },     // logging road into the sunset
    { a: [12, 1.5, 42], b: [15, 1.9, 30], look: [34, 0.2, -60] },        // creek mirror
    { a: [-31, 1.7, -6], b: [-25, 2.6, -13], look: [-6, 2.5, -40] },      // outpost floodlights
    { a: [-112, 1.7, 44], b: [-116, 2.2, 34], look: [-104, 2.5, 2] },     // lumber mill
    { a: [24, 1.8, -128], b: [20, 1.6, -138], look: [14, 30, -168] },     // comms tower beacon
    { a: [44, 2.4, 162], b: [40, 2.8, 158], look: [0, 12, -40] },         // insertion overlook
  ],

  map: {
    lines: [
      [CREEK, 'rgba(90,160,210,0.9)', 2.5], [ROAD, 'rgba(200,170,120,0.9)', 3],
      [RIDGE_TRAIL, 'rgba(230,220,200,0.6)', 1.5, [5, 4]], [CREEK_TRAIL, 'rgba(230,220,200,0.6)', 1.5, [5, 4]], [HELI_TRAIL, 'rgba(230,220,200,0.6)', 1.5, [5, 4]],
    ],
    sites: [
      [S.outpost, 'FORWARD OUTPOST', '#ffb347'], [S.mill, 'LUMBER MILL', '#8fe3ff'], [S.helipad, 'HELIPAD', '#7dff9a'],
      [S.tower, 'COMMS TOWER', '#ff3a2a'], [S.insertion, 'INSERTION', '#e9eef2'],
    ],
  },

  radio: { liftoff: ['df.board', 'ow.complete'], boarded: 'wr.board' },
  /** the optional objective's line on the debrief: [value, label], and what it adds to the score */
  bonus: s => ({ stat: [s.tanker ? 'DESTROYED' : 'INTACT', 'FUEL CACHE'], score: s.tanker ? 60 : 0 }),
};
