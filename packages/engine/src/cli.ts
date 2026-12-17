import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorld, saveWorld } from "./storage.js";
import {
  createSeededWorld,
  DEFAULT_INITIAL_COUNT,
  DEFAULT_PACING_SECONDS,
  DEFAULT_SEED,
  DEFAULT_TARGET_TOTAL,
  tickWorld,
} from "./world.js";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const DEFAULT_WORLD_PATH = resolve(__dirname, "../../../world/state.json");

function parseArgs(argv: string[]) {
  const command = argv[0] ?? "tick";
  let worldPath = DEFAULT_WORLD_PATH;
  let count: number | null = null;
  let seed = DEFAULT_SEED;
  let pacingSeconds = DEFAULT_PACING_SECONDS;

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--world" && argv[i + 1]) {
      worldPath = resolve(argv[++i]!);
    } else if (arg === "--count" && argv[i + 1]) {
      count = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--seed" && argv[i + 1]) {
      seed = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--pacing" && argv[i + 1]) {
      pacingSeconds = Number.parseInt(argv[++i]!, 10);
    }
  }

  return { command, worldPath, count, seed, pacingSeconds };
}

function main() {
  const { command, worldPath, count, seed, pacingSeconds } = parseArgs(process.argv.slice(2));

  if (command === "seed") {
    const initialCount = count ?? DEFAULT_INITIAL_COUNT;
    const now = new Date().toISOString();
    const seeded = createSeededWorld({
      seed,
      initialCount,
      targetTotal: DEFAULT_TARGET_TOTAL,
      pacingSeconds,
      startedAt: "2026-12-17T00:00:00Z",
      updatedAt: now,
    });
    saveWorld(worldPath, seeded);
    console.log(
      `Seeded ${worldPath}: ${seeded.count.toLocaleString("en-US")} stones (Bay ${String(seeded.latest.bay).padStart(2, "0")} · Pier ${seeded.latest.pier} · ${seeded.latest.type} ${seeded.latest.stoneId})`,
    );
    return;
  }

  if (command === "tick") {
    const world = existsSync(worldPath)
      ? loadWorld(worldPath)
      : createSeededWorld({ seed, pacingSeconds });
    const ticks = count ?? 1;
    let updated = world;
    for (let i = 0; i < ticks; i++) {
      updated = tickWorld(updated);
    }
    saveWorld(worldPath, updated);
    console.log(
      `Tick ${updated.count}: placed ${updated.latest.stoneId} (Bay ${String(updated.latest.bay).padStart(2, "0")} · Pier ${updated.latest.pier} · ${updated.latest.type})`,
    );
    return;
  }

  console.error(`Unknown command: ${command}. Expected "tick" or "seed".`);
  process.exitCode = 1;
}

main();
