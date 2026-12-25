# Cantenary

A cathedral that gets one stone a day. You will not see it finished.

- **Live:** https://samonide.github.io/Cantenary/
- **Ledger:** `world/state.json`, towards 6,000,000 stones at 1 stone a day.
- No visitor input, no accounts, and no preview of the finished building.

## What you see

One warm silver-sepia tone, winter light, haze and snow. Only what has been laid
is drawn, weighted by surface area, so under 1% of stones looks like under 1%.

| Icon | View |
|---|---|
| arch | Walk in (drag to look, W A S D or arrows, shift to run) |
| skyline | From the field |
| hammer | The mason at work |
| headstone | Those who laid the earlier stones |
| bell | Sound: wind, chisel, rope, a far bell (`M`) |

Keys `1` to `4` switch views. The sky follows your clock and calendar
(northern-hemisphere seasons). `?hour=21&month=10` previews another sky. Your
browser remembers your last visit and tells you what was laid since.

## Architecture

- **`packages/engine`**: deterministic ledger, PRNG, horizon maths, still SVG fallback.
- **`apps/server`**: optional HTTP and SSE API over the ledger.
- **`apps/web`**: Vite, TypeScript and Three.js (WebGL2). `chronicle.ts` holds the
  pure time rules; `scene/` holds the renderer (G-buffer, cached sun shadow,
  third-resolution haze, light pass, film print) with adaptive resolution and a
  30 fps cap while idle.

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

`(6,000,000 - 48,275) stones x 1 day` is about 16,000 years.

## Browser check

`pnpm build && node scripts/render-proof.mjs` loads the built site in headless
Chromium, fails on any page or shader error, enforces the triangle budget and
writes `docs/screenshots/`.

## Transport & Hosting

- **Static GitHub Pages (default):** `apps/web` polls `https://raw.githubusercontent.com/samonide/Cantenary/main/world/state.json` (with exponential backoff `2s -> 4s -> 8s -> 15s` on retry and same-origin `./world/state.json` fallback).
- **Live SSE API (optional):** Set `VITE_API_BASE` or `?api=http://127.0.0.1:8787` to stream `GET /api/stream` (`Last-Event-ID` resume) with server clock sync (`clockOffset`) and automatic polling fallback to `GET /api/state`.
- **`.github/workflows/tick.yml`**: Scheduled daily (`0 6 * * *`, matching `pacingSeconds: 86400`) + `workflow_dispatch`. Runs `pnpm tick` and commits `world/state.json` to `main`.
- **`.github/workflows/deploy.yml`**: Runs on pushes to `main` (ignoring `world/state.json`-only tick commits) + `workflow_dispatch`, verifies typecheck & tests, builds with `VITE_BASE_PATH=/Cantenary/`, and deploys to GitHub Pages.
