![Blackout Watch: first-person view of the Cascade valley at dusk, with the HUD, compass and an M4A1](docs/screenshot.jpg)

# Blackout Watch — Mission 01: *Timberline Blackout*

**[▶ Play in your browser](https://chrisedwards.github.io/blackout-watch/)** (desktop, keyboard and mouse)

A grounded, semi-tactical first-person shooter set in a Pacific Northwest rainforest at dusk, built with three.js (r187).
Every texture, mesh, tree, weapon and soldier is generated in code at load time. The audio (field recordings, a voiced cast and the score) is generated with ElevenLabs. Procedural synth versions remain as a fallback.

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # production bundle in dist/
```

## What's in Deliverable 01
- **World:** a 400 m × 400 m Cascade valley. It has a carved creek, a rutted logging road, three lanes (Ridge Trail, Creek Bed, Old Logging Road), the Forward Outpost, the Western Lumber Mill with a fuel tanker, a 120 ft comms tower with a blinking aviation beacon, and the Southern Helipad.
- **Rendering:** GPU-generated PBR texture sets (albedo / normal / ORM), a terrain that blends 6 texture layers by height (triplanar rock, rain puddles with ripples), and instanced firs, cedars and snags (two trunk and crown shapes per species). Also wind-driven grass and ferns, height fog plus creek mist, a twilight sky with clouds, stars and lightning, god rays, bloom, ACES grading, rain on the lens, and low-health / suppression post effects.
- **Trees:** each trunk has an irregular lobed cross-section, buttress roots (fluted on cedars) and dead branch stubs. The bark is species-specific: braided Douglas-fir ridges, stringy cedar strips and silver snag wood with checks. It gets parallax occlusion mapping up close, a per-tree UV offset and spiral grain so no two trunks line up, a per-tree tone, and moss that climbs the base and the wet side. Wind follows Crytek's three-level scheme: the whole tree bends from its base at its own slow natural frequency, each branch bobs on its own phase, and the needle tips flutter. Gust fronts roll downwind across the canopy, and shadows use the same motion. The code is `TREE_WIND_GLSL` in `src/render/shared.js`, the bark recipes in `src/render/texgen.js`, and the trunk and bark shader in `src/world/vegetation.js`. In dev, `__dev.tree(i, dist)` frames a tree and `__dev.tex('barkFir')` shows a texture set.
- **Rain on the lens:** a two-pass effect after the build-lens-raindrops technique and BigWings' "Heartfelt". A half-resolution pass builds a procedural water height field. It's kept sparse on purpose: a few runner drops slide in stick-slip jerks and leave a faint wet trail that wipes away the static drops in their path. Static drops land, sit, and shrink as they evaporate. The composite treats each drop as a tiny lens: it flips and defocuses what's behind it, adds a fresnel rim, a specular glint that catches nearby lights, and a caustic crescent. Water builds fast while rain hits the lens (more looking up or sprinting, less under the canopy, none under a roof) and dries slowly, drop by drop (`LENS_FIELD` in `src/render/post.js`).
- **Weather:** Overcast Breeze → Driving Rain → Dense Ridge Fog, cycling every 3–4 minutes. Weather changes visibility, wind, wetness, AI sight and hearing, and bullet drift. The mission scripts it to escalate.
- **Optics:** magnified optics use coated glass. At the hip the lenses read as solid, dark glass with fresnel reflections, a green / magenta coating sheen, internal-element rings and an exit pupil that drifts as your eye moves. They clear only as you aim down sights, so the tube is never see-through (`makeScopeLens` in `src/weapons/models.js`). The LPVO's sight picture follows Call of Duty and Battlefield: the scope stays a normal-size 3D model, and while you aim, everything outside the glass is blurred and dimmed. A soft-edged rim frames the view, and a depth portal keeps the scope's own turrets and body from drawing inside the glass.
- **Gun audio:** the player's shots are layered like AAA shooters build them. The recorded take is the body, re-EQ'd and saturated per weapon. On top of it go a synthesized supersonic crack (an N-wave plus a bright muzzle blast), a pitch-dropping sub punch, a stereo slapback off the treeline and the valley tail. An HDR-style duck dips the rest of the world for a moment (9 dB for the M24), so the shot is loud relative to everything else without clipping. Takes in each gunfire family are loudness-matched, so no variation comes out quieter than the others. The profiles are `SHOT_PROFILES` in `src/audio/audio.js`, and `/dev/audio-lab.html` A/B's layered and raw.
- **Gunplay:** hitscan out to 40 m, then physical projectiles with gravity and wind drift. Tracers, learnable recoil patterns, no bloom while aiming, variable optics (wheel to change zoom), and a 5–8 body-shot time-to-kill.
- **Classes:** Recon, Assault and Support (Light / Medium / Heavy). Loadout weight drives speed, stamina, aim-down-sights speed and footstep volume. Gadgets: smoke, pulse dart, frag, claymore, ammo crate.
- **Armory:** the loadout screen has a weapon inspector modelled on modern shooters' gunsmith screens. Hover any primary or sidearm to see a blueprint of the real in-game model (an edge-detected orthographic elevation, labelled parts, and real published length and barrel dimensions). It also shows stat bars with green / red deltas against the weapon you'd deploy with, a spec sheet (calibre, action, feed, optic, velocity, reload, drop at 200 m, signature), and a shots-to-kill and time-to-kill table by range for body, head and plate-carrier hits. That table is computed from the same damage, falloff and pellet rules the game uses (`src/ui/armory.js`).
- **Health:** finite 100 HP. Med-pouches take 3 s and restore 40 HP. More can be scavenged from fallen enemies and supply crates.
- **AI:** squads move from cover to cover, flank when suppressed, throw grenades and smoke, and react to the weather.
- **Mission:** insertion from a safe overlook → optional tanker sabotage → plant the decryption spike → 60 s hold in a storm (plus a convoy if the tanker survived) → push uphill to the LZ in fog → green smoke → 20 s hold → helicopter extraction. Checkpoints are saved at the hold and at extraction.
- **Briefing:** after you deploy, Overwatch's brief plays over a letterboxed flyover of the valley. Each line gets its own camera move with map labels pinned to the landmarks, the objectives are typed in as she names them, and the camera descends to Wraith's eyes on the overlook. Press Jump to skip. Restarts go straight in, and the radio stays quiet once you have control (`src/mission/briefing.js`).
- **Vehicles:** the reinforcement technical is a 1989–97 Toyota Hilux 4WD regular cab with a long bed, measured off a general-arrangement drawing scaled by its 2,850 mm wheelbase. It has a flat nose with rectangular lamps, a chrome bumper, a bull bar, a roll bar, pressed-steel wheels on lugged tyres and a drop tailgate on its hinge. The fuel tanker is a Kenworth W900 day cab pulling a DOT-406 aluminium tank trailer with rollover rings, a walkway, manhole domes, a valve manifold, reflective tape and UN 1203 / Class 3 placards. Bodies are extruded side profiles, deformed for tumblehome and crown with their normals carried through the deformation. One weathering shader adds panel gaps, a ragged road-mud line that climbs the wheel arches, splatter, dust, rain streaks, rust (the roadside wreck) and charring (the tanker once you blow it). The technical drives on a raycast suspension, like Bullet's btRaycastVehicle: each wheel has a spring, damper and bump stop, and the body pitches, rolls, dives under braking and squats under power. A speed planner slows it for curves and brakes it to a stop, a gearbox drives the engine note and the diesel smoke, and its tyres throw mud in the rain. It waits in the mill yard. If the tanker survives, it drives the logging road to the outpost during the hold with a squad kneeling in the bed. You can shoot them off it, and the survivors vault out over the sides when it stops (`src/world/vehicles.js`, `src/mission/convoy.js`). In dev, `__dev.veh('convoy' | 'tanker' | 'wreck')` frames a vehicle and `__dev.convoy()` sends the technical.
- **Extraction:** Shadow 2-1 is an MH-60M Black Hawk (the 160th SOAR's special-operations variant), modelled on real UH-60 proportions to the UH-60 general-arrangement drawing (8.8 m wheelbase, 16.4 m rotor, low tail cone and tall canted pylon) with its retracted refuelling probe, stacked nose sensor turrets, M134 miniguns and unmarked near-black paint, in a clean extraction fit with no stub wings. It flies a physical approach and flare, turns its open door toward you and lands. Board through either door and you ride out from a cabin seat with free look while the crew chief works the minigun on the tree line, until the fade to the debrief. The model is `src/mission/heliModel.js`, and the flight and boarding are in `src/mission/helicopter.js`.

## Code map
`src/rules` holds rendering-free match data: weapons, classes, damage, timings. It is shared with the future Control / Sabotage modes, and the map's multiplayer metadata lives in `src/world/layout.js`.
The other folders are `world/` (terrain, forest, structures, weather, physics), `render/` (texture generation, sky, post-processing, shared shader patches), `player/`, `weapons/`, `ai/`, `mission/`, `ui/`, `audio/` and `fx/`.

Enemy soldiers are one skinned mesh each: a continuous uniform that bends at every joint, plus bone-rigid kit (helmets / boonies / beanies, balaclava, eyewear, headset, plate carrier, packs, belt, holster, gloves, boots, AK-74). The geometry toolkit is `src/ai/soldierGeo.js`, the asset and loadout pool `src/ai/soldierKit.js`, and the rig, texture-array material and procedural animation (gait with leg IK, kneeling, hands IK'd to the rifle, death with a dropped weapon) `src/ai/soldier.js`. With `npm run dev`, `/dev/soldier-lab.html` shows every loadout under game-like lighting with pose, camera and level-of-detail controls (`?pose=walk&cam=side&i=3&solo=1`).

Reload choreography lives in `src/weapons/reloadAnims.js`. With `npm run dev`, `/dev/reload-lab.html` renders the viewmodel on its own so you can scrub, play or contact-sheet each reload. In its console, `lab.check()` sweeps every weapon for one-frame pops and parts left out of place. The lab is not part of the production build.

## Audio
Sound effects, voices and music are generated with the [ElevenLabs CLI](https://www.npmjs.com/package/@elevenlabs/cli) (`elevenlabs auth login` first) and committed under `public/audio/`:
- **Sound:** 74 sounds with several takes each, so a repeated sound never plays the same take twice running. They cover close and at-range gunfire, valley echo tails, impacts per surface, footsteps per surface, reload foley, explosions and thunder, plus stereo weather and forest beds.
- **Voices:** Overwatch, the Shadow 2-1 pilot (an MH-60M Black Hawk) (keyed up over live rotor noise), Wraith-One, background net chatter, and the hostiles: five voices shouting tactical callouts in 3D, with their own command net heard from their handheld radios.
- **Radio:** a live Web Audio chain in `src/audio/radio.js` (band-limit, saturation, squelch key-up and tail, hiss bed, ducking, lightning static) with subtitles timed to each clip.
- **Score:** title, hold, extraction, debrief and KIA cues.

Every spoken line lives in `src/audio/dialogue.js`. The scripts in `scripts/audio/` re-record only what changed:
```sh
node scripts/audio/sfx.mjs list | record [names…] | drop <name> <take…> | sheet   # brief: sfx-brief.json
node scripts/audio/voices.mjs list | audition [role] | cast <role> <voiceId> | record  # cast: cast.json
node scripts/audio/music.mjs list | record [ids…]                                    # brief: music-brief.json
```
`voices.mjs record` transcribes every take with speech-to-text and re-records any that don't match the script. `sfx.mjs sheet` renders spectrogram contact sheets to `audio-raw/sheets/`. With `npm run dev`, `/dev/audio-lab.html` plays every take, line and track through the game's own engine and radio chain.

Graphics quality (Low / Medium / High / Ultra), FOV, head-bob and shake intensity are under **Settings**.

## Controls
Every action can be rebound under **Controls** (title screen or pause menu). Each action gets a primary and an alternate key, and mouse buttons count too, including the side buttons. Aim, crouch and sprint can each be hold or toggle. There are presets (WASD, ESDF, and a left-handed IJKL layout) and a live keyboard and mouse map that lights up whatever you hover. If you bind a key that's already in use, the two actions swap keys, the menu explains the change, and Undo puts it back. Bindings are physical key positions, so they work on any layout. Key names follow your layout where the browser exposes it, so an AZERTY board shows Z where QWERTY shows W. HUD prompts always show your current keys. Mouse sensitivity and invert Y live here as well. The action list is `src/core/bindings.js`, and the menu is `src/ui/controlsMenu.js`.

## Difficulty
Recruit, Regular and Veteran are picked on the loadout screen (or under **Settings**). They borrow techniques from Halo and The Last of Us:
- **Attack tokens:** only a few hostiles may shoot at you at once (2 / 3 / 5). The rest reposition and rotate in.
- **Warning shots:** a hostile's first bursts after spotting you snap past and kick up dirt beside you (2 / 1 / 0), so you learn where they are before they can hurt you.
- **No fire from the fog:** nobody shoots at you from beyond what the weather lets them see.
- **Death's door:** on Recruit and Regular, a single burst can't take you from 40+ HP to dead. It leaves you on 1 HP to get to cover, and damage taken below 35 HP is cut.
- **Numbers:** squads spawn at 55 % / 80 % / 100 % strength. Recruit has no flankers and fewer grenades, and Recruit and Regular start with extra med-pouches.

The tuning table is `DIFFICULTY` in `src/rules/rules.js`.

## Spawn safety
The insertion overlook is a safe area. No hostile is posted or patrols within 95 m of it, and enemies can't pick you out there until you leave it or open fire. No enemy ever spawns within 38 m of you, or inside your view within 90 m. After a checkpoint restart, nobody fires or throws for 3 s. The tuning lives in `SPAWN_SAFETY` in `src/rules/rules.js`.
