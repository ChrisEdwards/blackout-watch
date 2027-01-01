---
name: spatial-audio
description: How sounds are placed in the world in this game (binaural direction, walls and doorways, reverb, voices) and how to prove it without ears. Use when adding a world sound, changing src/audio/, or when a sound comes from the wrong place, leaps, cuts out or ignores walls.
---

# Sound in the world

## Measure it

```sh
npm run -s playtest -- drysea --run scripts/checks/sound.js      # and timberline; 10 s each, side by side is fine
```

It renders the game's own engine in an `OfflineAudioContext` (`audio.init({ context })`) and reads what reaches each ear.

| Number | Now |
|---|---|
| Source at the side | 7 dB and 750 µs between the ears |
| Front against behind, share above 4 kHz | 3.5 dB (needs > 2) |
| Above against below, same | 4.8 dB (0.2 before the height cue) |
| Routes | 0 wrong in about 700 pairs, 50–90 µs each |
| Walking past a wall | ≤ 6 dB from one frame to the next, after the glide |
| 24 binaural voices, standing still | 4% of the audio thread; level-panned costs 3%, so HRTF is not the expensive part |

## Gaps in the sound
A firefight rendered offline has no gap in it, so a cut-out is the machine not keeping up. Reported on SteamOS (BC-250); the cure
below is measured here, not yet confirmed there.
- **Linux gets `latencyHint: 0.045`, a number** (`thrift.js`). `'balanced'` means 10 ms in Chrome there, which changed nothing. With a Linux
  identity the live engine reports 45.3 ms. The price: your own shot is heard about 35 ms later on Linux.
- **Panners, filters and the listener move once a slice** (`k-rate`, set by `thrifty` on everything the context makes). Gliding per sample is
  the default and cost three times as much. The two indoor reverbs are fed only while they can be heard (`SometimesVerb`).
- `--run scripts/checks/sound-cost.js` times voices that move, which the check above doesn't. Sound thread on an M4, before and now: 12 moving
  10.5 and 3.0%, 24 moving 18.1 and 5.7%, 12 in a hall 11 and 5.7%.
- `_watchClock` reads Chrome's own count of gaps (`playbackStats`), or compares the clocks where there is none. On the second gap binaural
  voices halve (never below 4) and the console says `[audio] fell behind by … ms`. Ask for that line in a report. `audio.dropouts` counts them.

## Rules

- **One way in:** `play3D` for one-shots, `loop({ pos, size })` for engines, fires and sirens. Both route, dull, pan, delay and count
  voices. Don't build a panner by hand. `plain: true` for small change (brass), `route: false` for what must not be routed.
- **Sound comes from where it reaches you** (`propagation.js`): straight, past an edge, through the wall by material and thickness,
  or round by the doorway, and then the panner stands at the doorway. This is Rainbow Six Siege's idea
  (https://gamedeveloper.com/design/game-design-deep-dive-dynamic-audio-in-destructible-levels-in-i-rainbow-six-siege-i-).
  The ways round are found by a fan of rays from the listener, its own last footsteps (you came in by the door) and corners that worked before.
- **Blend up to three ways by the fourth power of loudness.** Taking only the best one made direction and level jump 40 dB while walking.
- **A lasting voice glides**: 90 ms for a small change, up to 290 ms when a way opens or shuts (`glide`). Without it doorways clicked in and out.
- **Generic ears confuse front with back and up with down.** So what is behind is shaded a little, and 8 kHz goes up for sources above
  and down for those below (Blauert's directional bands).
- **Give a big thing a `size`** in metres, or it is a point in one ear when you stand beside it.
- **`threat` (0–1) is mixed over the rest** and dips the ambience: the footsteps of a hostile you can't see. From Overwatch's "Play by Sound"
  (https://gdcvault.com/play/1023010/Overwatch-The-Elusive-Goal-Play).
- Inside a vehicle set `bypass`, or its own walls swallow its engines.

## Traps

- A test walk must stay where a player can stand. Through bulkheads the level "leapt" 43 dB, and nothing was wrong.
- An edge probe beside the source can land behind a thin wall: check that the source sees the probe too.
- `playbackRate` belongs to the caller (the truck's revs). Doppler uses `detune`.

Not covered: how it sounds. Listen on headphones before calling a mix change done.
