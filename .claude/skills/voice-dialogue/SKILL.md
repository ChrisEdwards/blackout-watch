---
name: voice-dialogue
description: Add, record, retake and check Blackout Watch dialogue with the established voice cast. Use for new radio lines or enemy barks, wrong words or pronunciation, and delivery that drifts from the character.
---

# Dialogue

1. **Write it** in `src/audio/dialogue.js`: `LINES[id] = [speaker, text, direction]`. The text is also the subtitle. Barks go in `BARKS`.
   Radio voice: short, procedural, one idea per line, dry rather than quippy. Overwatch informs, Dustoff drawls, Wraith says little.
2. **It works unrecorded.** `src/audio/radio.js` shows a line without a recording as a subtitle for an estimated duration.
3. **Recording costs the user's ElevenLabs credits.** Say how many lines and roughly how many characters, and ask first.
4. **Record** with the project's own pipeline (it uses the CLI's sign-in; no keys in the repo):

```sh
node scripts/audio/voices.mjs list       # every line, and whether it is recorded
node scripts/audio/voices.mjs record     # only lines whose text, direction or cast changed
```

   The cast and settings live in `scripts/audio/cast.json`. Never recast to fix one line: adjust its direction first.
5. **Check**: compare the take with a neighbouring line from the same speaker for register, pace and level, in context if you can.
   Keep the text change, the mp3 and `public/audio/voice.json` in the same commit.
