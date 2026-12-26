---
name: volumetric-mist
description: Make ground fog, smoke, steam or vapour that reads as a real volume, not sprites or sheets. Use when adding or fixing low-lying mist, smoke you can walk through, a valley or pit full of fog, or any mist that hides soldiers or reacts to movers and light.
---

# Volumetric mist

From Cryo-Break, where the numbers were measured. **Not built in this game yet:** whoever builds it first replaces what proves
different here. Working source to port: `../cryo-break/src/render/groundmist.ts` (464 lines, TypeScript).

## Use the cheapest kind that does the job
1. **Even haze lying in low ground:** already here. `uMistDensity`, `uMistFalloff`, `uMistBase` in `src/render/shared.js`; no pass.
2. **A pit or gorge nobody stands in:** no pass. The materials below the rim march their own view ray under the mist's top, then
   `color * T + light`. Eight noisy steps for the bank under the lip, a closed form for the depth.
3. **A skin under 10 cm** (cold floor, pool): one shallow box marched in its own surface, nine steps, shorter toward the floor.
4. **Mist you walk through that rolls, hides and parts:** the ray-marched pass below.

Stacked planes and big soft sprites never read as fog: edge-on they are stains, up close they are balls.

## The pass, in order of payoff
1. **Density comes from the place:** extinction per metre from height above ground (`exp(-h / 0.3)`), pooled where cold air
   would collect, spilling over rims in ragged tongues. Let it spread in; don't switch it on.
2. **Noise heaves the surface; it doesn't punch holes.** Shift the height you look up by the noise. Multiplying by coverage made
   distant fog vanish, because grazing rays landed in the gaps.
3. **Flow:** two noise lookups half a cycle apart, crossfaded, drifting downhill and with the wind.
4. **Light:** Beer-Lambert, `light += T * L * (1 - exp(-σ dt))`, one or two density taps above for self-shadow, Henyey-Greenstein
   g ≈ 0.38, the nearest eight lamps. Too little light reads darker than the ground and disappears.
5. **Sampling:** about 26 steps packed toward the eye (`x^1.7`), start dithered, ray clipped to the box, stopped at the depth buffer.
6. **Disturbance:** a small CPU grid that movers and shots clear and push; it refills in about 1.5 s.
7. **A clear bubble of 1.6 m round the eye,** so walking in never blinds the player.

## Fitting it in here
- `Post` (`src/render/post.js`) has the scene in half float with a depth texture (`sceneRT`). March at half size or less and
  combine before `hdrRT`, where AO is also applied (`ao.js` shows the pattern). Without multisampling, `depthTexture` is a white stand-in.
- Take its colour and light from the level's weather, and don't count the same air twice with the analytic fog.
- Keep it outside rooms: `uFogIn0/1`, see `storm-and-sand`.

## Fair play
- A knee-high blanket goes opaque at a dozen metres at grazing angles. Keep σ at 0.15-0.4 by the floor in small spaces, and
  0.005-0.012 across open ground, with banks (0.09-0.18) against walls and hollows.
- If it hides soldiers from the player, it must hide the player from them: one set of numbers for the shader and the AI's sight.
  Keep the clearing weak there (about 0.2), or a moving soldier carves himself a window.

## Traps
- Read camera matrices at render time. One frame stale and the mist swims as you turn.
- `patch`, `sample`, `input`, `output` and `filter` are reserved in GLSL ES 3, and the shader fails without a word in play.
- A ray that misses the box writes zero light and full transmittance.

## Cost
- March only the mist at low resolution. Store light in RGB and transmittance in A, and upsample with four neighbours weighted by
  **linear** depth. At 4K the full-size march cost 33-53 ms; 768×432 rays cost 1-3 ms.
- No blending with old frames: muzzle flashes and fast turns leave trails.
- Time it both ways with the mist really present: see `gpu-cost`.

Sources: [Hillaire, Frostbite, SIGGRAPH 2015](https://advances.realtimerendering.com/s2015/index.html);
[Wronski, SIGGRAPH 2014](https://bartwronski.com/publications/);
[GPU Gems 3, ch. 23](https://developer.nvidia.com/gpugems/gpugems3/part-iv-image-effects/chapter-23-high-speed-screen-particles)
on edges at low resolution; Vlachos, *Water Flow in Portal 2*, on flow maps.
