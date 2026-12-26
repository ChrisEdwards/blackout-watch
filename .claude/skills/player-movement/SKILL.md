---
name: player-movement
description: How walking, stairs, jumping, sliding, railings and the eye camera work in this game, and how to prove a change with numbers. Use when changing `src/player/` or movement in `src/world/physics.js`, building stairs or railings, or when movement shakes, sticks, slips or feels wrong.
---

# Player movement

## Measure first and last

```sh
npm run -s playtest -- drysea --run .claude/skills/player-movement/check.js      # stairs, rails, quay edge, jumps, slides
npm run -s playtest -- timberline --run .claude/skills/player-movement/check.js  # jumps and slides on forest hills
```

About a minute. Run it before you touch anything: most movement complaints show up as a number at once. Then `walk` every level.

| Number | Good | Was, when it felt broken |
|---|---|---|
| Eye jerk on stairs (change in rise per frame) | ≤ 1 mm/frame² | 255 |
| Eye jerk on a lone 0.4 m step | ≤ 15 | 431 |
| Slowest during a sprint jump | takeoff speed | 7.1 → 5.0 m/s |
| Slide on flat / 12° down / 12° up | 0.6 s / the whole hill / 0.4 s | always ≤ 0.9 s |
| Pushes through stair and guard rails | 0 on drawn rails | about half |

## Rules

- **Stairs are a ramp for bodies and treads for everything else.** Smoothing the camera over real treads always leaves either
  a shake or an eye that lags half a metre. `groundAt` gives people (radius ≥ 0.3) the `ramp` and skips `tread` boxes;
  feet (IK), casings and dropped guns get the treads. The ramp starts half a tread early so both ends meet the floor, and its `lip`
  bridges to the landing: without it soldiers fell through the gap at the top.
- **Only single steps use the camera spring** (`stepSmooth`), up and down. Tell it about a step once: a second filter
  (`camY`) seeing the same jump is what shook. Source eases steps the same way (`SmoothViewOnStairs`, baseplayer_shared.cpp).
- **Railings you draw need a collider.** Stair rails are sloped boxes (`slope`, metres up per metre of local x) with
  `playerClip`: soldiers cut corners on their paths and would jam on them. A rail can still be vaulted with a jump.
- **In the air there is no friction.** Input adds speed only towards where it points (Quake 3 `PM_Accelerate`), capped so
  strafing gains nothing. Sprint survives the jump, but aiming ends it.
- **A slide ends on speed, never on a clock.** Gravity along the slope (17.5·sin·cos), drag that caps it near 12 m/s, and ground
  friction that fades out between 3% and 12% downhill. It glances off trees, strafe steers it, jump or crouch ends it.
- **Terrain steepness counts only when standing on terrain** (`onSolid`). The quay lip hangs over a cliff in the heightfield, and
  the "too steep" push held players there. Test every ledge, deck and quay that hangs over a drop.
- `takeDamage` zone `'fall'` must never trigger a line about being hit (`src/mission/comms.js`).
- Changing a default key: bump `VERSION` in `src/core/bindings.js` and move saved players who still have the old default.

## Traps

- After changing stairs, doors on the ship or `resolve`, run `--run .claude/skills/player-movement/boarders.js` (30 s): 28 soldiers on the
  hold's timetable. 27 or 28 arrive; one now and then is jostled off a stair's foot and stays below. Send them in waves, as the mission does:
  two squads on the same spot jam by themselves.
- Keep a route point 1 m from any open doorway it only passes. The ring round it (0.75 m) let soldiers through the door and into the wall behind.
- To block a way for a while, use a full collider for the gate and `playerClip` for the panels beside it. Then try it: 324 pushes (walk,
  sprint, jump, 12 directions, each spot around it), and once more with the gate open to know the test can fail.
- A route point just outside a stair's rail is a snag now. Aim it at the middle of the flight's foot.

Not covered by numbers: how it feels in the hand, and sound.
