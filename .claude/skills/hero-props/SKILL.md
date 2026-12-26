---
name: hero-props
description: How to model and texture vehicles, machines, boats, tents and other props so they hold up next to the player and don't read as toys. Use when building or upgrading a prop, or when a model looks blocky, plain, too simple or fake.
---

# Props that don't look like toys

Best examples here: `src/world/vehicles.js` (trucks), `src/levels/drysea/radarTruck.js` (truck, shelter, mast), `src/mission/heliModel.js`, `src/levels/drysea/crane.js`, `hulks.js` (far ships). Surfaces: `surface-materials`.
The texturing rules come from Cryo-Break's `unique-skin`, proven there; replace them with what you see work here.

## Shape
- **Pick a real make and model,** and find photos and dimensions before modelling. Name it in a comment. True proportions do more
  than detail does.
- Work down: silhouette, then main masses, then how it is built (frames, flanges, brackets, hinges), then what is fixed to it
  (cables, ladders, lamps, handles, plates). A toy is masses with nothing between them.
- Give things thickness, bevels and gaps. Every part is held up by something you can see.
- Skip hidden faces. For a shaped hull, write one function for its section and cut every deck, bulkhead and fitting from it
  (`boatLines` in `fleet.js`); a plank sized at one height stuck out 0.38 m at another. Prove it: `node scripts/check-hulls.mjs`.
- Fit collision to the transformed sections too ([compound collision](https://dev.epicgames.com/community/learning/tutorials/KWeX/unreal-engine-a-tech-artist-s-playbook-for-chaos-performance)).
  Two level boxes missed 895 of 2,667 hull samples. Split at the keel, follow the roll and rake, and test in boat space
  (one stern is under a dune). `npm run -s playtest -- drysea --run scripts/checks/boat-collision.js` now misses 0, with 44 sprint approaches clear.
- Far things need outline and broken-up light, not bolts: judge them at the size they have on screen. Haze bleaches them to white
  cut-outs against a dark sky; thin it towards the top and keep it at the foot (`hulkMaterial`). One material, no shadows: 1 draw for 7 ships.
- Steel members, lattices, rails, ladders and painted marks: `src/levels/drysea/steelwork.js`. `strut` is 12 triangles, `Site.bar` 108.

## Surface
- Paint marks for *this* object: warning text, unit numbers, panel seams, soot at the exhaust, wear where hands and boots go.
  A tiling material alone looks fake. Invented names only, no real brands' logos.
- Edge wear is patchy (noise × edge). An even rim gives every panel a rust outline.
- Scratches are few, fine and bright, grouped by direction. Dense dark ones read as pencil.
- Weather a painted hull per vertex: `k.put` returns the geometry, so tint its `color` (rust below fittings, weed line, bleached top).
- Bare metal needs roughness of about 0.5 or more, or it mirrors the sky like a screen.
- Grime follows gravity: runs from seams and bolts, dust on top faces, dark in corners.

- One paint shader in the object's own space (`paint` in `radarTruck.js`) does camouflage, dust, drips and worn edges for a whole
  vehicle in one draw. It finds edges by how fast the normal turns per metre (`fwidth`), so bevelled boxes wear by themselves.
- Dust must spare the rubber: tan tyres are the first thing that reads as a toy.
- Openings: cut the window through the pressed shell and set dark glass 4 cm in. A dark panel stuck on the outside looks painted on.

## Sandbags and other stacks (`src/world/sandbags.js`)
- Real size first: 50 x 34 x 16 cm. The old bags were half as big again, which made the wall a toy.
- Settle each piece on the ones below (its underside is their top) and leave out faces nobody sees; that paid for three times the bags.
- Put a dark core inside, narrower than the wall at the top, with normals facing out. Prove it:
  `npm run -s playtest -- drysea --run scripts/checks/sandbag-leaks.js` fires 950 sight lines and counts those that get through.

## Budget and check
- Merge by material (`KitBatch`, `src/world/kit.js`); instance what repeats. Note draws and triangles before and after.
- If the shape grew, move its collider, cover points and bullet surface with it.
- One `--sheet`: 3 m, 10 m and as far as players see it, front, side and back, in the level's light. Put it beside the photo, name
  the three worst gaps, fix them, look again.
- No photo of your exact view? Have astra repaint your own screenshot as a real one, then compare. It showed the boats lacked
  weathering and rigging. `codex exec -m gpt-6-astra --skip-git-repo-check -s workspace-write -C <empty dir> -i a.png,b.png -- "…save as x.png" </dev/null`
  (about 3 minutes; without the `--`, `-i` swallows the prompt).
