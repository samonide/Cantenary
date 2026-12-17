import { buildBayPlan } from "./grammar.js";
import { createPrngState, nextRandom } from "./prng.js";
import type { Stone, WorldState } from "./types.js";

export const DEFAULT_SEED = 1163; // Notre-Dame cornerstone year
export const DEFAULT_TICK_INTERVAL_SECONDS = 300; // 5 minutes (matches GitHub Actions cron)
export const DEFAULT_HORIZON_YEAR = 2194;

export interface CreateWorldOptions {
  seed?: number;
  createdAt?: string;
  tickIntervalSeconds?: number;
  horizonYear?: number;
}

export function createInitialWorld(options: CreateWorldOptions = {}): WorldState {
  const createdAt = options.createdAt ?? new Date().toISOString();
  return {
    meta: {
      name: "Cantenary",
      version: 1,
      createdAt,
      updatedAt: createdAt,
      tickIntervalSeconds: options.tickIntervalSeconds ?? DEFAULT_TICK_INTERVAL_SECONDS,
      horizonYear: options.horizonYear ?? DEFAULT_HORIZON_YEAR,
    },
    tick: 0,
    prng: createPrngState(options.seed ?? DEFAULT_SEED),
    cursor: {
      bay: 1,
      stepInBay: 0,
    },
    stones: [],
  };
}

/**
 * Advances the cathedral by exactly one stone, deterministically updating
 * PRNG state, grammar cursor, and stone list. Pure function: does not mutate input.
 */
export function tickWorld(world: WorldState, timestamp?: string): WorldState {
  const placedAt = timestamp ?? new Date().toISOString();
  let { bay, stepInBay } = world.cursor;
  let plan = buildBayPlan(bay);

  while (stepInBay >= plan.length) {
    bay += 1;
    stepInBay = 0;
    plan = buildBayPlan(bay);
  }

  const planned = plan[stepInBay];
  if (!planned) {
    throw new Error(`Empty construction plan for bay ${bay}`);
  }

  const rand = nextRandom(world.prng);
  const nextTick = world.tick + 1;
  const stone: Stone = {
    id: `stone-${String(nextTick).padStart(6, "0")}`,
    tick: nextTick,
    placedAt,
    bay: planned.bay,
    part: planned.part,
    kind: planned.kind,
    position: planned.position,
    size: planned.size,
    rotation: planned.rotation,
    material: {
      variant: Math.round(rand.value * 10000) / 10000,
      courseY: planned.position[1],
    },
  };

  let nextBay = bay;
  let nextStep = stepInBay + 1;
  if (nextStep >= plan.length) {
    nextBay += 1;
    nextStep = 0;
  }

  return {
    meta: {
      ...world.meta,
      updatedAt: placedAt,
    },
    tick: nextTick,
    prng: rand.next,
    cursor: {
      bay: nextBay,
      stepInBay: nextStep,
    },
    stones: [...world.stones, stone],
  };
}

/**
 * Advances the world by `count` stones, backdating timestamps at `tickIntervalSeconds`
 * intervals ending at `endTimestamp` so a seeded cathedral has a realistic history.
 */
export function advanceWorld(
  world: WorldState,
  count: number,
  endTimestamp: string = new Date().toISOString(),
): WorldState {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`Invalid tick count: ${count}`);
  }
  const endMs = Date.parse(endTimestamp);
  if (Number.isNaN(endMs)) {
    throw new Error(`Invalid timestamp: ${endTimestamp}`);
  }
  const stepMs = world.meta.tickIntervalSeconds * 1000;
  let current = world;
  for (let i = 0; i < count; i++) {
    const stoneMs = endMs - (count - 1 - i) * stepMs;
    current = tickWorld(current, new Date(stoneMs).toISOString());
  }
  return current;
}

export function validateWorld(world: WorldState): void {
  if (!world || typeof world !== "object") {
    throw new Error("World state must be an object");
  }
  if (world.meta?.version !== 1) {
    throw new Error(`Unsupported world version: ${String(world.meta?.version)}`);
  }
  if (!Number.isInteger(world.tick) || world.tick < 0) {
    throw new Error(`Invalid tick: ${String(world.tick)}`);
  }
  if (!Array.isArray(world.stones) || world.stones.length !== world.tick) {
    throw new Error(
      `Stone count (${world.stones?.length}) does not match tick (${world.tick})`,
    );
  }
  if (world.cursor.bay < 1 || world.cursor.stepInBay < 0) {
    throw new Error(`Invalid cursor: bay=${world.cursor.bay}, step=${world.cursor.stepInBay}`);
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < world.stones.length; i++) {
    const stone = world.stones[i]!;
    if (stone.tick !== i + 1) {
      throw new Error(`Stone at index ${i} has non-monotonic tick ${stone.tick}`);
    }
    if (seenIds.has(stone.id)) {
      throw new Error(`Duplicate stone id: ${stone.id}`);
    }
    seenIds.add(stone.id);
    if (stone.position.some((v) => !Number.isFinite(v))) {
      throw new Error(`Non-finite position in ${stone.id}`);
    }
    if (stone.size.some((v) => !Number.isFinite(v) || v <= 0)) {
      throw new Error(`Invalid size in ${stone.id}`);
    }
    if (stone.material.variant < 0 || stone.material.variant >= 1) {
      throw new Error(`Invalid material variant in ${stone.id}`);
    }
  }
}
