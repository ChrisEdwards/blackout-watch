# First-person hands

- [x] Capture all eight hip, sight and reload poses in Dead Water. The G19 shows a split thumb and two hard rings. The MK18 sleeve cuts through the strap.
- [x] Study [M-Pact construction](https://www.mechanix.com/us-en/tactical-and-military-gloves/MPT-72-008.html) and [modular FPS gloves](https://ossie.artstation.com/projects/0LrV5). Keep the animated index and elbow anchors.
- [x] Shape the grip, overlapping cuff and gathered uniform. Bake panel seams, abrasion and fabric relief into the glove material.
- [x] Compare matching cameras and test actions and sights in both missions.

The side view exposed floating fingertips on the MK18. Turning the palm under the handguard and moving the thumb against the rail closed the gap. The G19 now shows a continuous thumb and two distinct cuff edges. The folds remain smoother than the textile reference.

Both missions passed `scripts/checks/arsenal.js` and `scripts/checks/action.js` with zero sight offset across all eight player weapons. Use `scripts/checks/hands.js` for the grip close-ups.

## Second pass

- [x] Inspect all eight support grips and reload contacts with the light behind the player.
- [x] Shape the thumb web, finger protection and wrist folds. Check that seams follow the panels.
- [x] Animate finger release and re-grip using the reload script's prop timing. Check interruption and return to rest.
- [x] Recheck both missions, sight alignment and matched views.

The M4A1 now uses the vertical grip. The M24 little finger stays outside the stock. Grip changes follow [prop handoffs](https://www.wolfire.com/blog/2013/04/GDC13-Summary-Animation-Bootcamp-Part-5-6/) with separate finger poses for reach and carry. All eight returned to rest in `scripts/checks/grips.js`, including a weapon switch and a shotgun interruption. Both missions again passed the arsenal and action checks with zero sight offset, unchanged visible mesh counts and 728 additional triangles per equipped weapon.
