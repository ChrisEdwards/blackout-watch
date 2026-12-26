---
name: lead-agents
description: Run several agents on this game as the lead — grouping work, briefing, file ownership, review and acceptance. Use when handing TODO items or parts of a level to subagents.
---

# Lead several agents

Adapted from Cryo-Break's `level-refit`, where each rule was paid for. The lead briefs, reviews and decides; it doesn't build.

## Hand out
- **Never more than 3 at once.** Eight used up the usage limit three times in a day there, and every stop cost each agent its place.
- **Group by the files and knowledge a fix needs,** not by where the fault shows. Two groups that need the same file run one after
  the other, or one agent takes both.
- **One owner per file.** Agents share this working tree, so name each one's files in its brief. A change outside them goes in
  the report, not in the code.
- **Brief small:** the TODO lines word for word, the files and line numbers you already found, the skills to read, what is out of
  bounds, how it will be judged. Give causes if you know them. Don't paste code the agent can read.
- **A decision that touches two agents goes to both at once.**

## Keep it cheap
- Search and read line ranges, not whole files. `src/` has 21,000 lines.
- Put every check into one playtest call, prefer a printed number to a picture, and one `--sheet` to several pictures.
- Reports: under 200 words. No code, no diary.

## Review
- **Look yourself,** from the same camera as before. Agents score their own work a point or two high.
- Judge big shape and light first, then colour, density, the hero object, close-ups.
- Rerun on the merged tree what matters: `npm run build`, the routes near the change, both missions.
- When rounds bring less and less, move on.
- No lesson named, no landing.
