// Orthographic-like side views with hands hidden. Measures actual visible dimensions.
const { buildWeaponModel } = await import('/src/weapons/models.js');
const { WEAPONS } = await import('/src/rules/rules.js');
for (const _ of g.armory.prewarm());
const w = g.weapons,
  T = p.THREE,
  result = [];
w.root.visible = false;
w.rim.position.set(-1, 1, 2);
w.rim.intensity = 5;
w.cam.fov = 14;
w.cam.updateProjectionMatrix();
for (const def of Object.values(WEAPONS).filter((d) => d.slot)) {
  const o = buildWeaponModel(def.model),
    u = o.userData;
  for (const h of [u.leftHand, u.rightHand]) h.visible = h.userData.arm.visible = false;
  for (const r of u.reticle || []) r.visible = false;
  o.rotation.y = Math.PI / 2;
  o.updateMatrixWorld(true);
  const box = new T.Box3();
  o.traverseVisible((m) => {
    if (m.isMesh) box.expandByObject(m, true);
  });
  const s = box.getSize(new V());
  const length = Math.round(s.x * 1000),
    height = Math.round(s.y * 1000);
  if (Math.abs(length - def.dims.oal) > 1) throw Error(def.id + ' profile length ' + length + ' mm');
  result.push([def.id, length, height]);
  o.position.copy(box.getCenter(new V())).multiplyScalar(-1);
  o.position.z = -Math.max(s.x / w.cam.aspect, s.y) * 4.7;
  w.scene.add(o);
  await shot(def.id);
  w.scene.remove(o);
}
return result;
