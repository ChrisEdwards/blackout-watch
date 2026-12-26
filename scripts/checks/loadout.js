// --title --hud. Check controller focus, scrolling and clearance above the pad hints.
const focus = () => document.querySelector('.pad-focus');
let clearance = Infinity;
function check(id, selector) {
  const screen = document.getElementById(id);
  const bottom = document.querySelector('#padHints').getBoundingClientRect().top;
  clearance = Math.min(clearance, Math.floor(bottom - screen.lastElementChild.getBoundingClientRect().bottom));
  if (screen.scrollHeight > screen.clientHeight || screen.scrollWidth > screen.clientWidth || clearance < 0)
    throw Error(`${id} overflow: ${screen.scrollHeight - screen.clientHeight}px, clearance ${clearance}px`);
  if (!focus()?.matches(selector)) throw Error(`Expected ${selector}, got ${focus()?.outerHTML}`);
}
g.showClassSelect();
p.press('right');
check('classSelect', '[data-p=M4A1]');
await shot('loadout');
p.press('left');
p.press('triangle');
check('weaponInspect', '[data-w=M24]');
await document.querySelector('#armory canvas').getAnimations()[0]?.finished;
await shot('armory');
p.press('down');
check('weaponInspect', '[data-w=G19]');
for (const b of document.querySelectorAll('#weaponList button')) {
  b.click();
  check('weaponInspect', '[data-w=G19]');
  if (document.querySelector('#armory').dataset.id !== b.dataset.w) throw Error(b.dataset.w);
}
p.press('circle');
check('classSelect', '[data-p=M24]');
if (g.sel.primary !== 'M4A1') throw Error('Preview changed selection');
p.press('cross');
p.press('down');
check('classSelect', '[data-d=easy]');
p.press('cross');
p.press('options');
if (g.mode !== 'briefing' || g.sel.primary !== 'M24' || g.settings.difficulty !== 'easy') throw Error('Deploy failed');
return { clearance, sel: g.sel, difficulty: g.settings.difficulty, mode: g.mode };
