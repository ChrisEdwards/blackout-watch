# Blackout Watch: how we work

A semi-tactical FPS in three.js, plain ES modules, everything procedural (geometry, textures, animation). `README.md` says what
is where. Missions live in `src/levels/<id>/`; `src/game.js` knows nothing about any particular place.

## Core tenet: best of breed, and always getting better

- **Research before you build.** For anything that shapes how the game looks, feels or plays, look up how the best games and
  engineers do it (GDC and SIGGRAPH talks, postmortems, papers, developer write-ups) and use the strongest idea that fits.
  Don't settle for the first approach that works.
- **Aim for AAA, then check it honestly.** Look at the result in the running game, name what is weakest, fix that, look again.
- **Learn continually, and write it down where it will be used.** When you find a better way to do something, or lose time to a
  trap, update the matching skill in `.claude/skills/` in the same change. If no skill fits and the lesson will come up again,
  create one. Keep skills short: replace weaker advice rather than adding to it, and cite the source of a technique.
- **Improve the tools too.** If a check was slow, noisy or awkward, make it better for the next run.

## Working rules

- Read the skill before the work: `level-design` for places, `storm-and-sand` for dust, wind and deserts, `playtest` for any
  check, `voice-dialogue` for lines.
- Big work gets a living plan in `docs/` with a status list, kept current (`docs/dead-water.md`).
- Every mission keeps working. After touching shared code, `playtest` each level.
- Verify in the running game, not by reading the code. Say plainly what you could not check (sound, feel).
- Recording voices or sounds costs the owner's ElevenLabs credits: ask first.
- Don't commit or push unless asked.
