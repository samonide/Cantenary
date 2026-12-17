import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBayPlan } from "./grammar.js";
import { loadWorld, saveWorld } from "./storage.js";
import {
  advanceWorld,
  createInitialWorld,
  DEFAULT_SEED,
  tickWorld,
} from "./world.js";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const DEFAULT_WORLD_PATH = resolve(__dirname, "../../../world/state.json");

function parseArgs(argv: string[]) {
  const command = argv[0] ?? "tick";
  let worldPath = DEFAULT_WORLD_PATH;
  let count: number | null = null;
  let seed = DEFAULT_SEED;

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--world" && argv[i + 1]) {
      worldPath = resolve(argv[++i]!);
    } else if (arg === "--count" && argv[i + 1]) {
      count = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--seed" && argv[i + 1]) {
      seed = Number.parseInt(argv[++i]!, 10);
    }
  }

  return { command, worldPath, count, seed };
}

/**
 * Default seed stops mid-way through Bay 4's transverse arch so the opening view
 * stands inside 3 completed vaulted bays looking up at an active timber-centered arch.
 */
function defaultSeedStoneCount(): number {
  const bay1 = buildBayPlan(1).length;
  const bay2 = buildBayPlan(2).length;
  const bay3 = buildBayPlan(3).length;
  const bay4 = buildBayPlan(4);
  const archIndex = bay4.findIndex((s) => s.kind === "arch" && s.part === "Transverse Arch");
  // Place 11 voussoirs of Bay 4's transverse arch so both haunches are rising toward the keystone
  const bay4Partial = archIndex >= 0 ? archIndex + 11 : Math.floor(bay4.length * 0.65);
  return bay1 + bay2 + bay3 + bay4Partial;
}

function main() {
  const { command, worldPath, count, seed } = parseArgs(process.argv.slice(2));

  if (command === "seed") {
    const stonesToPlace = count ?? defaultSeedStoneCount();
    const now = new Date().toISOString();
    const initial = createInitialWorld({ seed, createdAt: now });
    const seeded = advanceWorld(initial, stonesToPlace, now);
    saveWorld(worldPath, seeded);
    const last = seeded.stones[seeded.stones.length - 1];
    console.log(
      `Seeded ${worldPath}: ${seeded.tick} stones (active Bay ${String(seeded.cursor.bay).padStart(2, "0")}, latest: ${last?.part ?? "none"})`,
    );
    return;
  }

  if (command === "tick") {
    const world = existsSync(worldPath)
      ? loadWorld(worldPath)
      : createInitialWorld({ seed });
    const ticks = count ?? 1;
    let updated = world;
    for (let i = 0; i < ticks; i++) {
      updated = tickWorld(updated);
    }
    saveWorld(worldPath, updated);
    const last = updated.stones[updated.stones.length - 1];
    console.log(
      `Tick ${updated.tick}: placed ${last?.id} (Bay ${String(last?.bay ?? 1).padStart(2, "0")} · ${last?.part} · ${last?.kind})`,
    );
    return;
  }

  console.error(`Unknown command: ${command}. Expected "tick" or "seed".`);
  process.exitCode = 1;
}

main();
