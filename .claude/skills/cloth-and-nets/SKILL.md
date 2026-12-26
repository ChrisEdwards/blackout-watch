---
name: cloth-and-nets
description: How to make netting, canvas, tarps, flags and tents look and move like real cloth in this game's wind. Use when adding or fixing camouflage nets, tents, sheets, sails or flags, or when fabric looks like paper, floats, or wobbles in place.
---

# Cloth and nets

Code: `src/levels/drysea/fabric.js` (wind field, solver, materials), `tent.js`, `Site.camoNet`.

## Choose the motion by what holds it
- **Hung by a few points, near the player** (net, tarp, flag): simulate it with `ClothSheet`. A sine offset per vertex can't billow,
  go slack or pull against its poles, and that is what looked wrong. 670 points cost 0.4 ms of CPU a frame; sheets over 130 m
  away stand still.
- **Stretched on a frame** (tent): `duckMaterial` moves it in the vertex shader. Windward panels are pushed in, roof and lee
  panels sucked out, ripples run downwind, loose hems flutter (`aSway` = billow, flutter). Layers sewn together must overlap: they part when they move.

## What makes the motion real
- **Move the gust, not the cloth.** `WindField` carries eddies of 8, 2.6 and 1 m downwind at wind speed (Taylor's frozen-turbulence
  idea), so a gust crosses the net from one side. Add up distance ridden (`ride += speed * dt`); `time * speed` jumps when the weather changes.
- **Push along the normal by relative wind:** `k |vn| vn`, with `vn = (wind - velocity) · normal`, plus a little drag along the cloth.
  Cloth moving with the air is let go, which gives the snap and the damping. [flagcloth](https://flagcloth.js.org/docs/wind) also puts noise in the wind, never in positions.
- **Small steps, few passes:** 180 Hz with 2 passes ([Macklin et al. 2019](https://diglib.eg.org/handle/10.1145/3309486-3340247)). Keep the step fixed
  with an accumulator: the playtest renders frames of 0.1 ms, which would blow the sheet up.
- Net: stiff along the cords, 0.1 on the bias, 0.02 in bending. 3% more cloth than span. Cords pull and hardly push.
- Full storm wind is too much for a net 3 m up: 0.62 of it, and 30% solidity, looks right.
- Hold it with a patch (a pole's spreader, 0.3 to 0.4 m), never one point, or it peaks like a witch's hat.

## What makes it look real
- Thin cloth glows against the sun (`THROUGH`). Without that a net at sunset is a black cut-out.
- Net: cut tongues in three layers over 5 cm cord, a ragged hem from an edge-distance attribute, `alphaToCoverage`, and alpha scaled up per mip
  ([Golus 2017](https://bgolus.medium.com/anti-aliased-alpha-test-the-esoteric-alpha-to-coverage-8b177335ae4f)), or it vanishes with distance.
- Canvas is an even colour with folds in it. Cloudy stains read as marble. Put folds in the geometry, fanning from each guy, and
  sharp creases in the normal map, running down the slope.
- Show how it is held: spreaders, guys with wooden tensioners, stakes, grommets, doubled patches, seams, sandbags on the skirt.

## Check
A strip of 4 frames 0.2 s apart in `golden`, `gusts` and `storm`, from the side the wind crosses. Print the worst stretch (1.10 in the storm).
