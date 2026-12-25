# The long nave

Replaces the interactive winter photograph (walk, field, mason and grave views).

- **One shot.** Scroll is the only control. `journey.ts` holds the camera keys; captions and
  camera share one progress value, so words and picture stay together.
- **Building order.** A point stands once `distance down the nave + height x steepness` is under
  the front. Columns lead, walls follow, the west front climbs fastest. JS and GLSL share the rule.
- **Open tops.** The model is the closed, finished shape. Far faces search back along the view,
  within their piece's footprint, for where built stone begins, and draw that as the wall's top.
- **Never shown:** the finished building.
- **Tested:** the camera never passes through standing stone, now or in a thousand years.
