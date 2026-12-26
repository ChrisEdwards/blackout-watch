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
