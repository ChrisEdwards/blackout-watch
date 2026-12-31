---
name: gpu-cost
description: Find and cut what a frame costs the graphics card, and prove the picture survived. Use when a view is slow, a frame stumbles, or before changing a shader, a render pass or how things are drawn for speed.
---

# GPU cost

Learnt on Cryo-Break (three.js, Apple M4 Max). Numbers in brackets are from there; add this game's as you measure them.
Known here: Dead Water 11-13 ms at 1080p, Timberline 22-25 ms.

## Find it
- `playtest <level> profile=<spot> --size 1920x1080` gives ms, draws and triangles.
- **Shader code costs time even when its branch never runs.** Test by compiling it out with a define, not with an `if`
  (24.8 → 12.0 ms).
- **Shrink the scissor to one pixel** to tell vertex cost from pixel cost.
- **One `discard` draw among the solid ones is dear:** the card then shades everything drawn before it, hidden or not. Draw
  foliage, nets and holed plates after the last solid (18.6 → 15.4 ms).
- Lamps: three.js sums every lamp for every pixel, in range or not. See `surface-materials`.
- **A long frame with little script time is often a shader's first draw.** See below.

## First draws
`npm run -s playtest -- <level> --title --hud --size 1280x720 --run scripts/checks/hitches.js` (40 s, nothing else running) plays every
first of a mission and lists the longest frame and new programs at each. Cold, before `src/render/warmup.js`: 14.9 s after "Ready",
16.3 s at Deploy, 0.5 s at the green smoke. After: no new programs, nothing over 100 ms, 11 to 15 s behind a bar that moves.
- **`renderer.compile` with no target bound builds programs nobody uses**: three.js keys them by output colour space. Bind the HDR target.
- **A lamp added later rebuilds every lit material.** Make the mission, its helicopter and its truck at load; dim lamps, don't add or hide them.
- **Compiling isn't enough: draw it once.** The driver builds the pipeline and uploads the textures at the first draw. One object per
  material, into a 16-pixel target like the real one, each waited for with a fence. How not to hold the page meanwhile: skill `loading`.
- Anything first made in play needs a stand-in in `Game.warmUp` (keep its material: disposing the last user drops the program).
- **macOS caches compiled shaders across browser profiles**, so a second run lied: 1.2 s against 11 s. The check salts every shader.
- Stalls that move from beat to beat between runs are the machine. Check `uptime` and the "nothing new" line, then run again.

## Time it
- **Alternate before and after in one boot.** One view read 39 and 52 ms in different runs.
- Nothing else running: another agent's playtest shows up as your regression. Throw out any run whose "before" is off.
- `p.step()` is not a frame of play, so don't time it.

## Prove the picture
- Same held frame both ways, side by side.
- Check that the edit compiled. A broken shader is fast.
- Never take a derivative of a derivative in GLSL: it is undefined.
