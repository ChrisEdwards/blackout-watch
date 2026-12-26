// M-Pact style stretch back, synthetic suede fourchettes and moulded guards.
// Work in mm on a right hand, reflecting both positions and winding for the left.
import * as THREE from 'three';

const tau = 2 * Math.PI;
const { sin, cos, abs, sign, hypot } = Math;
const soft = x => sign(x) * abs(x) ** 0.78;

// One indexed mesh per moving piece. The duplicated edge carries the UV seam.
function surface(side) {
  const xyz = [], uv = [], tint = [], indices = [];
  function grid(cols, rows, sample, reverse = false) {
    const start = xyz.length / 3;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const [x, y, z, u, v, shade = 1] = sample(i / cols, j);
        xyz.push(side * x / 1000, y / 1000, z / 1000);
        uv.push(u, v);
        tint.push(shade, shade, shade);
        if (!i || !j) continue;
        const d = start + j * (cols + 1) + i, a = d - cols - 2;
        if (reverse === (side > 0)) indices.push(a, d, a + 1, a, d - 1, d);
        else indices.push(a, a + 1, d, a, d, d - 1);
      }
    }
  }
  function finish() {
    const geo = new THREE.BufferGeometry();
    for (const [name, data, n] of [['position', xyz, 3], ['uv', uv, 2], ['color', tint, 3]])
      geo.setAttribute(name, new THREE.Float32BufferAttribute(data, n));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }
  return { grid, finish };
}

// Sweep a tapered glove finger along its bent centreline. Each section gives
// x, y, z, half thickness and half width. Narrow rings pinch the flex joints.
function digit(mesh, path, thumb = false, upright = false) {
  const last = path.length - 1;
  mesh.grid(thumb ? 24 : 16, last, (u, j) => {
    const [x,y,z,r,w] = path[j];
    const a = path[Math.max(0,j-1)], b = path[Math.min(last,j+1)];
    const dx = b[0]-a[0], dz = b[2]-a[2];
    const angle = tau * (u-0.5), t = j/last;
    const U = (thumb ? 0.51 : 0.01) + u*0.48, V = 0.51+0.29*t;
    // The padded back stands proud of the finger sidewall. Tuck the
    // stitching into the channel between the two raised joint panels.
    const crown = Math.max(0,cos(angle))**3;
    const pad = !thumb && j>0 && j<last-1 ? crown*(j===4 || j===7 ? 0.1 : 1.45) : 0;
    const radius = r+pad;
    const shade = (j===0 ? 0.4 : 1)*(0.64+0.36*abs(cos(angle))) *
      (thumb && (j===2 || j===5) ? 0.8 : 1);
    if (upright) {
      const dy = b[1]-a[1], across = soft(sin(angle))*w/hypot(dx,dy);
      return [x+dy*across, y-dx*across, z-radius*soft(cos(angle)), U, V, shade];
    }
    const h = soft(cos(angle))*radius/hypot(dx,dz);
    return [x-dz*h, y+w*soft(sin(angle)), z+dx*h, U, V, shade];
  }, true);
}

