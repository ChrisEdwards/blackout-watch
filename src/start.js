// The page's first script: the loading screen, up before the game has been fetched. Then the game, with every byte counted. Keep three.js
// and the levels out of here: this file is what a visitor waits for with nothing to look at. (After cryo-break's src/start.ts.)
import './ui/style.css';
import { Bindings, withKeys } from './core/bindings.js';
import { LEVELS, currentLevelId, switchLevel } from './levels/index.js';
import { Downloads, fileList } from './boot/downloads.js';
import { LoadingScreen } from './boot/screen.js';

// tips that hold in any mission; each level adds its own (src/levels/index.js)
const TIPS = [
  'Beyond 40 meters your rounds become physical projectiles. Lead moving targets and hold into the wind.',
  'There is no health regeneration. Apply a med-pouch with {heal} when you have cover — it takes three seconds.',
  'Prefer a controller? Plug it in or pair it, then press any button.',
  'Every key can be rebound under Controls: primary and alternate keys, mouse buttons, hold or toggle aim, crouch and sprint.',
];

const levelId = currentLevelId(), meta = LEVELS[levelId];
const paint = o => { for (const [k, v] of Object.entries(o)) for (const el of document.querySelectorAll(`[data-lvl="${k}"]`)) el.textContent = v; };
paint({ line: `MISSION ${meta.num} · ${meta.name}`, title: `MISSION ${meta.num} — ${meta.name}`, place: `DELIVERABLE ${meta.num} · ${meta.place}` });
document.title = `Blackout Watch — ${meta.name}`;
document.body.dataset.level = levelId;
const picker = document.getElementById('missions');
picker.innerHTML = '<div class="lbl">SELECT MISSION</div>' + Object.entries(LEVELS).map(([id, l]) => `<button data-level="${id}" class="${id === levelId ? 'on' : ''}"><i>${l.num}</i><b>${l.name}</b><span>${l.place}</span></button>`).join('');
picker.addEventListener('click', e => { const id = e.target.closest('button')?.dataset.level; if (id && id !== levelId) switchLevel(id); });

const manual = import.meta.env.DEV && new URLSearchParams(location.search).has('playtest'); // no recordings: see src/main.js
const tips = [...TIPS, ...meta.tips], screen = new LoadingScreen();
const progress = screen.begin({ id: levelId, kicker: `MISSION ${meta.num} · ${meta.place}`, name: meta.name, blurb: '', tip: withKeys(new Bindings(), tips[Math.floor(Math.random() * tips.length)]) },
  ['download', 'engine', 'surfaces', 'world', 'sound', 'teams', 'shaders', 'frame']);

try {
  const files = new Downloads(fileList(), levelId, (n, of, file) => progress.count('download', n, of, file), { media: !manual });
  await files.fetchCode();
  progress.count('engine', 0, 3);
  const { boot } = await import('./main.js');
  progress.count('engine', 1, 3);
  await boot(screen, meta, files.media, manual);
} catch (e) {
  console.error(e);
  screen.fail(`The game could not start: ${e.message}. Reload the page to try again.`);
}
