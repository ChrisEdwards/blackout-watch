# Blackout Watch: how we work

A semi-tactical FPS in three.js, plain ES modules, everything procedural (geometry, textures, animation). `README.md` says what
is where. Missions live in `src/levels/<id>/`; `src/game.js` knows nothing about any particular place.

## Core tenet: best of breed, and always getting better

- **Research before you build.** For anything that shapes how the game looks, feels or plays, look up how the best games and
  engineers do it (GDC and SIGGRAPH talks, postmortems, papers, developer write-ups) and use the strongest idea that fits.
  Don't settle for the first approach that works.
- **Aim for AAA, then check it honestly.** Look at the result in the running game, name what is weakest, fix that, look again.

### Continuous learning, continuous improvement
This binds everyone who works here, the lead and every subagent. Each job leaves the next one better equipped: higher quality,
for less effort.
- **Look for a better way first.** Don't rely on memory or on how it was done last time; techniques and APIs move.
- **Write down what you learn, in the same change.** When something works better than a skill says, or costs you time to find
  out, update that skill in `.claude/skills/`. Create one if none fits and the lesson will come up again. Replace the old advice
  instead of adding beside it, and cite the source of a technique.
- **Only proven lessons.** Record what you built and saw work (or fail) here, with the number or picture that showed it. Keep it
  short: every line is read by every later agent.
- **Improve the tools too.** If a check was slow, noisy or awkward, make it better for the next run.
- **Finish by comparing, not by feeling.** Same camera before and after, next to a photo of the real thing. List the gaps, close
  them, look again.
- **Close the loop.** Every report names what the job taught and which skill now says so, or says plainly that it taught nothing.

## Working rules

- Read the skill before the work: `level-design` for places, `hero-props` for vehicles, machines and props, `surface-materials`
  for textures, `storm-and-sand` for dust, wind and deserts, `volumetric-mist` for fog and smoke, `gpu-cost` for speed, `loading` for the loading screen and anything made at load, `spatial-audio` for sound in the world, `playtest` for any check, `voice-dialogue`
  for lines, `lead-agents` for handing work out.
- **Never run more than 3 subagents at once** (Chris, 2026-12-25). Queue the rest, and start one when another finishes.
- **Use generated reference images** (Chris, 2026-12-25): an astra agent, run with `codex` in another herdr tab or pane, can make
  images for textures and models, or a better version of a view of an existing room, prop or landscape. Compare the game against
  it, then improve the model and its textures.
- Big work gets a living plan in `docs/` with a status list, kept current (`docs/dead-water.md`).
- Every mission keeps working. After touching shared code, `playtest` each level.
- Verify in the running game, not by reading the code. Say plainly what you could not check (sound, feel).
- Recording voices or sounds costs the owner's ElevenLabs credits: ask first.
- Don't commit or push unless asked.