function palm(mesh, support) {
  // Knuckle fan narrows into the heel, then flares over the elastic binding.
  const sections = [
    [-37, 0, 0, 0], [-33, 11, 32, 1], [-27, 17, 39, 1], [-19, 19, 41, 1],
    [-9, 20, 42, 0], [3, 21, 41, -1], [14, 22, 39, -3], [24, 23, 36, -6],
    [31, 23, 33, -8], [34, 22, 32, -9], [37, 25, 33, -10], [42, 26, 34, -11],
    [56, 27, 34, -13], [60, 26, 33, -14], [62, 22, 29, -14], [62, 0, 0, -14],
  ];
  mesh.grid(40, sections.length-1, (u,j) => {
    const [z,r,w,y] = sections[j], a = tau*(u-0.5);
    const fan = sin(a) * Math.max(0, 1-j/8);
    const fold = r === 0 ? 0 : sin(4*a + j*1.7) * sin(j*0.7);
    const bend = support ? Math.max(0,z)/50 : 0;
    return [(r+fold)*soft(cos(a))+20*bend, y+w*soft(sin(a))-12*bend, z-6*fan-10*bend, u,
      Math.min(0.482,0.015+(z+37)*0.0048), [0.3,0.55,0.75,0.8,0.85,1,1,0.94,0.82,0.45,0.66,1,1,0.84,0.4,0.3][j]];
  });
  // Double the strap back over the thumb side. Its edge stands proud
  // of the wrap, with a dark undercut and piping along both long edges.
  mesh.grid(24, 8, (u,j) => {
    const tab = Math.max(0,1-5*u);
    const z = 49+[-12,-11,-10,-9,0,9,10,11,12][j]*(1-0.24*tab);
    const a = 0.24+2.52*u+0.08*tab*((z-49)/10)**2;
    const end = Math.min(1, 18*u, 14*(1-u));
    const lift = end*[0,3.4,4.5,4.1,4,4.1,4.5,3.4,0][j]*(1+0.52*tab);
    // Bury the skirt inside the smallest cuff section, including the
    // gathered underside visible when the wrist turns during a reload.
    const radius = lift === 0 ? -6 : lift;
    const bend = support ? z/50 : 0;
    return [(25+radius)*soft(cos(a))+20*bend, (33+radius)*soft(sin(a))-12-12*bend,
      z-10*bend, 0.5+0.38*u, 0.433+[-.053,-.049,-.045,-.041,0,.041,.045,.049,.053][j], 0.26+0.14*lift];
  });
  // Four staggered, domed rubber guards with recessed skirts.
  for (let i=0; i<4; i++) {
    const cy = 27-i*18, cz = [-23,-24,-21,-15][i];
    mesh.grid(16, 5, (u,j) => {
      const a = tau*u, scale = [1,1,0.92,0.81,0.64,0][j];
      const y = cy+9*soft(cos(a))*scale, z = cz+15*soft(sin(a))*scale;
      const x = [10,19,20,22,23,24][j] - 6*(y/38)**2 + (z-cz)*0.1;
      return [x,y,z,0.5+(y-cy)/25,0.90+(z-cz)/190,[0.22,0.38,0.6,1,1,1][j]];
    });
  }
}

function sleeve(arm, material, side) {
  const cloth = surface(side);
  // Bias-cut folds die away toward the elbow. Tuck the closed end inside
  // the wrist so the cuff stays joined through independent arm rotation.
  const rings = [
    [-13,0],[-9,24],[-2,30],[8,32],[14,33],[16,36],[18,38],[22,39],[25,38],
    [40,39],[43,40],[46,39],[48,36],[53,43],[61,47],[68,46],[74,42],[78,40],
    [84,46],[96,48],[105,45],[114,42],[122,45],[139,50],[154,47],[170,45],
    [182,50],[210,52],[250,51],[300,49],[380,47],[460,47],
  ];
  cloth.grid(36, rings.length-1, (u,j) => {
    const [z,r] = rings[j], a = tau*u, t = Math.min(1, Math.max(0,(z-42)/24));
    const bias = sin(2*a+z*0.048)+0.45*sin(5*a-z*0.03);
    const ripple = sin(6*a+z*0.053)+0.6*sin(9*a-z*0.021);
    const gather = Math.exp(-(((z-70)/39)**2));
    const pleat = Math.max(0,cos(10*a+1.4*bias-z*0.034))**3*gather;
    const radius = r === 0 ? 0 : r+(0.6+2.2*t)*ripple + 2*t*bias - 4.2*pleat;
    const shade = j<5 ? 0.38 : (j===12 || j===17 ? 0.45 : 0.88+0.065*ripple+0.025*(r-42));
    return [radius*cos(a), radius*1.06*sin(a), z+(1.8+5*t)*bias+2*pleat, u*0.68+(side+1)*0.17, z/415, shade*(1-0.38*pleat)];
  });
  arm.add(new THREE.Mesh(cloth.finish(), material));
}

