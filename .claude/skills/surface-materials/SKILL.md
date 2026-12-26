---
name: surface-materials
description: How to make walls, metal, wood and other surfaces in this game look real up close. Use when writing or judging a texture recipe or material shader, or when a surface looks flat, tiled, fake or wrongly scaled.
---

# Surface materials

Look at it from half a metre and from ten: `p.camera(from, at)` with a `shot` per surface, on one `--sheet`. Judge what you see, not the code.

## Build it the way it was made, then the way it failed

Chris's benchmark is the rust on Dead Water's ship: `plateMaterial` in `src/levels/drysea/site.js`. On painted steel, call it.
For another material, copy its order. Rusted paint is layers, not a colour mask:
1. **Where:** one broad field (two octaves of cloud noise, 11 m and 4 m) plus causes: seams, feet of walls, edges of holes.
2. **Edge:** a sharper field at two scales of flake, or every patch looks the same size. One threshold on the sum, `T`, gives
   bare or painted, and every layer below is a band of the same sum, so they always line up.
3. **Paint** (above bare): chalked, dirty, a few squares touched up from another tin.
4. **Stain:** orange spreading under the paint, 0.17 wide before `T`. **Primer rim:** the last 0.03, broken up.
5. **Runs:** the field sampled 0.55 m higher, times a streak texture, on upright faces only.
6. **Scale:** orange at the rim, dark and old in the middle, with a finer grit octave for close up.
7. Roughness follows the same mask (paint 0.62, rust 0.93), and sand lies on what faces up.

- Give the paint edge height: the difference of the mask a pixel over, as a bump. A mask read from a texture stays smooth;
  derivatives of procedural noise go blocky.
- Put structure in: weld seams at real plate sizes, dishing between stiffeners, a dado, handprints of use. Big plain walls read as fake.

## Traps

- Recipe albedos (`texgen.js`) are display (sRGB) values; colours in shader hooks and vertex tints are linear. Mixing them up makes rust blood red.
- Wood grain runs along the piece, one board per narrow face (`Site.plank`). A tile laid the wrong way looked like brickwork.
- Cylinders use their own UVs. `projUV` smears them into bars.
- `fract(sin())`-style hashes line up in rows at large coordinates. Use an integer hash (`grain3` in `ground.js`).
- Draw looks from `site.vrng`, never `site.rng`: that one places things people bump into.
- A thing with seams (bag, tyre, crate) wants its whole skin unwrapped in one recipe (`sandbag`), kept neutral. Mirror it and tint it by
  vertex colour, with contact shadow baked in: 4 skins looked like dozens.
- One shared tile on neighbours shows. Re-roll the recipe with a seed (`tex.get('sandbag~3')`) and spread the versions.
- A pattern finer than a pixel crawls in the distance. Fade it out by `fwidth`.
- Metal is mostly what it mirrors. Dark creases and a raking lamp do more than a brighter colour.

## Light does half the work

- Contact shadow: a level opts in with `ao` (`src/render/ao.js`, ground-truth AO, [Jimenez et al. 2016](https://www.iryoku.com/downloads/Practical-Realtime-Strategies-for-Accurate-Indirect-Occlusion.pdf)).
- Lamps have no shadows, so they shine through steel. `setLightWalls` stops them analytically, except through doorways and hatches.
- A bright line along the foot of a wall in a dark room is the sun. The shadow map's bias (0.00025 of an 899 m range: 22 cm) is thicker than a
  steel wall. Don't lower it, open ground needs it: say what the sun can reach with `sunPass` in the level's `setLightWalls` GLSL. Find
  such lines by switching lights off one at a time (`scripts/checks/sun-leaks.js` counts them).
- three.js sums every lamp for every pixel, in range or not. `setLightWalls` skips the unlit ones: 23 ms → 13 ms on this level's widest view.
