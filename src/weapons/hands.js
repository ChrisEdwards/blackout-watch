// M-Pact style stretch back, synthetic suede fourchettes and moulded guards.
// Work in mm on a right hand, reflecting both positions and winding for the left.
import * as THREE from 'three';

const tau = 2 * Math.PI;
const { sin, cos, abs, sign, hypot } = Math;
const soft = x => sign(x) * abs(x) ** 0.78;

// One indexed mesh per moving piece. The duplicated edge carries the UV seam.
function surface(parent, material, side) {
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
    parent.add(new THREE.Mesh(geo, material));
  }
  return { grid, finish };
}

// Sweep a tapered glove finger along its bent centreline. Each section gives
// x, y, z, half thickness and half width. Narrow rings pinch the flex joints.
function digit(mesh, path, upright = false) {
  const last = path.length - 1;
  mesh.grid(14, last, (u, j) => {
    const [x,y,z,r,w] = path[j];
    const a = path[Math.max(0,j-1)], b = path[Math.min(last,j+1)];
    const dx = b[0]-a[0], dz = b[2]-a[2], len = hypot(dx,dz);
    const angle = tau * (u-0.5), h = soft(cos(angle)) * r / len;
    if (upright) {
      const dy = b[1]-a[1], across = soft(sin(angle))*w/hypot(dx,dy);
      return [x+dy*across, y-dx*across, z-r*soft(cos(angle)), u, 0.51+0.29*j/last];
    }
    return [x-dz*h, y+w*soft(sin(angle)), z+dx*h, u, 0.51+0.29*j/last,
      (j === 0 ? 0.45 : 1) * (0.69+0.31*abs(cos(angle)))];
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
    const fold = sin(4*a + j*1.7) * sin(j*0.7);
    const bend = support ? Math.max(0,z)/50 : 0;
    return [(r+fold)*soft(cos(a))+20*bend, y+w*soft(sin(a))-12*bend, z-6*fan-10*bend, u,
      Math.min(0.482,0.015+(z+37)*0.0048), [0.3,0.55,0.75,0.8,0.85,1,1,0.94,0.82,0.45,0.66,1,1,0.84,0.4,0.3][j]];
  });
  // Double the strap back over the thumb side. Its edge stands proud
  // of the wrap, with a dark undercut and piping along both long edges.
  mesh.grid(24, 8, (u,j) => {
    const z = 49+[-12,-11,-10,-9,0,9,10,11,12][j];
    const a = 0.42+1.86*u, end = Math.min(1, 12*u, 12*(1-u));
    const lift = end*[0,4,5,5,5,5,5,4,0][j];
    const bend = support ? z/50 : 0;
    return [(25+lift)*soft(cos(a))+20*bend, (33+lift)*soft(sin(a))-12-12*bend,
      z-10*bend, 0.5+0.31*u, 0.433+(z-49)*0.0046, 0.33+0.18*lift];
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
  const cloth = surface(arm, material, side);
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
    const radius = r+(0.6+2.2*t)*ripple + 2*t*bias;
    const shade = j<5 ? 0.38 : (j===12 || j===17 ? 0.45 : 0.88+0.065*ripple+0.025*(r-42));
    return [radius*cos(a), radius*1.06*sin(a), z+(2+7*t)*bias, u*0.68+(side+1)*0.17, z/415, shade];
  });
  cloth.finish();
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
    h.userData.wrist = !right && !pistol ? new THREE.Vector3(-0.020,-0.025,0.040) : new THREE.Vector3(0,-0.013,0.05);
    sleeve(arm, materials.sleeve, side);
    const mesh = surface(h, materials.glove, side);
    palm(mesh, !right && !pistol);
    for (let i = right ? 1 : 0; i<4; i++) {
      const y = 28-i*18.5, z = [-58,-61,-57,-49][i], w = [9.6,10,9.6,8.6][i];
      digit(mesh, [
        [5,y,-16,10,w],[7,y,-30,11,w],[6,y,z+12,10,w],[4,y,z+7,9,w-0.5],
        [1,y,z+2,10,w],[-6,y,z-2,9.5,w],[-16,y,z-3,9,w-0.6],[-22,y,z-3,8,w-1],
        [-27,y,z-2,9,w],[-34,y,z+2,8.6,w-0.5],[-38,y,z+9,8,w-1],
        [-39,y,z+14,6,w-2],[-39,y,z+18,0,0],
      ]);
    }
    if (right) {
      const index = h.userData.index = new THREE.Group();
      index.position.set(0.008,0.025,-0.019);
      h.add(index);
      const pad = g.userData.trigger.position.clone();
      pad.y -= 0.014;
      pad.z -= 0.013;
      pad.sub(h.position).applyQuaternion(h.quaternion.clone().invert()).sub(index.position).multiplyScalar(1000);
      const {x,y,z} = pad, finger = surface(index, materials.glove, side);
      digit(finger, [[0,0,0,10,10],[3,y*0.36,z*0.36,10,10],[4,y*0.62,z*0.62,9,9],
        [2,y*0.75,z*0.76,10,10],[x*0.45,y*0.9,z*0.94,9,9],[x,y,z,8,9],
        [x-9,y-1,z+2,8,8],[x-14,y-2,z+4,6,6],[x-18,y-2,z+6,0,0]]);
      finger.finish();
    }
    // The firing thumb crosses behind the grip. The support thumb runs
    // forward along the frame, above the curled fingers.
    digit(mesh, right ? [
      [1,7,15,15,20],[-6,14,24,17,21],[-16,20,28,16,18],[-26,25,26,14,15],
      [-35,29,20,12,13],[-40,31,12,11,12],[-43,32,3,12,12],[-45,32,-10,11,11],
      [-45,31,-18,8,9],[-45,30,-23,0,0],
    ] : !pistol ? [
      [0,12,6,14,18],[-10,16,1,17,19],[-19,18,-5,16,18],[-29,21,-11,15,16],
      [-36,26,-19,13,14],[-40,32,-22,11,12],[-43,39,-23,12,12],
      [-45,49,-24,11,11],[-45,56,-25,8,8],[-44,61,-26,0,0],
    ] : [
      [0,13,21,14,18],[-4,20,16,17,19],[-6,27,8,15,16],[-6,32,-3,13,14],
      [-5,35,-13,11,12],[-5,37,-19,10,11],[-6,38,-25,11,11],
      [-7,39,-40,10,10],[-8,39,-46,8,8],[-9,39,-51,0,0],
    ], !right && !pistol);
    mesh.finish();
  }
}
