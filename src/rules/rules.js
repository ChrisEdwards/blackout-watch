// Core match rules, decoupled from rendering so Control / Sabotage multiplayer modes can reuse them.
// TTK target: 5-8 body shots on a 100 HP soldier, 1-2 headshots.

export const HP_MAX = 100;
export const HITSCAN_RANGE = 40;      // meters; beyond this bullets become physical projectiles
export const GRAVITY = 9.81;

export const WEAPONS = {
  MK18: {
    id: 'MK18', name: 'MK18 CQBR', cal: '5.56 SUPPRESSED', kind: 'rifle', slot: 'primary',
    dims: { oal: 935, barrel: 262 }, // real-world mm (armory schematic)
    desc: "Short-barrelled carbine with a can. It's quiet enough to fight through a rainstorm without giving your position away, and fast to the eye, but it runs out of punch past 100 m.", tags: 'CQB · STEALTH · STORM',
    damage: 19, head: 2.8, limb: 0.8, falloff: [35, 110, 0.72], rpm: 860, modes: ['auto', 'semi'],
    mag: 30, reserve: 150, reload: 2.1, reloadEmpty: 2.55, velocity: 760, suppressed: true,
    recoil: { v: 0.46, h: 0.16, pattern: 'carbine', recover: 0.6 }, hipSpread: 2.2, adsTime: 0.17, zoom: [1.35], optic: 'holo',
    sound: 'carbineSup', tracerEvery: 0, model: 'mk18', weight: 3.0,
  },
  M24: {
    id: 'M24', name: 'M24 SWS', cal: '7.62 NATO', kind: 'sniper', slot: 'primary',
    dims: { oal: 1092, barrel: 610 }, // real-world mm (armory schematic)
    desc: "Bolt-action 7.62 rifle under a 3–6× scope. Two to the body or one to the head. Hold your breath to steady it, then lead movers and hold over past 150 m, because every round is a real projectile.", tags: 'LONG RANGE · OVERWATCH',
    damage: 72, head: 2.5, limb: 0.75, falloff: [150, 400, 0.85], rpm: 46, modes: ['bolt'],
    mag: 5, reserve: 30, reload: 3.4, reloadEmpty: 3.4, velocity: 820, suppressed: false,
    recoil: { v: 3.2, h: 0.4, pattern: 'kick', recover: 0.85 }, hipSpread: 5.5, adsTime: 0.32, zoom: [3, 6], optic: 'scope',
    sound: 'sniper', tracerEvery: 1, model: 'm24', weight: 5.4, holdBreath: true,
  },
  M4A1: {
    id: 'M4A1', name: 'M4A1 Block II', cal: '5.56 NATO', kind: 'rifle', slot: 'primary',
    dims: { oal: 840, barrel: 368 }, // real-world mm (armory schematic)
    desc: "The all-rounder. Controllable full-auto with a 1.6–4× LPVO that flips between treeline brawls and holding the ridge.", tags: 'ALL-ROUND · MID RANGE',
    damage: 18, head: 2.8, limb: 0.8, falloff: [45, 140, 0.75], rpm: 800, modes: ['auto', 'semi'],
    mag: 30, reserve: 180, reload: 2.2, reloadEmpty: 2.7, velocity: 880, suppressed: false,
    recoil: { v: 0.5, h: 0.15, pattern: 'rifle', recover: 0.6 }, hipSpread: 2.4, adsTime: 0.2, zoom: [1.6, 4], optic: 'lpvo',
    sound: 'rifle', tracerEvery: 4, model: 'm4', weight: 3.6,
  },
  M249: {
    id: 'M249', name: 'M249 SAW', cal: '5.56 BELT', kind: 'lmg', slot: 'primary',
    dims: { oal: 1041, barrel: 465 }, // real-world mm (armory schematic)
    desc: "A belt-fed SAW with 100 rounds on the gun. It pins whole squads behind cover and holds the spike site alone, but it's heavy, slow to raise, and a 5-second reload.", tags: 'SUPPRESSION · HOLD',
    damage: 17, head: 2.6, limb: 0.8, falloff: [50, 150, 0.75], rpm: 750, modes: ['auto'],
    mag: 100, reserve: 300, reload: 5.2, reloadEmpty: 5.6, velocity: 880, suppressed: false,
    recoil: { v: 0.42, h: 0.26, pattern: 'lmg', recover: 0.5 }, hipSpread: 3.6, adsTime: 0.34, zoom: [1.45], optic: 'iron',
    sound: 'lmg', tracerEvery: 3, model: 'm249', weight: 7.5, bipod: true,
  },
  BENELLI: {
    id: 'BENELLI', name: 'Benelli M4', cal: '12 GA', kind: 'shotgun', slot: 'primary',
    dims: { oal: 1010, barrel: 470 }, // real-world mm (armory schematic)
    desc: "Semi-auto 12 gauge, nine pellets a shell. Devastating inside 15 m in the ridge fog, useless across the valley, and it reloads shell by shell.", tags: 'CQB · FOG',
    damage: 13, pellets: 9, pelletSpread: 3.6, head: 1.8, limb: 0.85, falloff: [9, 32, 0.15], rpm: 320, modes: ['semi'],
    mag: 7, reserve: 42, reload: 0.5, reloadEmpty: 0.5, perShell: true, velocity: 400, suppressed: false,
    recoil: { v: 2.4, h: 0.5, pattern: 'kick', recover: 0.8 }, hipSpread: 3.0, adsTime: 0.22, zoom: [1.3], optic: 'iron',
    sound: 'shotgun', tracerEvery: 0, model: 'benelli', weight: 3.8,
  },
  G19: {
    id: 'G19', name: 'Glock 19', cal: '9MM', kind: 'pistol', slot: 'secondary',
    dims: { oal: 185, barrel: 102 }, // real-world mm (armory schematic)
    desc: "Compact 9 mm sidearm. Fifteen rounds and the quickest to the eye of anything you carry.", tags: 'COMPACT · QUICK',
    damage: 15, head: 2.6, limb: 0.85, falloff: [20, 60, 0.6], rpm: 480, modes: ['semi'],
    mag: 15, reserve: 60, reload: 1.5, reloadEmpty: 1.8, velocity: 375, suppressed: false,
    recoil: { v: 0.9, h: 0.25, pattern: 'pistol', recover: 0.8 }, hipSpread: 1.6, adsTime: 0.12, zoom: [1.2], optic: 'iron',
    sound: 'pistol', tracerEvery: 0, model: 'pistol', weight: 0.9,
  },
  M17: {
    id: 'M17', name: 'M17 Pistol', cal: '9MM', kind: 'pistol', slot: 'secondary',
    dims: { oal: 203, barrel: 119 }, // real-world mm (armory schematic)
    desc: "Full-size 9 mm sidearm. Seventeen rounds, a touch harder-hitting than the Glock.", tags: 'FULL-SIZE',
    damage: 16, head: 2.6, limb: 0.85, falloff: [20, 60, 0.6], rpm: 460, modes: ['semi'],
    mag: 17, reserve: 68, reload: 1.6, reloadEmpty: 1.9, velocity: 375, suppressed: false,
    recoil: { v: 0.95, h: 0.22, pattern: 'pistol', recover: 0.8 }, hipSpread: 1.6, adsTime: 0.12, zoom: [1.2], optic: 'iron',
    sound: 'pistol', tracerEvery: 0, model: 'pistolTan', weight: 0.9,
  },
  M9A3: {
    id: 'M9A3', name: 'M9A3 Pistol', cal: '9MM', kind: 'pistol', slot: 'secondary',
    dims: { oal: 217, barrel: 125 }, // real-world mm (armory schematic)
    desc: "Steel-framed 9 mm sidearm. Seventeen rounds with the least muzzle climb of the sidearms, though it's a little slower up.", tags: 'STEADY',
    damage: 16, head: 2.6, limb: 0.85, falloff: [20, 60, 0.6], rpm: 440, modes: ['semi'],
    mag: 17, reserve: 68, reload: 1.7, reloadEmpty: 2.0, velocity: 380, suppressed: false,
    recoil: { v: 1.0, h: 0.2, pattern: 'pistol', recover: 0.8 }, hipSpread: 1.7, adsTime: 0.13, zoom: [1.2], optic: 'iron',
    sound: 'pistol', tracerEvery: 0, model: 'm9a3', weight: 1.0,
  },
  // Enemy service rifle (same TTK band as the player's rifles)
  AK: {
    id: 'AK', name: 'Rifle', kind: 'rifle', damage: 12, head: 2.0, limb: 0.8, falloff: [40, 150, 0.7], rpm: 600, velocity: 715, tracerEvery: 3, sound: 'enemyRifle',
  },
};

