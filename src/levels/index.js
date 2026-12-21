// The mission list. Each level is a descriptor (world, weather, script, briefing, strings) loaded on demand; the
// engine in src/game.js knows nothing about any particular place. Switching missions reloads the page, the same way
// a full restart does, so no level ever has to tear down another's world.
export const LEVELS = {
  timberline: {
    num: '01', name: 'TIMBERLINE BLACKOUT', place: 'CASCADE MOUNTAINS · DUSK',
    load: () => import('./timberline/index.js'),
  },
  drysea: {
    num: '02', name: 'DEAD WATER', place: 'KARASU BASIN · SANDSTORM WARNING',
    load: () => import('./drysea/index.js'),
  },
};
const KEY = 'bw.level';

/** ?level=drysea (or ?mission=2) wins, then the last mission picked, then Mission 01 */
export function currentLevelId() {
  const q = new URLSearchParams(location.search);
  const byNum = Object.keys(LEVELS).find(id => +LEVELS[id].num === +q.get('mission'));
  let saved = null; try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  return [q.get('level'), byNum, saved].find(id => id && LEVELS[id]) ?? 'timberline';
}

export function switchLevel(id) {
  if (!LEVELS[id]) return;
  try { localStorage.setItem(KEY, id); } catch { /* storage blocked: the URL still carries it */ }
  const u = new URL(location.href);
  u.searchParams.delete('mission'); u.searchParams.set('level', id);
  location.href = u.href;
}
