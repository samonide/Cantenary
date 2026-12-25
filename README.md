# Cantenary

A cathedral that gets one stone a day. You will not see it finished.

[![A hooded mason drags one block of stone on a sledge through the snow, with a dog, a rook and a snowman looking on.](apps/web/public/preview.jpg)](https://cantenary.surge.sh)

**[cantenary.surge.sh](https://cantenary.surge.sh)** · mirror on [GitHub Pages](https://samonide.github.io/Cantenary/)

48,240 stones were up when the ledger opened in December 2026. It takes 6,000,000. At one a
day that is about 16,000 years, so there is no preview of the finished building, no way to
hurry it, and nothing to sign up for.

## What you see

One unbroken camera shot, driven by scrolling. It starts on a hill at dawn, goes in at the west
door and down the roofless nave, and catches up with the one mason, who is dragging in the
day's stone on a sledge. Then it climbs to show how much is missing, comes down to the graves
of the masons before, and ends in the snow under your own sky.

![The nave, with sledge tracks leading in](docs/screenshots/desktop-1280x800-nave.png)

- **One stone, a new place every day.** Eight walls take turns, so consecutive days are never in
  the same one. Each goes up four courses, the higher ones by way of a ramp. Then work moves on
  down the nave, and later comes back to thicken what is there. No place is used twice in 23 years.
- **Company.** A dog that does not help, a rook that rides on the lantern, and a snowman in
  winter. Stay until the stone is set. Tap the picture.
- **Your own hour and season.** The day in the film gives way to your real time at the end. The
  season is yours throughout, by the northern calendar.
- **Your last visit.** The browser remembers it, and tells you what was laid since.
- **Controls.** The ticks on the right jump between chapters. The bell, or `M`, turns on sound.

To see another time, add `?hour=21&month=10` to the address.

## How it works

Everything follows from one file, [`world/state.json`](world/state.json). A scheduled GitHub
workflow adds a stone to it every day at 06:00 UTC, and the site reads it straight from GitHub.
The same count always gives the same building.

| Where | What |
| --- | --- |
| `packages/engine` | The ledger, its seeded randomness, the finishing date, and a still SVG for browsers without WebGL2 |
| `apps/web` | The site: Vite, TypeScript and Three.js |
| `apps/server` | Optional HTTP and SSE API over the ledger |

Inside `apps/web/src`:

| File | What |
| --- | --- |
| `story.ts` | The words, and when they show |
| `chronicle.ts` | Masons, seasons and daylight |
| `scene/journey.ts` | The camera's path |
| `scene/site.ts` | Where each day's stone goes |
| `scene/workshop.ts`, `mason.ts`, `company.ts` | The day's work, the mason, and the animals |
| `scene/build-front.ts` | How far the building has got. Early stones show the most (`FACING_FIRST`), which is a choice made for looks |
| `scene/film.ts`, `shaders.ts` | The renderer: G-buffer, cached sun shadow, haze, light, temporal smoothing and film print, at a resolution that adapts to the machine |

## Running it

Needs Node 22 and pnpm.

```bash
pnpm install
pnpm dev                # the site, reading the local world/state.json
pnpm test               # engine, server and web
pnpm typecheck
pnpm build
```

Less often:

```bash
pnpm tick               # lay one stone in the local ledger (-- --count 5 for more)
pnpm seed               # start again at 48,240 stones; discards every stone laid since
pnpm dev:server         # the API, on http://127.0.0.1:8787
```

`pnpm build && node scripts/render-proof.mjs` opens the built site in headless Chromium, fails on
any page or shader error or too many triangles, and retakes the pictures in `docs/screenshots/`.

To use the API instead of the file on GitHub, set `VITE_API_BASE` or add
`?api=http://127.0.0.1:8787` to the address.

## Publishing

- **GitHub Pages** deploys on every merge to `main`, once the tests and the render proof pass.
- **cantenary.surge.sh** is published by hand with `pnpm publish:surge`, after a `surge login`.

Neither needs publishing again for new stones.