export const CLASSES = {
  recon: {
    id: 'recon', name: 'RECON', tier: 'LIGHT', primaries: ['MK18', 'M24'], secondary: 'G19',
    gadgets: { smoke: 2, pulse: 2 }, meds: 2, torsoArmor: 0,
    move: { walk: 4.9, sprint: 7.7, crouch: 2.6, crawl: 1.25, stamina: 9.0, staminaRegen: 1.6, footstep: 0.55, ads: 1.12 },
    stats: { speed: 0.95, stealth: 0.95, armor: 0.3, firepower: 0.6 },
    role: 'Flanks unseen during rainstorms, marks targets in low visibility, breaks enemy sightlines.',
  },
  assault: {
    id: 'assault', name: 'ASSAULT', tier: 'MEDIUM', primaries: ['M4A1'], secondary: 'M17',
    gadgets: { frag: 2 }, meds: 3, torsoArmor: 0,
    move: { walk: 4.6, sprint: 7.1, crouch: 2.4, crawl: 1.1, stamina: 7.0, staminaRegen: 1.3, footstep: 0.8, ads: 1.0 },
    stats: { speed: 0.72, stealth: 0.6, armor: 0.55, firepower: 0.75 },
    role: 'Versatile frontline fighter built for sustained pushes and clearing fortified bunkers.',
  },
  support: {
    id: 'support', name: 'SUPPORT', tier: 'HEAVY', primaries: ['M249', 'BENELLI'], secondary: 'M9A3',
    gadgets: { claymore: 1, ammoCrate: 1 }, meds: 2, torsoArmor: 0.15,
    move: { walk: 4.15, sprint: 6.2, crouch: 2.1, crawl: 0.9, stamina: 5.5, staminaRegen: 1.0, footstep: 1.15, ads: 0.82 },
    stats: { speed: 0.45, stealth: 0.3, armor: 0.9, firepower: 0.95 },
    role: 'Anchors choke points, suppresses cover, and locks down tight forest trails.',
  },
};

