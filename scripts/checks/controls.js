// Do saved controls survive an update, and do the stance buttons on the pad do what the menu says?
//   npm run -s playtest -- timberline --run scripts/checks/controls.js      (about 10 s)
const { Bindings, PRESETS } = await import('/src/core/bindings.js');
const KEY = 'blackoutwatch.controls', kept = localStorage.getItem(KEY), out = [], bad = [], check = (ok, what) => { if (!ok) bad.push(what); };
const v2 = (o = {}) => ({ ...structuredClone(PRESETS.default.binds), interact: ['KeyE', null], gadget: ['KeyQ', null], ...o });
const load = (v, binds) => { for (const id of ['prone', 'leanLeft', 'leanRight']) if (!(binds[id]?.mine)) delete binds[id]; localStorage.setItem(KEY, JSON.stringify({ v, binds, modes: { crouch: 'hold' } })); return new Bindings(); };
const say = b => ['interact', 'gadget', 'leanLeft', 'leanRight', 'prone'].map(id => `${id} ${b.binds[id][0]}`).join(', ');
const clash = b => { const seen = {}, twice = []; for (const [id, pair] of Object.entries(b.binds)) for (const c of pair) if (c) { if (seen[c] && !(id === 'holdBreath' && seen[c] === 'sprint')) twice.push(`${c}: ${seen[c]}+${id}`); seen[c] ??= id; } return twice; };
for (const [name, v, binds, want] of [
  ['old defaults', 2, v2(), { interact: 'KeyF', gadget: 'KeyT', leanLeft: 'KeyQ', leanRight: 'KeyE', prone: 'KeyZ' }],
  ['oldest defaults', 1, v2({ interact: ['KeyF', null] }), { interact: 'KeyF', gadget: 'KeyT', leanLeft: 'KeyQ', leanRight: 'KeyE' }],
  ['own key on F', 2, v2({ reload: ['KeyF', null] }), { interact: 'KeyE', reload: 'KeyF', leanRight: null }],
  ['own key on Z', 2, v2({ heal: ['KeyZ', null] }), { heal: 'KeyZ', prone: null, interact: 'KeyF' }],
  ['own key on T', 2, v2({ grenade: ['KeyT', null] }), { grenade: 'KeyT', gadget: 'KeyQ', leanLeft: null }],
]) { const b = load(v, binds); check(Object.entries(want).every(([id, c]) => b.binds[id][0] === c), name); check(!clash(b).length, `${name}: ${clash(b)}`); check(b.modes.crouch === 'hold', `${name}: lost a hold/toggle choice`); out.push(`${name}: ${say(b)}`); }
for (const [id, q] of Object.entries(PRESETS)) { const c = clash({ binds: q.binds }), none = Object.entries(q.binds).filter(([a, b]) => !b[0] && a !== 'swapWeapon').map(x => x[0]); check(!c.length && !none.length, `preset ${id}: ${c} ${none}`); }
if (kept === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, kept);

// ---- the pad
const P = g.player; p.clearEnemies();
const press = (b, s) => { p.pad({ ...held, [b]: 1 }); p.step(s); p.pad({ ...held }); p.step(0.1); }; let held = {};
const st = () => P.stance ?? (P.prone ? 'prone' : P.crouch ? 'crouch' : 'stand'), seen = [], expect = (what, want) => { p.step(0.9); seen.push(`${what} → ${st()}`); check(st() === want, `${what}: ${st()}, not ${want}`); };
p.pad({}); p.step(0.2);
press('circle', 0.08); expect('tap circle', 'crouch'); press('circle', 0.08); expect('tap again', 'stand'); press('circle', 0.5); expect('hold circle', 'prone'); press('circle', 0.08); expect('tap from prone', 'crouch'); press('circle', 0.5); expect('hold from crouch', 'prone'); press('cross', 0.08); expect('cross from prone', 'stand');
held = { l2: 1 }; p.pad(held); p.step(0.5);
for (const [b, s] of [['l3', -1], ['r3', 1]]) { press(b, 0.08); p.step(0.5); const l = P.lean; press(b, 0.08); p.step(0.6); seen.push(`aim + ${b} → lean ${l.toFixed(2)}, again → ${P.lean.toFixed(2)}`); check(Math.sign(l) === s && Math.abs(l) > 0.2 && Math.abs(P.lean) < 0.05, `aim + ${b}`); }
p.pad(); out.push(seen.join('\n'));
return '\n' + out.join('\n') + `\n${bad.length ? 'PROBLEMS: ' + bad.join('; ') : 'all checks pass'}`;
