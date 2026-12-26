# Handoff: soldier overhaul (2026-12-02)

Local working note, not committed. Short version is also in project memory (`project-soldier-overhaul`).

## Goal
The user says the enemy soldiers don't look real and the animation is very poor. They want lifelike, fluid movement using best-of-breed game practice, done "REALLY WELL".

## Plan (motion first, agreed)
1. **Lock the skeleton. DONE**: commit `2410d82`, pushed, Pages deploy succeeded.
2. **Retarget clips** to it with an offline script, pack into one compact file. Next.
3. **Motion system on the current soldier**: AI acceleration and turning, clip playback, motion matching, inertialization, rifle aim and hand IK, directional hits, ragdoll deaths.
4. **Show the user** old vs new in the Soldier Lab. If not clearly better, stop and rethink.
5. **Fill motion gaps** with Kimodo (reloads, cover, throws, probably most rifle clips).
6. **New body** in Blender (MPFB base), skinned to the skeleton, real fingers, GLB.
7. **Gear** as separate bone-attached pieces, so loadouts survive.
8. **Finish**: finger grip, shoulder and wrist deformation, LODs, performance.

First slice: one rifleman with idle, walk, run, start/stop, aim, one death.

## Decisions
- User OK'd shipping GLB and animation files (ends "everything generated in code").
- Start at $0. Paid AI meshes only if that isn't good enough.
- Public repo and browser delivery expose raw files: use CC0, CC BY or self-generated assets only.
- Steps 1 to 4 are the first deliverable. The user asked for the step 1 push explicitly.

## Step 1: what exists
- `src/ai/skeleton.js`: 61 bones (was 24), Winter ratios for a 1.80 m man, hips y 1.024 (`HIP_Y`). Exports `SKEL, BONE_INDEX, BIND, HIP_Y, LIMB, refit`.
- Conventions: metres, y up, facing -z, arms-down rest pose, every bone identity rotation (local axes = model axes), so clips retarget as world-space rotations. A mesh may be modelled in another pose (A-pose) with its own inverse binds.
- Spine is `spine, spine2, chest`. Leaf twist bones `uArmTw*, fArmTw*, thighTw*` are not driven yet. Fingers are 3 bones each (`thumb1R`..`pinky3L`); the current gloves don't use them. `rifle` hangs off `root` and is the weapon socket. Names use an `R`/`L` suffix.
- `soldierKit.js` still sculpts on the old joints (`MESH_BIND`), then `refit()` moves vertices onto the new skeleton.
- `soldier.js`: kneel and death constants adjusted. Soldier Lab has a "bones" overlay (`?bones=1`).
- Checked: build passes; in-game deploy gave 19 enemies, one inspected with 61 bones and sensible hitboxes; lab idle, aim, kneel, run, walk (low-detail) and death looked at. In-game frame rate not measured.

