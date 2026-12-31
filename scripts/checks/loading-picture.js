// The picture behind a level's loading screen, from one of its title shots. After a level's looks change, make it again:
//   npm run -s playtest -- <level> --size 1920x1080 --out playtest-out/loading --run scripts/checks/loading-picture.js
//   sips -Z 1600 -s formatOptions 62 playtest-out/loading/<level>-picture.jpg --out public/loading/<level>.jpg
// The left half lies under the text: choose a shot with its subject on the right.
const at = a => [a[0], ctx.terrain.heightAt(a[0], a[2]) + a[1], a[2]], s = g.level.shots[{ timberline: 3, drysea: 0 }[g.level.id] ?? 0];
p.camera(at(s.b), at(s.look), 50); p.step(0.2); return await shot('picture');
