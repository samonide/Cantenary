import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { WorldState } from "./types.js";
import { validateWorld } from "./world.js";

export function loadWorld(filePath: string): WorldState {
  const raw = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as WorldState;
  validateWorld(parsed);
  return parsed;
}

export function saveWorld(filePath: string, world: WorldState): void {
  validateWorld(world);
  mkdirSync(dirname(filePath), { recursive: true });
  // Compact stone lines keep world/state.json readable in diffs and small over the wire.
  const header = JSON.stringify(
    {
      meta: world.meta,
      tick: world.tick,
      prng: world.prng,
      cursor: world.cursor,
    },
    null,
    2,
  );
  const stoneLines = world.stones.map((s) => `    ${JSON.stringify(s)}`).join(",\n");
  const content = `${header.slice(0, -2)},\n  "stones": [\n${stoneLines}\n  ]\n}\n`;
  writeFileSync(filePath, content, "utf8");
}
