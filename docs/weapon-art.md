# Weapon art pass

- [x] Inventory, reference search and repeatable camera check
- [x] Finish maps and marking textures
- [x] AR family and optics, M24, M249, M4 shotgun
- [x] G19, M17 and M9A3, soldier AK-74
- [x] Compare silhouettes, inspect aimed views and reloads in both missions, build

Keep animation groups and sight axes. Use external profiles for shape and procedural art for every surface. Compare with scripts/checks/arsenal.js.

## Visual references

- [G19 Gen5 dimension plate](https://eu.glock.com/en/Products/Pistols/G19-Gen5), [SIG M17 catalog](https://www.sigsauer.com/pub/media/sigsauer/resources/LR-2019_LAW_ENFORCEMENT_CATLOG_FINAL-v4.pdf#page=4), [M9A3 photographs and review](https://www.ssusa.org/content/beretta-m9a3/)
- [RIS II handguard](https://danieldefense.com/mk18-risii-fde.html), [M24 SWS](https://snipercentral.com/u-s-army-m24-sws/), [FN M249](https://fnamerica.com/products/machine-guns/fn-m249-saw/), [Benelli M4](https://www.benelliusa.com/family-series/m4-tactical-series), [AK-74 identification](https://armamentresearch.com/wp-content/uploads/2014/12/ARES-Research-Note-No.-6-Introduction-to-Basic-AK-Type-Rifle-Identification.pdf#page=3)
- [Weapon art and texturing](https://80.lv/articles/weapon-art-tips-high-poly-uvs-texturing) informed the bevels, finish variation and selective surface wear. The edge shader adapts the existing radar truck's curvature test to millimetre bevels.

Profiles are external visual approximations. Optics, markings and furniture are game-specific. The MK18 overall length includes the suppressor. Use the game's listed length for each equipped configuration.

## Checks

All eight rounded overall lengths matched the armory. Visible mesh and triangle counts at the hip include both hands and sleeves. These are geometry counts, not GPU timings.

| Weapon | Length in mm before → after | Meshes before → after | Triangles before → after |
| --- | --- | --- | --- |
| MK18 | 845 → 935 | 81 → 25 | 9138 → 25368 |
| M4A1 | 890 → 840 | 100 → 26 | 10188 → 33726 |
| M24 | 1068 → 1092 | 26 → 25 | 3240 → 21386 |
| M249 | 956 → 1041 | 50 → 25 | 7456 → 28588 |
| Benelli | 921 → 1010 | 20 → 13 | 3460 → 16424 |
| G19 | 247 → 185 | 22 → 21 | 7552 → 16210 |
| M17 | 247 → 203 | 23 → 24 | 7552 → 17068 |
| M9A3 | 247 → 217 | 22 → 21 | 7552 → 16752 |

All sight anchors projected to the centre in both missions. The separate G19 shot check measured 0.00 mrad. Hands still use fixed grip poses and can intersect the gun during reloads. Manual handling, audio and live frame pacing were outside these checks.

## Firing actions

- [x] Restore the camera axes used by shot spread
- [x] Check all eight actions through firing, ejection, empty and reload
- [x] Inspect moving assemblies and soldier rifle, test interruptions
- [x] Verify both missions and build

The [FN M249 reference](https://fnamerica.com/products/machine-guns/fn-m249-saw/) identifies the open-bolt action. The game samples moving parts independently of shoulder recoil. The flash uses a procedural hot core and radial jets on intersecting planes, with one world light. See the [Real Time VFX discussion](https://realtimevfx.com/t/wondering-how-good-muzzle-flashes-are-made/13540).

The action check measures the models in game. The MK18 and M4A1 carriers move 69 mm while their charging handles stay still. G19, M17 and M9A3 slide travel is 33, 36 and 38 mm. The M24 travels 89 mm and the AK carrier 79 mm. These are animation measurements. Timing is tuned for visibility at game frame rates. The earlier geometry counts predate the separate index finger.

## AK-74 finish check

- [x] Compare both sides against the early wood-stock variant in the ARES identification plate above.
- [x] Recheck the receiver, magazine and handguard from fixed cameras in Timberline and Dead Water.

The soldier texture array now includes phosphate and moulded resin alongside reworked laminated wood. Two extra 512² layers across three RGBA8 maps cost about 8 MiB including mipmaps, shared by all soldiers. The sampled close soldier went from 45,734 to 47,766 triangles. The rifle stays in the soldier mesh. The distant model omits the small fittings.
