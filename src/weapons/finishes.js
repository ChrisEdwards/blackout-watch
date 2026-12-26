import * as THREE from 'three';

// One print plate for every gun. Index lines, rack numbers and proof marks
// stay sharp at inspection distance without putting the type in geometry.
const labels = [
  '19   Gen5     9×19',
  'M17    9mm NATO',
  'M9A3    CAL. 9 PARA',
  '5.56 MM    C35192',
  'MK 18   MOD 1',
  'M4A1    5.56',
  'M24   7.62 NATO',
  'M249    5.56 MM',
  'M4   12 GA  3″',
  'SAFE    SEMI    AUTO',
  '◀   DOWN   ▶',
  '−    NV    +',
  '1   2   3   4   5   6',
  '0  Ⅰ  2  Ⅰ  4  Ⅰ  6',
  '▲   FOCUS   ▼',
  'T12   T10   T8   T6',
  'A  037194',
  '07',
  '9×19',
  'U P   ↻',
  '100   5.56',
  '7.62',
  '12 GA',
  'R  0415',
];
export function engraving() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1024;
  const c = cv.getContext('2d');
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#c6c5ae';
  c.font = 'bold 48px monospace';
  labels.forEach((s, i) => c.fillText(s, (i % 2) * 512 + 256, Math.floor(i / 2) * 80 + 40, 480));
  // Fine breaks in transfer ink.
  for (let i = 0; i < 14000; i++) c.clearRect((i * 297.631) % 1024, (i * i * 3.17) % 1024, 1.5, 2);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.64, transparent: true, opacity: 0.78, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
}
export function stamp(index, w, h) {
  const g = new THREE.PlaneGeometry(w, h),
    uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ((index % 2) + uv.getX(i)) / 2, 1 - (Math.floor(index / 2) * 80 + 73 - 66 * uv.getY(i)) / 1024);
  return g;
}

// Planar UVs at constant physical scale on machined flats, including the ends
// of extrusions. Keep the continuous cylindrical unwrap for round components.
export function finishUV(g, pitch) {
  const { position: p, uv } = g.attributes;
  const a = new THREE.Vector3(),
    b = a.clone(),
    n = a.clone();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1).sub(a);
    n.fromBufferAttribute(p, i + 2)
      .sub(a)
      .cross(b);
    const x = Math.abs(n.x),
      y = Math.abs(n.y),
      z = Math.abs(n.z);
    for (let j = i; j < i + 3; j++) uv.setXY(j, (x > y && x > z ? p.getZ(j) : p.getX(j)) / pitch, (y > x && y > z ? p.getZ(j) : p.getY(j)) / pitch);
  }
}

// Wear catches a fraction of the bevel, never the whole outline. Measure curvature
// before normal mapping so the grain itself doesn't turn into exposed metal.
export function wornFinish(material) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `
      #include <roughnessmap_fragment>
      float pixel = max(length(fwidth(vViewPosition)), 0.00001);
      float curve = length(fwidth(normalize(vNormal))) / pixel;
      float exposed = smoothstep(135., 520., curve) * (1. - smoothstep(.0015, .0045, pixel));
      float chips = smoothstep(.49,.67,texture2D(map,vMapUv * .41).g * 3.6 +
                                        texture2D(map,vMapUv * 1.8).r * 2.3 + .34);
      float polish = exposed * chips;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.32,.30,.265), polish * .56);
      roughnessFactor = mix(roughnessFactor, .43, polish);
    `,
    );
  };
}
