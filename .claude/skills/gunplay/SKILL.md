---
name: gunplay
description: Hitboxes, headshots, aim assist, weapon sights and first-person gun models in this game, and how to prove they match the picture. Use when shots register wrong, when changing a soldier's body, headgear, pack, pose or hitboxes, or when building or fixing a weapon model, its sights or its aiming pose.
---

# Shots land where the picture says

## Hit zones
Shapes: `hitboxes()` in `src/ai/soldier.js`. Rule: `hitZone()` in `src/weapons/ballistics.js`.

- **Fit shapes to the drawn mesh, per headgear.** Ellipsoids on the head bone, a capsule per limb bone (a shoulder-to-hand capsule
  misses a bent elbow), the torso stopping at the collar, packs on their own. Old fault: the chest capsule's round cap reached
  the middle of the face. A capsule ends at its point *plus its radius*.
- **True shapes decide first; forgiveness only for shots that hit nothing.** Padding every box by a ratio makes the big torso
  swallow the head: at the default aim assist only 48% of visible head counted. Grow all boxes by the same few mm at a time and
  take the first one touched. Steering near misses, not enlarging boxes, is also how Witchfire describes its bullet magnetism.
- Ties: the head beats an arm in front of the face, and beats the torso unless the bullet meets the torso 17 cm earlier.
- Players shoot at the pose last drawn. The player fires before the AI moves in the frame, so the bones are already right.

New headgear, pack or body shape: add it to `HEAD_HIT` / `PACK_HIT`, then run

```sh
npm run -s playtest -- timberline --size 1300x870 --timeout 400 --out playtest-out/shooting --run scripts/checks/headshots.js
```

About a minute. It prints shares per pose, view and kit, fires real rounds at 5, 20 and 50 m, and saves a colour map: red = head
that isn't a headshot, magenta = headshot over nothing, yellow = body counted as head, blue = body no bullet hits. Fix from the
map, not by guessing numbers. Bar: 98% of visible head, p99 false margin under 4 cm without assist. Now: 98.1% and 3.2 cm.

Run `--run scripts/checks/ground-shots.js` for downward shots across the 40 m handoff. Carry distance into aim assist on
each projectile segment. Follow gloves and boots past wrists and ankles (`soldierKit.js`): 47 misses in 432 shots became 0.
The whole-body mask missed 7.3% before and 3.1% after without assist. Check that cover still stops rounds at 20 and 85 m.

## Sights
- `ud.sight` is the point the aiming pose puts on the screen centre: the tip of the front post, level with the rear notch. Rounds
  leave along the screen centre, so anything that moves an aiming gun and not the view (breathing did) makes the sights lie.
- Iron sights need a real gap: the notch must look about 1.7x as wide as the post from the eye. A solid rear block hides the target.
- Pistols are held further out than rifles (`eyeRelief` in `weapons.js`), or the back of the slide fills the view.
- Keep sight lamps near 1 in Timberline. Above 1.5 they bloom into blobs. The G19 uses a white U and dot.
- Put everything on the slide, sights included, in `ud.bolt`; firing, slide lock and reload move that group.

```sh
npm run -s playtest -- drysea --sheet --size 640x400 --out playtest-out/shooting --run scripts/checks/sights.js
```

Change `CLS`, `PRIMARY`, `SIDEARM` at its top for another gun. Judge shape in `drysea` (daylight) and the lamps in `timberline`.

## Models (`src/weapons/models.js`)
- Check the whole outline against the [manufacturer profile](https://eu.glock.com/en/Products/Pistols/G19-Gen5). A correct slide width hid a 247 × 188 mm G19. With hands hidden and the magazine seated it now measures 185 × 128 mm.
- Use `kit` in millimetres, one per moving assembly. Its `side` compensates bevel growth. `finishUV` projects flats at constant scale and leaves turned parts wrapped.
- Keep the rear plate, tang, optic rim and sight in the close-up test. The G19 backstrap strip stuck out in profile and was invisible from behind.
- Run `npm run -s playtest -- drysea --sheet --size 800x460 --run scripts/checks/profiles.js` for all eight lengths, heights and silhouettes. It also renders the armory schematics.
- Use `--run scripts/checks/arsenal.js --timeout 360 --sheet --size 640x400` on both missions for hip, ADS, reload, visible meshes, triangles and sight error at 1080p. The old M4A1 had 100 visible meshes at the hip. Batching cut that to 26.

## Firing actions
- Run `npm run -s playtest -- drysea --sheet --size 640x400 --timeout 360 --out playtest-out/actions --run scripts/checks/action.js` on both levels. A build passed with the spread axes missing and the first real shot threw. The check fires all eight, counts cases, checks empty and reload poses, interrupts the M24 and samples the soldier AK.
- Keep the [M249](https://fnamerica.com/products/machine-guns/fn-m249-saw/) open between bursts. Use the firing clock for forward travel during a burst. Seven rounds gave seven cases and zero links left.
- Inspect the port with the flash hidden, then check a normal first-person shot. Stacking the world sprite on the viewmodel flash obscured the G19 slide at 25 ms. Use `muzzleLight` alone for the player's world lighting.
- Pin `yaw` on `ctx.ai.spawn` as well as `animate`. Random facing put the sun behind the AK in one of two identical runs. Use `--sheet --size 960x460 --run scripts/checks/rifle.js` for both sides, receiver and furniture.
- Check the Armory pose separately from firing. The M9A3 measured 230 mm cocked and 217 mm hammer down. The profile check covers the starting pose and the action check covers recocking.

## First-person hands
- Run `npm run -s playtest -- drysea --size 720x440 --timeout 300 --run scripts/checks/grips.js`. Hip views hid a buried little finger on the M24 and the M4A1 foregrip through the palm. Check both sides and the held prop. The check exercises all eight releases and returns, including an M24 swap and a chained Benelli reload interrupted by firing.
- Match the [glove panels](https://www.mechanix.com/us-en/tactical-and-military-gloves/MPT-72-008.html) to UV bands. Preserve identical ring counts for the open, carrying and resting poses. Blend against the [prop handoffs](https://www.wolfire.com/blog/2013/04/GDC13-Summary-Animation-Bootcamp-Part-5-6/) in `poseReload`. The G19 stayed at 24 visible meshes with articulated fingers and gained 728 triangles.
