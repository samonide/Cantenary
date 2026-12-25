# Cantenary

A cathedral that gets one stone a day. You will not see it finished.

- **Live:** https://samonide.github.io/Cantenary/
- **Ledger:** `world/state.json`, towards 6,000,000 stones at 1 stone a day.
- No visitor input, no accounts, and no preview of the finished building.

## What you see

One unbroken camera shot, driven by scrolling: from a hill at dawn, through the west
door and down the roofless nave, after the one mason, who drags in the stone of the day on a
sledge and sets it, in a different wall each day, up to
see how much is missing, down to the graves of the masons before, and out under your own sky.

- The day's stone goes to a different wall each day, course upon course, and stays there
  (`scene/site.ts`). From the second course up it is hauled up a ramp.
- There is company: a dog that watches, a rook that rides on the lantern, a snowman in winter
  (`scene/company.ts`). Tap the picture to call the dog.
- Only what has been laid is drawn. The front moves with the ledger's count; early stones
  show most (`FACING_FIRST` in `scene/build-front.ts`), as dressed faces go up before cores and vaults.
- The staged day ends at your real hour. The season is yours throughout (northern hemisphere).
  `?hour=21&month=10` previews another.
- The ticks on the right jump between chapters. The bell, or `M`, turns on sound.
- Your browser remembers your last visit and tells you what was laid since.

## Architecture

- **`packages/engine`**: deterministic ledger, PRNG, horizon maths, still SVG fallback.
- **`apps/server`**: optional HTTP and SSE API over the ledger.
- **`apps/web`**: Vite, TypeScript and Three.js (WebGL2). `chronicle.ts` holds the
  pure time rules, `story.ts` the words, `scene/journey.ts` the camera's path. The rest of
  `scene/` is the renderer (G-buffer, cached sun shadow, third-resolution haze, light pass,
  film print) with adaptive resolution and a 30 fps cap while the camera is still.

## Scripts

```bash
pnpm install            # Install workspace dependencies
pnpm dev                # Run Vite dev server (reads local world/state.json)
pnpm dev:server         # Run HTTP/SSE API server on http://127.0.0.1:8787
pnpm build:server       # Build @cantenary/server
pnpm tick               # Advance world/state.json by 1 stone
pnpm tick -- --count 5  # Advance by N stones
pnpm seed               # Regenerate the 48,240-stone seeded world/state.json (discards placed stones)
pnpm typecheck          # Typecheck engine, server, and web app
pnpm test               # Run Vitest suites (engine + server)
pnpm build              # Build engine, server, and web bundle
```

## Horizon

`(6,000,000 - 48,276) stones x 1 day` is about 16,000 years.

## Browser check

`pnpm build && node scripts/render-proof.mjs` loads the built site in headless
Chromium, fails on any page or shader error, enforces the triangle budget and
writes `docs/screenshots/`.

## Transport & Hosting

- **Static GitHub Pages (default):** `apps/web` polls `https://raw.githubusercontent.com/samonide/Cantenary/main/world/state.json` (with exponential backoff `2s -> 4s -> 8s -> 15s` on retry and same-origin `./world/state.json` fallback).
- **Live SSE API (optional):** Set `VITE_API_BASE` or `?api=http://127.0.0.1:8787` to stream `GET /api/stream` (`Last-Event-ID` resume) with server clock sync (`clockOffset`) and automatic polling fallback to `GET /api/state`.
- **`.github/workflows/tick.yml`**: Scheduled daily (`0 6 * * *`, matching `pacingSeconds: 86400`) + `workflow_dispatch`. Runs `pnpm tick` and commits `world/state.json` to `main`.
- **`.github/workflows/deploy.yml`**: Runs on pushes to `main` (ignoring `world/state.json`-only tick commits) + `workflow_dispatch`, verifies typecheck & tests, builds with `VITE_BASE_PATH=/Cantenary/`, and deploys to GitHub Pages.

## Publishing

Merging to `main` deploys GitHub Pages. <https://cantenary.surge.sh> is published by hand with
`pnpm publish:surge` (needs a `surge login`). Both read the ledger from GitHub, so new stones
appear without publishing again.
