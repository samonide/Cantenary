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
  const header = JSON.stringify(
    {
      meta: world.meta,
      seed: world.seed,
      count: world.count,
      prng: world.prng,
      cursor: world.cursor,
      latest: world.latest,
    },
    null,
    2,
  );
  const stoneLines = world.committedStones.map((s) => `    ${JSON.stringify(s)}`).join(",\n");
  const stonesBlock =
    world.committedStones.length > 0 ? `[\n${stoneLines}\n  ]` : "[]";
  const content = `${header.slice(0, -2)},\n  "committedStones": ${stonesBlock}\n}\n`;
  writeFileSync(filePath, content, "utf8");
}