export const MED = { heal: 40, time: 3.0 };

// Pure damage function (shared by player & AI).
export function computeDamage(weapon, zone, distance, targetArmor = 0) {
  const [f0, f1, minK] = weapon.falloff || [40, 120, 0.7];
  const t = Math.min(1, Math.max(0, (distance - f0) / (f1 - f0)));
  let dmg = weapon.damage * (1 - t * (1 - minK));
  if (zone === 'head') dmg *= weapon.head ?? 2;
  else if (zone === 'limb') dmg *= weapon.limb ?? 0.8;
  else if (zone === 'torso') dmg *= 1 - targetArmor;
  return dmg;
}

// Deterministic, learnable recoil patterns (degrees). index = shot number in burst.
export function recoilKick(weapon, index) {
  const r = weapon.recoil;
  const i = index;
  let v = r.v, h = 0;
  switch (r.pattern) {
    case 'carbine': h = Math.sin(i * 0.55) * 0.6 + (i > 8 ? 0.35 : 0.1); v *= i < 4 ? 1.15 : 0.9; break;
    case 'rifle': h = (i < 6 ? 0.25 : -0.45) + Math.sin(i * 0.8) * 0.35; v *= i < 3 ? 1.2 : 0.95; break;
    case 'lmg': h = Math.sin(i * 0.33) * 0.9; v *= i < 5 ? 1.3 : 0.7; break;
    case 'pistol': h = (i % 2 ? 0.4 : -0.3); break;
    case 'kick': h = 0.3; break;
    default: h = 0;
  }
  return { v, h: h * r.h * 3 };
}