export function hands(g, rightAt, leftAt, materials, pistol = false) {
  for (const side of [1,-1]) {
    const right = side === 1, at = right ? rightAt : leftAt;
    const h = new THREE.Group(), arm = new THREE.Group();
    h.position.copy(at.pos);
    h.rotation.copy(at.rot);
    g.add(h, arm);
    g.userData[right ? 'rightHand' : 'leftHand'] = h;
    h.userData.arm = arm;
    h.userData.wrist = new THREE.Vector3(0,-0.013,0.05);
    sleeve(arm, materials.sleeve, side);
    const kind = g.userData.kind;
    const cradle = !right && !pistol && kind !== 'm4';
    if (cradle) h.userData.wrist.set(-0.020,-0.025,0.040);
    const geo = glove(side, kind, cradle, 'rest');
    if (!right) {
      // Build the same cross sections in the release and carry poses. Let
      // the GPU blend both position and normal without any per-frame uploads.
      const poses = ['reach', 'carry'].map(pose => glove(side, kind, cradle, pose));
      for (const key of ['position', 'normal']) geo.morphAttributes[key] = poses.map(p => p.attributes[key]);
    }
    const skin = new THREE.Mesh(geo, materials.glove);
    h.add(skin);
    if (!right) h.userData.flex = skin.morphTargetInfluences;
    if (right) {
      const index = h.userData.index = new THREE.Group();
      index.position.set(0.008,0.025,-0.019);
      h.add(index);
      const pad = g.userData.trigger.position.clone();
      pad.y -= 0.014;
      pad.z -= 0.013;
      pad.sub(h.position).applyQuaternion(h.quaternion.clone().invert()).sub(index.position).multiplyScalar(1000);
      const {x,y,z} = pad, finger = surface(side);
      digit(finger, [[0,0,0,10,10],[3,y*0.36,z*0.36,10,10],[4,y*0.62,z*0.62,9,9],
        [2,y*0.75,z*0.76,10,10],[x*0.45,y*0.9,z*0.94,9,9],[x,y,z,8,9],
        [x-9,y-1,z+2,8,8],[x-14,y-2,z+4,6,6],[x-18,y-2,z+6,0,0]]);
      index.add(new THREE.Mesh(finger.finish(), materials.glove));
    }
  }
}

// Absolute hand poses share vertex order so the glove can change grip while
// the wrist follows the prop track. The thumb opposes the first two fingers.
const openThumb = [
  [0,12,14,14,18],[-9,19,10,17,19],[-18,26,5,16,18],[-26,32,-2,14,15],
  [-33,37,-9,12,13],[-38,40,-15,11,12],[-43,43,-22,11,11],
  [-48,46,-30,10,10],[-50,47,-36,8,8],[-51,48,-41,0,0],
];
const pinchThumb = [
  [0,12,14,14,18],[-10,15,7,17,18],[-18,17,-2,15,16],[-25,17,-14,14,15],
  [-31,15,-26,12,13],[-34,11,-36,11,12],[-34,6,-45,11,11],
  [-31,2,-56,10,10],[-28,0,-63,8,8],[-25,-1,-68,0,0],
];

