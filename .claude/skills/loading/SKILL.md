---
name: loading
description: How the loading screen counts real work and the page keeps answering while a level loads or deploys, and how to prove it. Use when adding a level, texture, model or sound that is made at load, when the bar jumps, stalls or lies, or when the browser says the page is unresponsive.
---

# Loading

`src/start.js` (small, up first) → `src/main.js` → `Game.load`; after Deploy, `Game.launch`. The screen is `src/boot/screen.js`, the counting
`src/boot/progress.js`. Taken from cryo-break. Longest the page was held, first visit, M4 Max: 1353 → 160 to 180 ms loading; on a processor three times
slower 3537 → 478 ms. The wait itself stayed the same, 16 to 17 s, half of it first draws.

## Rules
- **Every number is real.** Bytes, textures, pieces, recordings, shaders, draws. No timers that creep.
- **A builder that takes over 50 ms is a generator.** `yield` between its parts (a string names what comes next on the screen), `yield*` a nested one;
  `inTurns` runs it 12 ms at a time, `atOnce` in one go for labs and checks. Seeded random order doesn't change, so the world doesn't either.
- **Work put off must keep its surroundings.** Sandbag walls are laid at the end, so they take the ground as it was (`Site.ground()`), not `this.h`.
- **Never ask the card a question while it has work queued.** Any answer (uniforms, link status, `readPixels`, a format query) waits behind
  every draw sent before it. Compile all → wait for `isReady` → `introduce()` them while the card is idle → draw one, wait for its fence, next.
  First draws went from 200 to 70 ms this way. three.js's `readRenderTargetPixelsAsync` asks a format first and held 130 to 190 ms; `TexGen._paint` doesn't.
- **`compile` leaves out `customDepthMaterial`**: `warmup.js` asks for those too.
- **One object per kind of draw is asked for, so `kind()` in `warmup.js` must hold all that three.js keys a shader by.** Morph targets were missing: the
  trigger-finger glove was built at the first step, 139 ms. `hitches.js` lists new programs; none should come from play.
- **Draw a scene ahead exactly as it will be drawn.** The gun scene without its `environment` built a second set of shaders: 1.1 s at Deploy.

## Adding to a level (`src/levels/<id>/index.js`)
`textures` lists all it paints, `pieces` how many steps `build` has, `building` names the stage; tips are in `src/levels/index.js`, the picture
in `public/loading/<id>.jpg` (`scripts/checks/loading-picture.js` says how). Then:

- `npm run -s playtest -- <level> --title --run scripts/checks/loading.js` finds textures painted late and wrong counts (10 s).
- `npm run -s load-time -- <level>` prints each step's seconds and the longest hold, as a first visitor meets it (30 s, one at a time, nothing
  else running: at a load average of 46 the first draws took 14.7 s instead of 8). `--why` names the functions behind each hold; for names alone, levels can run
  side by side. `--shots`, `--slow 3`, `--restart`, `--lose main` (a script that never arrives).
- Stage weights in `progress.js` are shares of the measured seconds. Set them again when a stage changes much.
