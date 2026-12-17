# Cantenary

A gothic cathedral that builds itself stone by stone, and will not finish in your lifetime.

- **Live:** https://samonide.github.io/Cantenary/
- **World ledger:** `world/state.json` (committed on `main`, polled live by the renderer)
- **MVP scope:** No visitor input, no accounts, no voting, no chisel marks.

## Architecture

Cantenary is a two-package `pnpm` workspace:

- **`packages/engine`** (`@cantenary/engine`): Pure TypeScript deterministic Gothic construction grammar and world-state engine. Generates bays bottom-up (plinths, compound piers, outer buttresses, longitudinal arcade & transverse pointed arches, flying buttress flyers, clerestory mullions, quadripartite diagonal vault ribs, pinnacles, and crossing spires every 3rd bay) using a Mulberry32 PRNG whose state is persisted inside `world/state.json`.
- **`apps/web`** (`@cantenary/web`): Vite + TypeScript + Three.js WebGL2 renderer. Draws the cathedral with instanced ashlar blocks and a procedural limestone GLSL shader (3D world-space noise, micro-pitting, vertical weathering, per-instance tonal jitter, and 8-second fresh-stone cooling), timber centering and scaffolding, mortar dust motes, human + 2m surveyor's rod scale cue, critically damped camera drift toward the newest stone, and a 2D SVG elevation fallback when WebGL2 is unavailable.
- **`world/state.json`**: Permanent shared world state containing metadata, tick counter, serialized PRNG state, grammar cursor, and every placed stone (`id`, `tick`, `placedAt`, `bay`, `part`, `kind`, `position`, `size`, `rotation`, `material`).

## Scripts

```bash
pnpm install        # Install workspace dependencies
pnpm dev            # Run local Vite dev server (reads local world/state.json)
pnpm tick           # Advance world/state.json by 1 stone
pnpm tick -- --count 5  # Advance by N stones
pnpm seed           # Regenerate the initial partial cathedral in world/state.json
pnpm typecheck      # Typecheck engine and web app
pnpm test           # Run Vitest determinism and invariant suite
pnpm build          # Build @cantenary/engine and @cantenary/web
```

## World State URL & Polling

In production, the frontend polls:

```
https://raw.githubusercontent.com/samonide/Cantenary/main/world/state.json
```

every 30 seconds with cache busting (`cache: "no-store"` plus a rolling query parameter). Override the source via `VITE_WORLD_URL` at build time or `?world=<url>` in the browser. In `pnpm dev`, Vite serves the local `world/state.json` directly.

## Hosting & Automation

- **`.github/workflows/tick.yml`**: Runs every 5 minutes (`*/5 * * * *`) and on `workflow_dispatch`. Executes `pnpm tick` and commits the updated `world/state.json` directly to `main` (`contents: write`).
- **`.github/workflows/deploy.yml`**: Runs on pushes to `main` (ignoring `world/state.json`-only tick commits) and on `workflow_dispatch`. Runs `pnpm typecheck`, `pnpm test`, `pnpm build` with `VITE_BASE_PATH=/Cantenary/`, and deploys `apps/web/dist` to GitHub Pages.
