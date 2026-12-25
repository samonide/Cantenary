# Cantenary: Winter Photograph

Status: draft, awaiting approval.

## Intent

Cantenary is a cathedral that builds itself, one stone at a time, and will not be
finished in your lifetime. The idea stays. The current visuals go: they read as a
dim game level (brown and navy, stacked boxes, a mannequin) and do not carry the
feeling.

The feeling to carry: monochrome, solitary, endless. One small person working on
something far too big to finish.

## Goals

- A first-time visitor understands within 5 seconds that this is unfinished, huge
  and being built very slowly (at least 4 of 5 testers).
- A screenshot with no text already looks lonely and worth keeping.
- The unbuilt cathedral is visible, so the finished part reads as tiny.
- You can walk through it and feel how vast it is.
- Works on a phone and a desktop.

## Not goals

- Photorealism.
- Visitor input, accounts, voting, chisel marks (unchanged from the MVP scope).
- Flying, climbing or any interaction with the building. Walking is only walking.

## This fails if

- It reads as a technical drawing, a CAD viewer or a video game.
- There is any accent colour.
- The interface competes with the drawing.

## What stays

- The ledger: `world/state.json`, its current count and timestamps.
- Target of 5,000,000 stones, 1 stone per 600 s, horizon year derived from them.
- The tick and deploy workflows, the server API, and the SSE and polling client.

## Look

Revised after the ink engraving mock was rejected as too stark: the goal is
nostalgia, like an old photograph of a place you once knew.

- One tone only: warm silver-sepia. No other hues.
- Soft low winter light, shafts through the windows, haze that swallows the
  distance. No drawn outlines or hatching on built stone.
- Weathered stone with snow resting on it, falling snow, film grain, soft
  focus at the edges, vignette.
- Unbuilt parts: a very faint pencil-like trace in the haze.
- The mason: a small hooded silhouette with a lantern. No face.
- Type: an old book serif, few words.
- Sound, off by default: wind and a far bell.

## Composition

- Opening view: exterior, the finished corner low in the frame, the ghost of the
  whole cathedral rising past the top and sides. Mostly empty black.
- Three views, one click or tap apart: afar (slow drift), walk, and the mason
  (close on the newest stone, so a single placement is legible).
- Walking is at eye height and human pace: drag to look, W A S D or arrows,
  hold-to-step on touch. It drifts forward by itself until the visitor takes
  over. A small readout shows metres walked and metres still ahead. Walking past
  the built part leads into the ghost.
- On a phone the same views, framed for portrait.

## The cathedral

- A finite, designed building: west front with towers, long nave with aisles,
  transepts, crossing spire, apse with flying buttresses.
- Sized so that every one of the 5,000,000 stones is a visible block. This makes
  it far larger than any real cathedral, which suits the idea.
- Each stone number maps to one fixed place in one fixed build order, bottom up
  and bay by bay. The same number always gives the same stone.
- The existing 48,242 stones become the first 48,242 of the new order. Positions
  stored in old ledger entries are ignored by the renderer.

## Interface

- Three quiet lines of text: name, stone count of 5,000,000, expected year.
- Latest stone and time to the next one, in small type.
- History: one thin timeline along the bottom. Dragging it un-builds and
  rebuilds. This replaces the Chronicle panel, camera pills, recent-stone list
  and play button.
- Sound: off by default, one small toggle. The current audio engine is reused.
- Connection state is shown only when reconnecting.

## Approaches

| Approach | For | Against |
|---|---|---|
| Living engraving (mocked, rejected as too stark) | Monochrome is native, shows the unbuilt, simple shapes become style, light on phones | Line art needs care to avoid looking like a wireframe |
| **Old photograph (chosen), in WebGL2** | Most spectacular when done well | Needs far better modelling, risk of today's look in grey, heavy on phones |
| Flat architect's drawing (2D) | Sharpest and simplest | Loses the sense of standing before something huge |

The first choice was delegated to me; the second followed feedback on the mock.

## How

- Keep Vite, TypeScript and Three.js (WebGL2). The problem is art direction, not
  the stack.
- Replace `cathedral-scene.ts`, `stone-material.ts`, `mason-geometry.ts`,
  `style.css`, the page markup and `svg-fallback.ts`. Replace the construction
  grammar in `grammar.ts` with the finite cathedral and its build order.
- Shadow map plus ray-marched haze for the light, then a film-print pass.
- Far and finished masonry is drawn as surfaces with joints; only stones near the
  build front are individual blocks. The ghost outline is static geometry.
- Performance: at least 30 fps on a mid-range phone, nothing rendered while the
  tab is hidden, render only when something moves.
- Reduced motion: no camera drift, stones appear without the hoist.
- Without WebGL: a static drawing in the same style.

## Order of work

1. One still frame of the look (opening view, desktop and phone). You judge it
   before anything else is built. If it does not land, only the look changes.
2. The finite cathedral and build order.
3. Live stones, the mason, the close view.
4. Interface, timeline, sound, fallback.

## Left to the builder

Exact lighting and print treatment, stone dimensions, proportions of
the cathedral, type choice, drift speed.