## Step 3: committed 741f204, pushed. User: "better, not great".
- Approved approach: clips drive legs and hips, upper body and hands aimed at the rifle in code; motion matching later.
- `soldier.js` `_reachRifle()`: support shoulder rolls forward, then rifle tucks in. Hand gap now 0.0 mm in all 9 poses measured (was up to 101).
- `ai.js`: limited acceleration (4 walk, 5.5 run, 7 braking m/s2), braking into cover, critically damped turning capped at 4.5 rad/s with one turn command per frame (`faceYaw`). Enemies face you about 0.1-0.3 s later than before. In game, 20 s stepped, 19 enemies: max accel 7, max turn 4.5, 0 NaN, 26 shots, 6 in cover.
- `src/ai/ragdoll.js`: position-based ragdoll for deaths (bullet direction, terrain, sleeps). Headless: 16 cases settle 1.6-3.3 s, start jump <=1.1 mm, no NaN. Viewed in lab. `soldier.js` `hit()`: sprung directional flinch (not viewed yet). `die()` takes { zone, power, vx, vz }.
- Lab: "old / new pairs" (`?compare=1`), `hit` pose; `new SoldierModel(tex, { motion: 'old' })` keeps the old motion.
- `scripts/anim/bvh.mjs`: BVH reader for retarget.mjs (untested on a real file).
- 100STYLE downloaded and checked (scratchpad `style100/`, size exact). Style "Swat" = rifle stance raid, all directions; copied to git-ignored `anim-raw/100style/`. Baked `public/anim/loco.bin` (2.2 MB, `scripts/anim/loco.json`: facing = head, groundFromClip).
- `src/ai/locomotion.js`: motion matching (14474 rows, 27 features, 41 ms build), inertialization, ball-of-foot locking. Headless: locked-foot slip 0.000 in all 9 cases; lock breaks only in the diagonal (8); hand gap 0; 20 soldiers 0.44 ms/frame vs 0.27 old. Diagonal and 2.2 m/s switch clips about every 0.4 s.
- User feedback fixed: (1) leg shooting out = a footprint left behind by the lab's 5 m teleport; lock now moves with a teleport (0 pops in 84 runs). (2)-(4) run -> jog at user's request: AI fast move 4.4 -> 3.2 m/s (2.8 suppressed). Jog = UAL jog, stride 0.6, bounce 0.4, foot lift 0.5, cycle retimed (`even: 0.6` in loco.json) to remove the held extremes (speed ratio 10 -> 3.6), travel derived from planted-foot speed. 3.2 m/s: 2.55 steps/s, 1.26 m steps, 41% airborne, ankle peak 0.31 m. Jog torso: chest twist cut to 30% (TWIST), pelvis counter-rotates (PELVIS 0.3): 18 deg each way, correlation -1.0; hip bob 6.4 cm (BOUNCE 0.25). Still airborne ~49% by a strict toe test (clip property). Checked against a user-pasted run-cycle checklist; CMU licence there is overstated (no resale of data, even converted), AMASS is non-commercial. Tried and dropped: Rushed/Angry captured runs (too fast, slip), pulling feet to ground (slip). 
- In game: 19 enemies, 40 s, no NaN, they take cover and fire; bodies settle within 0.45 m of ground; 60 fps in a 3 s sample.
- Step 4: user judged it better, not great. Weakest: the jog (stylized source, ~49% airborne). Next candidates: Kimodo for a real jog, reloads, cover, throws; step 6 body.
- `wantX/wantZ` passed from ai.js. Credit in README and `public/anim/CREDITS.txt` (CC BY requires it).
- Clip sources: 100STYLE is best (CC BY 4.0; strafe, backward, run, transitions, idles; no rifle, reload, deaths). Retargeted copy at theorangeduck.com (Geno mesh is non-commercial, animation is CC BY). User approved 100STYLE.zip (zenodo, 1.47 GB); downloading to scratchpad `style100/`. Kevin Iglesias packs ruled out (licence bars extractable files); mcsteeg $5 (no-redistribute-as-own). CMU: allowed in products, no resale even converted. Cologne: CC BY 4.0, clip list unseen.

## Step 2: baked (committed 57e61f1, pushed)
- `scripts/anim/glb.mjs` (GLB reader), `scripts/anim/retarget.mjs` (`list <file.glb>`, `bake <config.json>`), `src/ai/clips.js` (pack, parse, sample; not yet used by the game).
- Ground-truth test passed (scratchpad `retarget/truth.mjs`): soldier walk/strafe/aim/run put on a T-pose, +z, cm, random-axis rig, retargeted back: worst 0.01 deg, 0.07 mm relative to the hips; recovered in-place speeds 1.43/1.45, 2.17/2.2, 4.35/4.4 m/s.
- User approved the download; both zips (licence files say CC0) unpacked in scratchpad `ual/`, the two `_RM.glb` (root motion) files copied to git-ignored `anim-raw/`.
- `scripts/anim/clips.json` baked 20 clips, 374 kB, to `public/anim/soldier.bin`. Lab has a clip picker (`?clip=walk`), raw playback, rifle hidden.
- Ground is set by the ankle (a toe reference floated the feet 39 mm). Idle/walk ankle and toe heights match rest; loop seams at most 2.3 mm. Viewed in lab: walk, jog, crouchWalk, death, idle; the others not viewed.
- Speeds: walk 1.04 m/s, jog 5.71, sprint 8.79, crouchWalk 0.80. Known oddities: jump clips put toes 62 mm below ground (airborne pose), crouch is very hunched.
- The free packs have NO rifle, strafe, backward, turn, start or stop clips: too little for motion matching. Rifle poses need IK over these or Kimodo. No foot-contact data stored yet.
- Still untested: game integration.

