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
      cp.addEventListener('click', () => { cp.classList.add('hidden'); game.deploy(sel.cls, sel.primary, { briefing: false }); }, { once: true });
    } else game.showTitle();
  })
  .catch(err => {
    console.error(err);
    stepEl.textContent = 'ERROR: ' + err.message;
    stepEl.style.color = '#ff4b3a';
  });

// dev-only console helpers for testing late-mission beats: __dev.lz() jumps to the LZ and pops smoke
if (import.meta.env.DEV) window.__dev = {
  ready: () => new Promise(r => { const f = () => (game.mode === 'title' ? r() : setTimeout(f, 200)); f(); }),
  lz(killFrac = 0.85) {
    document.getElementById('title').classList.add('hidden');
    game.deploy('assault', 'M4A1');
    const m = game.mission, P = game.player; P.hp = 1e6;
    game.ai.enemies.forEach(e => { if (Math.random() < killFrac) e.kill(); });
    P.spawn(-66, 104, 0.6); m.phase = 'lz'; m.setObjectives(); m._popSmoke();
    m.heli.t = m.heli.dur - 0.5;
    return m.heli;
  },
  async door(side = 1) {
    const h = game.mission.heli;
    await new Promise(r => { const f = () => (h.state === 'landed' ? r() : setTimeout(f, 200)); f(); });
    const P = game.player, d = h.doorPos[side];
    P.spawn(d.x + (d.x - h.group.position.x) * 0.6, d.z + (d.z - h.group.position.z) * 0.6, 0);
    P.yaw = Math.atan2(-(d.x - P.pos.x), -(d.z - P.pos.z)); P.pitch = -0.05;
  },
  orbit(az, el, dist, ty = 2, fov = 50) {
    const h = game.mission.heli; let c;
    game.debugView = cam => {
      c = c || cam.clone(); const p = h.group.position;
      c.fov = fov; c.aspect = cam.aspect; c.updateProjectionMatrix();
      c.position.set(p.x + Math.sin(az) * Math.cos(el) * dist, p.y + ty + Math.sin(el) * dist, p.z + Math.cos(az) * Math.cos(el) * dist);
      c.lookAt(p.x, p.y + ty, p.z); c.updateMatrixWorld(); return c;
    };
  },
};
