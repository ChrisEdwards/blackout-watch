---
name: surface-materials
description: How to make walls, metal, wood and other surfaces in this game look real up close. Use when writing or judging a texture recipe or material shader, or when a surface looks flat, tiled, fake or wrongly scaled.
---

# Surface materials

Look at it from half a metre and from ten: `p.camera(from, at)` with a `shot` per surface, on one `--sheet`. Judge what you see, not the code.

## Build it the way it was made, then the way it failed

`plateMaterial` (`src/levels/drysea/site.js`) is the model. Rusted paint is layers, not a colour mask:
scale → orange stain spreading under the paint → primer rim → paint with thickness → runs below.
- One field decides where (broad cloud + seams, feet of walls, edges of holes). A second, sharp one decides the shape of the edge.
  Use two scales of flake, or every patch looks the same size.
- Give the paint edge height: the difference of the mask a pixel over, as a bump. A mask read from a texture stays smooth;
  derivatives of procedural noise go blocky.
- Put structure in: weld seams at real plate sizes, dishing between stiffeners, a dado, handprints of use. Big plain walls read as fake.

## Traps

- Recipe albedos (`texgen.js`) are display (sRGB) values; colours in shader hooks and vertex tints are linear. Mixing them up makes rust blood red.
- Wood grain runs along the piece, one board per narrow face (`Site.plank`). A tile laid the wrong way looked like brickwork.
- Cylinders use their own UVs. `projUV` smears them into bars.
- `fract(sin())`-style hashes line up in rows at large coordinates. Use an integer hash (`grain3` in `ground.js`).
- Draw looks from `site.vrng`, never `site.rng`: that one places things people bump into.

## Light does half the work

- Contact shadow: a level opts in with `ao` (`src/render/ao.js`, ground-truth AO, [Jimenez et al. 2016](https://www.iryoku.com/downloads/Practical-Realtime-Strategies-for-Accurate-Indirect-Occlusion.pdf)).
- Lamps have no shadows, so they shine through steel. `setLightWalls` stops them analytically, except through doorways and hatches.
- three.js sums every lamp for every pixel, in range or not. `setLightWalls` skips the unlit ones: 23 ms → 13 ms on this level's widest view.