## Numbers (headless, before -> after)
- Worst hand gap to rifle: idle 119 -> 93 mm, walk 127 -> 102, aim 37 -> 11, strafe 71 -> 46, kneel 70 -> 44, crouch-walk 79 -> 53, run 0 -> 0.
- Animate 20 soldiers: 0.150 -> 0.261 ms/frame.
- Script: `/private/tmp/claude-501/-Users-chrisedwards-projects-oss-blackout-watch/aae35145-dfb2-44de-a45e-dccf7ea5d410/scratchpad/skelcheck.mjs` (temporary; run with `node`).

## Known faults
- Hand gap above (step 3).
- `ai.js` velocity is simply eased (about line 653), so bodies glide.
- `die(dirX, dirZ)` ignores direction beyond front/back; death ignores terrain. `animate()` has no reload or throw input.
- Existing visual flaws, replaced by the new body: boot lace hooks float about 2 cm; tiled cloth textures; tube limbs.
- Near soldiers are 45-50k triangles, far ones 12-15k, so polygon count is not the problem. My targets: 30-40k near, 10k far.

## Research
- **Quaternius UAL 1 and 2**: CC0. Free tier 45 and 42 clips. Pages name no rifle, strafe, crouch or reload clip; the free list for pack 1 is not published. Full packs are paid ($9.99+ / $14.99+).
- **100STYLE**: CC BY 4.0, locomotion only as far as found, needs credit.
- **Kimodo (NVIDIA)**: code Apache-2.0; most checkpoints "NVIDIA Open Model" (terms not read), SMPL-X one is R&D only. 77-joint SOMA skeleton, NPZ output, constraints for poses, paths, hands and feet. Unofficial Mac ports, untested; one user reports about 24 GB. Needs the user's Meta Llama 3 approval on Hugging Face. Machine: M4 Max, 64 GB.
- **Ruled out**: LAFAN1 (CC BY-NC-ND), ai4anim-webgpu (CC BY-NC), Epic Game Animation Sample (listed Unreal-only), MoCap Online (files must not be extractable), Mixamo (forum accounts bar sharing raw files; Adobe's page not read), MetaHuman (public-repo terms unclear; faces are masked anyway).
- **BONES-SEED**: no redistribution and gated; commercial use only for academic or under-$1M startups.
- **Body and gear**: MPFB output reported CC0. TRELLIS.2 reported MIT but sources want a 24 GB NVIDIA GPU. Paid Tripo/Meshy roughly 600 Fil credits for one body and eight gear pieces before retries (my estimate from skill prices; dollar price unknown).
- **Technique**: motion matching (Clavet, GDC 2016); inertialization (Bollo, GDC 2018); dead blending and clamped adjustment, foot locking last (theorangeduck.com). No mature three.js motion-matching library found, so write our own.
- **mengto-skills**: `game-dev-character-model` reports 310k and 150k triangles look identical; `image-to-rigged-character`, `image-to-3d-character`, `build-rigged-game-assets`. Generating body and gear separately keeps loadouts.

## Not installed
Blender. No physics library in `package.json` (ragdoll needs one or custom code).

## Repo state
`main` at `2410d82`. Uncommitted: `TODO.md` (the user's edits) and this file. The earlier Pages failure was "Multiple artifacts named github-pages"; the latest deploy succeeded and the workflow wasn't changed. Dev server for checks: `npm run dev -- --port 5199 --strictPort`; stop it after.