function glove(side, kind, cradle, pose) {
  const mesh = surface(side), right = side > 0;
  const reach = pose === 'reach', carry = pose === 'carry';
  const under = cradle && !reach && !carry;
  const pinch = carry && kind === 'm24';
  palm(mesh, cradle);
  const span = {mk18: 66, m24: 62, m249: 69, benelli: 62}[kind];
  const vertical = !right && kind === 'm4' && !carry;
  for (let i = right ? 1 : 0; i<4; i++) {
    const y = 28-i*18.5, w = [9.6,10,9.6,8.6][i];
    // Wrap to the actual outside width of each fore-end, allowing for
    // the rail teeth and the glove pad. The M4 uses its vertical grip.
    const z = under ? -span+[1,0,1,3][i] : vertical ? -55 : [-58,-61,-57,-49][i];
    const tip = under ? [51,54,49,41][i] : vertical ? 50 : 39;
    let path = [
      [5,y,-16,10,w],[7,y,-30,11,w],[6,y,z+15,10,w],[4,y,z+9,9,w-0.5],
      [1,y,z+4,10,w],[-6,y,z,9.5,w],[-16,y,z-1,9,w-0.6],[-22,y,z-1,8,w-1],
      [-tip*.69,y,z-1,9,w],[-tip*.84,y,z+1,8.6,w-0.5],[-tip*.96,y,z+4,8,w-1],
      [-tip,y,z+9,6,w-2],[-tip,y,z+14,0,0],
    ];
    if (under) {
      // The fingers fan slightly and converge toward the upper edge.
      for (let j=1; j<path.length; j++) {
        path[j][1] += (1.5-i)*sin(j*0.24)*1.2;
        path[j][2] += [0,0,3,4,3,2,0,0,0,0,0,0,0][j];
      }
    }
    if (carry && kind === 'm249') {
      // Spread over the much wider ammunition box.
      for (const point of path) point[0] *= 1.34;
    }
    if (carry && kind === 'benelli') {
      // Cradle the shell along the finger pads instead of making a fist.
      for (const point of path) point[2] *= 0.80;
    }
    if (reach || (pinch && i < 2)) {
      const spread = (1.5-i)*3;
      const end = (pinch ? -84 : -98)+[3,0,5,14][i];
      path = path.map(([,,,r,width],j) => {
        const t = j/12;
        return [5+3*sin(t*Math.PI)-t*t*(pinch ? 20 : 27-i*3),
          y+t*(pinch ? -9 : spread), -16+(end+16)*t, r,width];
      });
    }
    digit(mesh,path);
  }
  // The firing thumb crosses behind the grip. The support thumb runs
  // forward along the frame, above the curled fingers.
  const thumb = right ? [
    [1,7,15,15,20],[-6,14,24,17,21],[-16,19,28,17,19],[-26,24,26,14,16],
    [-35,29,20,12,13],[-40,31,12,10,11],[-43,32,3,12,12],[-45,32,-10,11,11],
    [-45,31,-18,8,9],[-45,30,-23,0,0],
  ] : reach ? openThumb : pinch ? pinchThumb : carry || kind === 'm4' ? [
    [0,12,14,14,18],[-8,19,15,17,18],[-17,24,15,15,17],[-26,27,14,14,15],
    [-34,28,13,12,13],[-39,27,11,11,12],[-44,25,7,11,11],
    [-47,23,0,10,10],[-48,20,-7,8,8],[-48,19,-12,0,0],
  ] : under ? [
    [0,12,6,14,18],[-10,16,4,17,19],[-19,18,2,16,18],[-29,21,1,15,16],
    [-38,26,1,14,14],[-44,32,2,12,12],[-47,39,3,12,12],
    [-48,49,2,11,11],[-47,56,0,8,8],[-46,61,-1,0,0],
  ] : [
    [0,13,21,14,18],[-4,20,16,17,19],[-6,27,8,15,16],[-6,32,-3,13,14],
    [-5,35,-13,11,12],[-5,37,-19,10,11],[-6,38,-25,11,11],
    [-7,39,-40,10,10],[-8,39,-46,8,8],[-9,39,-51,0,0],
  ];
  if (under) {
    // The thumb rests on the near face, at the same clearance as the
    // fingertips on the opposite side.
    for (let i=3; i<thumb.length; i++) thumb[i][2] += span-64;
  }
  digit(mesh, thumb, true, under);
  return mesh.finish();
}
