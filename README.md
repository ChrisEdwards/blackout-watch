![Blackout Watch: first-person view of the Cascade valley at dusk, with the HUD, compass and an M4A1](docs/screenshot.jpg)

# Blackout Watch — Mission 01: *Timberline Blackout*

**[▶ Play in your browser](https://chrisedwards.github.io/blackout-watch/)** (desktop, keyboard and mouse)

A grounded, semi-tactical first-person shooter set in a Pacific Northwest rainforest at dusk, built with three.js (r187).
There are no external art or audio assets: every texture, mesh, tree, weapon, soldier and sound is generated in code at load time.

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # production bundle in dist/
```

## What's in Deliverable 01
- **World:** a 400 m × 400 m Cascade valley. It has a carved creek, a rutted logging road, three lanes (Ridge Trail, Creek Bed, Old Logging Road), the Forward Outpost, the Western Lumber Mill with a fuel tanker, a 120 ft comms tower with a blinking aviation beacon, and the Southern Helipad.
- **Rendering:** GPU-generated PBR texture sets (albedo / normal / ORM), a terrain that blends 6 texture layers by height (triplanar rock, rain puddles with ripples), and wind-synced instanced firs and cedars whose shadows sway with them. Also wind-driven grass and ferns, height fog plus creek mist, a twilight sky with clouds, stars and lightning, god rays, bloom, ACES grading, rain on the lens, and low-health / suppression post effects.
- **Weather:** Overcast Breeze → Driving Rain → Dense Ridge Fog, cycling every 3–4 minutes. Weather changes visibility, wind, wetness, AI sight and hearing, and bullet drift. The mission scripts it to escalate.
- **Gunplay:** hitscan out to 40 m, then physical projectiles with gravity and wind drift. Tracers, learnable recoil patterns, no bloom while aiming, variable optics (wheel to change zoom), and a 5–8 body-shot time-to-kill.
- **Classes:** Recon, Assault and Support (Light / Medium / Heavy). Loadout weight drives speed, stamina, aim-down-sights speed and footstep volume. Gadgets: smoke, pulse dart, frag, claymore, ammo crate.
- **Health:** finite 100 HP. Med-pouches take 3 s and restore 40 HP. More can be scavenged from fallen enemies and supply crates.
- **AI:** squads move from cover to cover, flank when suppressed, throw grenades and smoke, and react to the weather.
- **Mission:** insertion → optional tanker sabotage → plant the decryption spike → 60 s hold in a storm (plus a convoy if the tanker survived) → push uphill to the LZ in fog → green smoke → 20 s hold → helicopter extraction. Checkpoints are saved at the hold and at extraction.

## Code map
`src/rules` holds rendering-free match data: weapons, classes, damage, timings. It is shared with the future Control / Sabotage modes, and the map's multiplayer metadata lives in `src/world/layout.js`.
The other folders are `world/` (terrain, forest, structures, weather, physics), `render/` (texture generation, sky, post-processing, shared shader patches), `player/`, `weapons/`, `ai/`, `mission/`, `ui/`, `audio/` and `fx/`.

Reload choreography lives in `src/weapons/reloadAnims.js`. With `npm run dev`, `/dev/reload-lab.html` renders the viewmodel on its own so you can scrub, play or contact-sheet each reload. In its console, `lab.check()` sweeps every weapon for one-frame pops and parts left out of place. The lab is not part of the production build.

Graphics quality (Low / Medium / High / Ultra), FOV, sensitivity, head-bob and shake intensity are under **Settings**.
