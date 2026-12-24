---
name: playtest
description: Screenshot, walk, profile or script the running game. Use to check any level, movement, mission-script or visual change.
---

# Playtest

```sh
npm run -s playtest -- <level> [info] [shots[=a,b]] [walk[=a,b]] [profile=a,b] [-e 'js' | --run file.js]
```

Levels: `timberline`, `drysea`. It starts its own dev server and headless Chrome (about 8 s), so put everything you want into
one call. Calls don't share anything, so two or three can run side by side; don't profile while others run.

## Use the cheapest check that answers the question

| Question | Command | Costs |
|---|---|---|
| Is a value or state right? | `-e` | a line of text |
| Does a route flow? | `walk=name` | a line per route |
| Does one spot look right? | `shots=name` | one 960×540 image, draw calls and triangles |
| Does the level look right? | `shots` | one contact sheet |
| What does a frame cost? | `profile=name --size 1920x1080` | ms, draws, triangles over 40 frames |

Open an image only when the question is visual.

## Spots and routes: `src/levels/<id>/playtest.json`

```json
{ "spots":  { "bridge": { "from": [-40, -70, 15.4], "at": [-20, -40, 12] },
              "aerial": { "cam": [60, 40, 80], "at": [0, 5, -70], "fov": 50, "setup": "ctx.weather.set('storm', 0.01, true)" } },
  "routes": { "hold": [[11, -56], [-2, -70, 1], [-14, -70, 1]] } }
```

- `from`, `at` and route points are `[x, z]` on the terrain, or `[x, z, y]` with feet height for decks and floors.
- `cam` spots are a free camera instead: world `[x, y, z]`, no hands or HUD.
- `setup` (spots, or `{ "points": […], "setup": "…" }` routes) is JS run first, with the `-e` names in scope.

**walk** runs each route there, back, 0.5 m off-centre both sides, and strafing. It removes the enemies and never jumps. A
`FAIL` names the pass and position and saves one picture. Treat it as a level bug until the picture says otherwise.

## `-e` and `--run`

In scope: `g` (the Game), `m` (mission), `ctx`, `p` (`src/dev/playtest.js`), `V` (Vector3), `await shot(name)`. A bare
expression is printed; with statements, `return` what you need.

```sh
-e 'm.phase'
-e 'p.pose([64,160], [0,-70]); return await shot("vista")'
-e 'p.step(20); return ctx.ai.alive.length' --sheet
```

`p.step(seconds, { hold: ["moveForward","sprint","fire"], tap: ["jump"] })` advances the game (nothing moves otherwise; ids are
in `src/core/bindings.js`). `p.camera(from, at, fov)` watches from anywhere until `p.camera()`. `p.place(from, at)` teleports,
`p.pad({ l2: 1, ly: -1 })` holds a made-up PS4 controller (names in `src/core/gamepad.js`; `p.pad()` unplugs it) and `p.press("cross")` taps a
button, in menus too: run those with `--title`. `p.clearEnemies()` empties the map, `p.walk(points)` walks once with enemies left in. `--sheet` tiles every `shot` into one image.

Options: `--title` (don't deploy), `--hud`, `--size WxH`, `--quality low`, `--headed`, `--timeout s`.
`PLAYTEST_TIMES=1` prints when each load step finished.

The player has 1,000,000 HP here: `g.player.takeDamage(1e7)` is what kills.

## What it can't tell you

Sound (recordings aren't loaded), how mouse look and hits feel, real frame rate under the browser's own compositor. Say in
your report what you couldn't check.

## Keep this cheap

Improve the script and this file in the same change whenever you wrote the same `-e` twice, the output had lines you didn't
need, or you had to read the source to use it. Every line here has to earn its place.
