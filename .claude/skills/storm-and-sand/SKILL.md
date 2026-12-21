---
name: storm-and-sand
description: How to build and light sand, dust storms and desert air in this game. Use when changing dunes, blowing sand, the storm wall, dusty fog, or lights seen through dust.
---

# Storm and sand

Code: `src/levels/drysea/ground.js` (sand light), `storm.js` (weather states, wall, driven sand), `src/render/shared.js` (fog).

## Sand

Sand reads through light, not texture. From *Journey* (John Edwards, GDC 2013; [write-up](https://www.alanzucconi.com/2019/10/08/journey-sand-shader-1/)):
- raised diffuse contrast, so dune faces split cleanly into lit and shaded;
- a rim on grazing edges, and a broad "ocean" highlight towards the sun;
- rare, very bright glints. Many dim ones look like noise.

Ripples follow the wind and fade on steep faces. Break sand up with salt crust and cracked mud.

## Storm wall

- Keep it inside the camera's far plane (4500), or it is cut off.
- About 1.9 km out and 800 m tall to start. Further or lower reads as hills.
- Soften its normals, or it reads as rock. Dark foot, warm lit top.
- Move it with mission time so that it really arrives, then hand over to the `storm` weather state.

## Inside the storm

- Fog hides the far, so near things carry the picture: streaks past the camera, silhouettes, lights.
- Set `uFogIn0/1` to the room the camera is in, so that the dust stays outside the windows.
- Tint `uRim` (the soldiers' edge light) to the air. The default cool blue looks ghostly in amber.
- Pale ground needs dim lights: the helicopter's searchlight runs at 14% here (`new Helicopter(ctx, { search })`).
- Lightning multiplies all ambient light. Dust mutes it: keep `weather.flash` low (0.16) or pale rooms strobe white.
- Check every state, not just golden hour: `gusts`, `storm`, `night`, `clearing`.
