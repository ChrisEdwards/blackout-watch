// Mission 01's briefing flyover: one camera move and set of map labels per line (played by src/mission/briefing.js)
import { SITES } from '../../world/layout.js';

// a: camera start, b: camera end, look: target; each [x, height above ground, z]
export const BEATS = [
  {
    line: 'ow.insert1', a: [52, 26, 200], b: [30, 72, 112], look: [-8, 6, -46], fov: 48,
    labels: [['YOU ARE HERE', SITES.insertion, 2], ['FORWARD OUTPOST', SITES.outpost, 14], ['COMMS RELAY', SITES.terminal, 4]],
    objective: { tag: 'PRIMARY', title: 'Neutralize the comms relay', sub: 'Plant the decryption spike at the Forward Outpost, then hold it for the 60 s upload', at: 0.45 },
  },
  {
    line: 'ow.clear', a: [78, 20, 150], b: [62, 26, 196], look: [42, 2, 168], fov: 52,
    labels: [['INSERTION OVERLOOK · CLEAR', SITES.insertion, 3], ['NEAREST SENTRIES ~100 M', { x: 2, z: 78 }, 3]],
  },
  {
    line: 'ow.insert2', a: [70, 150, 205], b: [10, 175, 150], look: [0, 0, 45], fov: 56,
    labels: [['RIDGE TRAIL', { x: 112, z: 92 }, 3], ['CREEK BED', { x: 4, z: 88 }, 2], ['LOGGING ROAD', { x: -108, z: 118 }, 3]],
  },
  {
    line: 'ow.insert3', a: [-58, 42, 52], b: [-76, 26, 34], look: [-104, 3, 2], fov: 50,
    labels: [['FUEL TANKER', SITES.tanker, 5], ['WESTERN LUMBER MILL', SITES.mill, 12]],
    objective: { tag: 'OPTIONAL', title: 'Sabotage the fuel cache', sub: 'Blow the tanker and their reinforcement convoy never leaves the mill', at: 0.4 },
  },
  {
    line: 'ow.insert4', a: [-36, 42, 156], b: [-54, 22, 138], look: [-78, 2, 112], fov: 50,
    labels: [['SOUTHERN HELIPAD · LZ', SITES.helipad, 3]],
    objective: { tag: 'EXTRACT', title: 'Board Shadow 2-1', sub: 'Push uphill to the Southern Helipad, pop green smoke and hold until wheels down', at: 0.45 },
  },
];
