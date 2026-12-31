// The mission list. Each level is a descriptor (world, weather, script, briefing, strings) loaded on demand; the
// engine in src/game.js knows nothing about any particular place. Switching missions reloads the page, the same way
// a full restart does, so no level ever has to tear down another's world.
export const LEVELS = {
  timberline: {
    num: '01', name: 'TIMBERLINE BLACKOUT', place: 'CASCADE MOUNTAINS · DUSK',
    tips: [
      'Rain masks sprinting footsteps — storms are the Recon archetype\'s best friend.',
      'Shoot out the outpost floodlights to deny enemy sightlines during the hold.',
      'Dense ridge fog compresses sightlines to ~30m. Shotguns and pulse darts shine.',
      'Destroying the fuel tanker at the lumber mill stops the enemy convoy from reinforcing the outpost.',
      'The blinking red beacon on the 120ft comms tower always marks north.',
      'Crouch in ferns and grass to stay concealed. Sprinting makes you easier to spot.',
    ],
    load: () => import('./timberline/index.js'),
  },
  drysea: {
    num: '02', name: 'DEAD WATER', place: 'KARASU BASIN · SANDSTORM WARNING',
    tips: [
      'The storm wall is real. It closes in for as long as you take to reach the freighter.',
      'The shipping channel is three metres deep. Stay in it and most rifles on the seabed can\'t see you.',
      'There are two ways aboard: through the break in the hull, or up the sand drift to the main deck.',
      'Destroy the dust radar and Shadow 2-1 comes in sixteen seconds sooner, with no gun truck behind you.',
      'In the storm nobody can see past thirty metres. That includes them.',
      'Lost? Channel buoys are lit red on one side, green on the other. The lighthouse is home.',
      'Work lamps below decks can be shot out.',
    ],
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
