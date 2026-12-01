import './ui/style.css';
import { Game } from './game.js';
import { Bindings, withKeys } from './core/bindings.js';

const TIPS = [
  'Rain masks sprinting footsteps — storms are the Recon archetype\'s best friend.',
  'Beyond 40 meters your rounds become physical projectiles. Lead moving targets and hold into the wind.',
  'There is no health regeneration. Apply a med-pouch with {heal} when you have cover — it takes three seconds.',
  'Shoot out the outpost floodlights to deny enemy sightlines during the hold.',
  'Dense ridge fog compresses sightlines to ~30m. Shotguns and pulse darts shine.',
  'Destroying the fuel tanker at the lumber mill stops the enemy convoy from reinforcing the outpost.',
  'The blinking red beacon on the 120ft comms tower always marks north.',
  'Crouch in ferns and grass to stay concealed. Sprinting makes you easier to spot.',
];

const bar = document.getElementById('loadBar');
const stepEl = document.getElementById('loadStep');
const tipEl = document.getElementById('loadTip');
TIPS.push('Every control can be rebound under Controls: primary and alternate keys, mouse buttons, hold or toggle aim, crouch and sprint.');
tipEl.textContent = withKeys(new Bindings(), TIPS[Math.floor(Math.random() * TIPS.length)]);

const game = new Game(document.getElementById('game'));
window.__game = game;
game.load((k, label) => { bar.style.width = (k * 100).toFixed(0) + '%'; stepEl.textContent = label; })
  .then(() => {
    const auto = sessionStorage.getItem('bw.autodeploy');
    if (auto) {
      sessionStorage.removeItem('bw.autodeploy');
      const sel = JSON.parse(auto);
      game.sel = sel;
      document.getElementById('loading').classList.add('hidden');
      game.mode = 'title';
      const cp = document.getElementById('clickToPlay');
      cp.classList.remove('hidden');
      cp.addEventListener('click', () => { cp.classList.add('hidden'); game.deploy(sel.cls, sel.primary); }, { once: true });
    } else game.showTitle();
  })
  .catch(err => {
    console.error(err);
    stepEl.textContent = 'ERROR: ' + err.message;
    stepEl.style.color = '#ff4b3a';
  });
