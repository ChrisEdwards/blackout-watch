// Mission 02's briefing flyover (played by src/mission/briefing.js). a, b: camera start and end, look: target; [x, height above ground, z]
import { SITES } from './layout.js';

export const BEATS = [
  { line: 'k.brief1', a: [96, 24, 196], b: [60, 34, 130], look: [-10, 12, -70], fov: 46, labels: [['YOU ARE HERE', SITES.insertion, 2], ['MV MERIDIAN STAR', SITES.ship, 26]] },
  { line: 'k.brief2', a: [70, 46, 10], b: [34, 24, -14], look: [-34, 12, -70], fov: 44, labels: [['RELAY · BRIDGE', { x: -42, z: -70 }, 17], ['HULL BREACH', { x: 6, z: -70 }, 6], ['SAND DRIFT TO DECK', { x: -6, z: -56 }, 6]],
    objective: { tag: 'PRIMARY', title: 'Copy the network', sub: 'Plant the decryption spike on the freighter\'s bridge and hold it for 60 s', at: 0.4 } },
  { line: 'k.brief3', a: [30, 60, 120], b: [-14, 92, 96], look: [0, 0, 0], fov: 58, labels: [['TRAWLERS', SITES.trawlers, 6], ['SHIPPING CHANNEL', { x: 8, z: 20 }, 2], ['DUNES', { x: 78, z: 30 }, 5]] },
  { line: 'k.brief4', a: [146, 16, 40], b: [128, 11, 22], look: [112, 3, 0], fov: 50, labels: [['DUST RADAR', SITES.radar, 7]], objective: { tag: 'OPTIONAL', title: 'Blow the dust radar', sub: 'Shadow 2-1 comes in faster, and their gun truck never gets the call', at: 0.35 } },
  { line: 'k.brief5', a: [40, 9, 24], b: [30, 26, 50], look: [60, 190, -900], fov: 60, labels: [], objective: { tag: 'EXTRACT', title: 'Beat the storm', sub: 'Off the ship and home to the salt pan under the lighthouse', at: 0.4 } },
];
