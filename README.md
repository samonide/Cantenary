# Cantenary

A gothic cathedral that builds itself stone by stone, and will not finish in your lifetime.

- **Live:** https://samonide.github.io/Cantenary/
- **World ledger:** `world/state.json` (compact deterministic seed of 48,240 stones + permanent post-seed commits; target 5,000,000 stones at 1 stone / 600s -> Est. 2120)
- **MVP scope:** No visitor input, no accounts, no voting, no chisel marks.

## Architecture

Cantenary is a three-package `pnpm` workspace:

- **`packages/engine`** (`@cantenary/engine`): Pure TypeScript deterministic Gothic construction grammar, Mulberry32 PRNG, compact seed + post-seed ledger (`world/state.json`), honest horizon math, height-driven camera presets (`Floor / Arcade / Clerestory / Spire`), API state payload builder, and static milestone `<svg>` elevation generator.
- **`apps/server`** (`@cantenary/server`): Lightweight Node HTTP API serving `GET /api/state`, `GET /api/world`, `GET /api/stream` (SSE with `Last-Event-ID` resume), and `GET /api/fallback.svg`.
- **`apps/web`** (`@cantenary/web`): Vite + TypeScript + Three.js r170+ WebGL2 renderer with self-hosted `@fontsource` fonts (`Cinzel`, `Instrument Sans`, `IBM Plex Mono`), 8-bay `InstancedMesh` chunks + active construction buffer, per-face 2D world-space limestone GLSL shader (`exp(-t / 3.2)` cooling), one cached 2048 directional shadow map (desktop only), timber scaffolding (`#8A6A4F`) with hoist rope, 1.75m mason + 2.0m rod + 2.1m doorway scale cues, render-on-demand when idle / 0 renders when hidden, SSE + exponential backoff polling fallback (`2s -> 4s -> 8s -> 15s`), and static milestone SVG fallback on WebGL context loss.

## Scripts

```bash
pnpm install            # Install workspace dependencies
pnpm dev                # Run Vite dev server (reads local world/state.json)
pnpm dev:server         # Run HTTP/SSE API server on http://127.0.0.1:8787
pnpm build:server       # Build @cantenary/server
pnpm tick               # Advance world/state.json by 1 stone
pnpm tick -- --count 5  # Advance by N stones
pnpm seed               # Regenerate the 48,240-stone seeded world/state.json
pnpm typecheck          # Typecheck engine, server, and web app
pnpm test               # Run Vitest suites (engine + server)
pnpm build              # Build engine, server, and web bundle
```

## Honest Horizon Math

- Seeded world: `48,240` stones (4 completed lower bays + active Bay 05 Pier North scaffold).
- Target total: `5,000,000` stones.
- Production pacing: `1 stone / 600s` (`52,560 stones/year`) -> `(5,000,000 - 48,240) / 52,560 ≈ 94.2 years` -> `Est. 2120`.
- If demo pacing is enabled, the HUD labels `Demo pacing: 1 stone / 12s` and derives the horizon directly from `targetTotal`.

## Milestone 0 Rendered Proof

Rendered via headless Chromium WebGL2 (`VITE_BASE_PATH=/Cantenary/ pnpm --filter @cantenary/web exec vite preview --host 127.0.0.1 --port 4173`):

- Desktop hero (`1280×800`, `t = 4s`, stone mid-descent on hoist): `docs/screenshots/hero-1280x800-t4s.png`
- Mobile (`375×812`, `t = 0s` and `t = 4s`): `docs/screenshots/mobile-375x812-t0s.png`, `docs/screenshots/mobile-375x812-t4s.png`
- External pre-ship gate remaining: 5-person 5-second comprehension test (`>= 4/5`).

## Transport & Hosting

- **Static GitHub Pages (default):** `apps/web` polls `https://raw.githubusercontent.com/samonide/Cantenary/main/world/state.json` (with exponential backoff `2s -> 4s -> 8s -> 15s` on retry and same-origin `./world/state.json` fallback).
- **Live SSE API (optional):** Set `VITE_API_BASE` or `?api=http://127.0.0.1:8787` to stream `GET /api/stream` (`Last-Event-ID` resume) with server clock sync (`clockOffset`) and automatic polling fallback to `GET /api/state`.
- **`.github/workflows/tick.yml`**: Scheduled every 10 minutes (`*/10 * * * *`, matching `pacingSeconds: 600`) + `workflow_dispatch`. Runs `pnpm tick` and commits `world/state.json` to `main`.
- **`.github/workflows/deploy.yml`**: Runs on pushes to `main` (ignoring `world/state.json`-only tick commits) + `workflow_dispatch`, verifies typecheck & tests, builds with `VITE_BASE_PATH=/Cantenary/`, and deploys to GitHub Pages.