// Enemy tuning per difficulty. The ids stay easy / normal / hard (saved settings); players see the labels.
// acc: enemy aim accuracy, dmg: damage to the player, react: delay before a hostile opens up, vis: sight range,
// alert: how fast they notice you, cd: pause between bursts, count: share of each squad that spawns,
// attackers: how many hostiles may shoot at you at once (the rest reposition and wait their turn),
// warn: bursts a hostile deliberately misses after first spotting you (the "warning shots" that say where
// they are), range: furthest they'll fire at you (never further than the weather lets them see),
// flank: whether squads send flankers, nade: grenade appetite, mercy: damage cut while you're below 35 HP,
// gate: one burst can't take you from healthy (40+) to dead, you're left on 1 HP instead, meds: extra med-pouches.
export const DIFFICULTY = {
  easy: {
    label: 'Recruit', blurb: 'Fewer, slower hostiles. Two shoot at a time, they warn before they hit, and a burst can\'t drop you from healthy.',
    acc: 0.75, dmg: 0.5, react: 2.0, vis: 0.75, alert: 0.6, cd: 1.6, count: 0.55, attackers: 2, warn: 2, range: 55, flank: false, nade: 0.3, mercy: 0.5, gate: true, meds: 2,
  },
  normal: {
    label: 'Regular', blurb: 'The intended fight. Squads flank and push, but only three hostiles engage you at once.',
    acc: 0.8, dmg: 0.75, react: 1.35, vis: 0.9, alert: 0.85, cd: 1.2, count: 0.8, attackers: 3, warn: 1, range: 80, flank: true, nade: 0.7, mercy: 0.3, gate: true, meds: 1,
  },
  hard: {
    label: 'Veteran', blurb: 'Full squads, sharp aim, no warning shots and no safety net.',
    acc: 1.15, dmg: 1.1, react: 0.85, vis: 1.05, alert: 1.15, cd: 0.9, count: 1, attackers: 5, warn: 0, range: 110, flank: true, nade: 1, mercy: 0, gate: false, meds: 0,
  },
};
export const difficultyOf = settings => DIFFICULTY[settings && settings.difficulty] || DIFFICULTY.normal;

// Hold-phase / match timing constants (shared with future modes).
// Spawn fairness. The player starts in a safe area: no hostile posts or patrols within
// `insertionClear` of the insertion point, and while the player stays within `safeRadius` enemies
// can't make them out (senses x`safeSight`) unless they fire. No hostile ever spawns close by or in view.
export const SPAWN_SAFETY = {
  insertionClear: 95,  // m: no patrol post or waypoint this close to the insertion point
  safeRadius: 60,      // m: the safe area around the insertion point
  safeSight: 0.2,      // enemy sight / hearing multiplier inside it (150 m sight → 30 m, short of every patrol)
  safeFade: 4,         // s: after leaving or firing, enemy senses come back over this long
  minSpawnDist: 38,    // m: a hostile never spawns closer than this to the player
  viewSpawnDist: 90,   // m: ...nor inside the player's view with clear line of sight within this range
  respawnShield: 3,    // s: after a checkpoint restart, nobody shoots or throws for this long
};

export const MATCH = {
  holdDuration: 60,
  extractionHold: 20,
  weatherCycle: [180, 240],
  mp: { players: 12, control: { capture: 12, ticket: 200 }, sabotage: { plant: 4, fuse: 45 } },
};
