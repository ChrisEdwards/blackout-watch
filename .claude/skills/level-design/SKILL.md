---
name: level-design
description: Design rules for this game's missions — flow, layout, combat spaces, pacing, composition, lighting, wayfinding and realistic prop placement. Use when designing, building, dressing, lighting or reviewing a level or site in `src/levels/` or `src/world/`.
---

# Level design

The level serves the mission. Nothing in it may contradict the briefing, and every site should support the beat that happens there.

## Build order

1. **Plan**: a doc in `docs/` with coordinates, the critical path, and a row per beat (what happens, intensity 0–5, what is new). `docs/dead-water.md` is the model.
2. **Blockout**: heights and colliders with enemies in place. Walk it and fight in it (skill `playtest`).
3. **Dress**: big shapes, then medium, then small detail.
4. **Light**: base level, then the route, then the fight, then mood.

## Metrics (from `src/player/player.js`, `src/world/physics.js`; check there if it matters to the call)

- Eyes at 1.62 m, step-up 0.55 m, world edge ±205 m, warning at ±196.
- Colliders are yaw-only boxes, cylinders and spheres. Anything walkable is a stack of level boxes. Build stairs with
  `site.stairs()`: treads, a hidden ramp that people walk on, and handrails that hold them (skill `player-movement`).
- Low cover ≤ 1.2 m, full cover ≥ 1.75 m. Routes need 1.8 m clear, doorways 1.3 m, or `walk` snags.
- On a deck or floor over a slope, movement ignores the slope beneath; beside a wall the heightfield's slope can still be steep, so walk it.
- Enemies steer in straight lines and pick from `ctx.cover`. Inside buildings give them `post` or a `path` (`src/ai/ai.js`).
- Keep sentries `SPAWN_SAFETY.insertionClear` from the insertion point (`src/rules/rules.js`).
- The heightfield is a 1 m grid: steep steps need a wall at least 1 m thick to hide in.

## Pacing

- Neighbouring beats differ in type or intensity. Start low, and follow each peak with a lull.
- One big set piece per mission. The finale is the dramatic peak, not necessarily the hardest fight.
- No climb to a door that won't open. Close a later route at its foot, with something that says why and names the way that is open, and
  drive the block and the door from one switch so no checkpoint can split them (`ladderGate`, `src/levels/drysea/ship.js`).
- Give the player at least two real approaches to an objective, and make them feel different (cover, height, exposure).
- An optional objective must pay off visibly later.

## Layout and combat

- **Show the goal early**: a view of where you are headed before the way there.
- **Use height**: overlooks, trenches, catwalks, decks. Each level change needs a real reason.
- **Loops, not pockets.** A fight space can be circled; every place you can reach, someone can threaten.
- **Pull the player in.** Hostiles seen through a doorway invite shooting from the threshold. Make inside better than the door.
- **Reinforcements come from somewhere**: a door, a stair, a vehicle, the storm. Never into view.
- **Weather is a mechanic**, not a filter: it changes sight, hearing, wind drift and who has the advantage.

## Composition

Judge each place from where the player arrives: one focal point, near/middle/far layers, the way on readable at a glance,
hostiles and pickups standing out from what is behind them. Detail in clusters with calmer surfaces between. A colour of its
own, so neighbouring places don't read as one.

## Realism

For each thing, before placing it: what is it for, who uses it and how, where must it go to be used that way? Then give it what
it needs (power, cable, support, a way in). If it has no purpose there, cut it.

- Every light has a visible fixture. Signage, wear and mess show what happens there.
- Props are not boxes: silhouettes first, then texture made for them (`src/render/texgen.js` recipes).
- Never one texture over a large area; vary tone, wear and seed.
- Collision matches the mesh: bullets, boots and scorch marks land on what you see.

## Light

- A lamp's falloff makes 1 m far brighter than 10 m: keep ceilings and pale ground out of the hot spot. If a view washes out, list
  the lights by `intensity / distance²` at the camera before touching exposure; check for a blast mid-flash too.
- Interiors need darker indirect light (`setAmbientVolume`) and weather kept outside (`uFogIn0/1`, `src/render/shared.js`).
- One bright thing that pierces the weather leads people home: a beam, a line of buoys.

## Before calling it done

- `walk` every path, stair, ramp and doorway, and play each mission phase through with `p.step`.
- Add a spot where the player arrives at each place, screenshot it, and judge it against Composition.
- Profile the heaviest views at 1920×1080 and compare with Mission 01's (`timberline` `overlook`).
- Report what only a person can judge: feel, sound, difficulty.
