// Does the loading screen tell the truth? Run after changing what a level builds or paints:
//   npm run -s playtest -- <level> --title --run scripts/checks/loading.js
// A texture painted late held the page and wasn't counted: add it to the level's `textures`. A wrong number of pieces makes a bar that jumps
// or stops short: put the right one in the level's `pieces` (or TEAM_PIECES in src/game.js).
const src = await (await fetch('/src/game.js')).text(), out = [], L = g.level;
out.push(ctx.tex.late.length ? `FAIL painted late: ${ctx.tex.late.join(', ')}` : 'ok   every texture was on the list');
const near = (name, is, says) => out.push(`${Math.abs(is - says) <= is * 0.05 ? 'ok  ' : 'FAIL'} ${name}: ${is} pieces, says ${says}`);
near(L.building, g.pieces, L.pieces);
let n = g.teamPieces; for (const _ of g.armory.prewarm()) n++; await g._makeStandIns(() => n++);
near('Equip both sides', n, +src.match(/TEAM_PIECES = (\d+)/)[1]);
return out.join('\n');
