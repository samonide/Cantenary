import { CATHEDRAL, materializeVisibleStones, planStoneAtTick } from "./grammar.js";
import { createPrngState, nextRandom } from "./prng.js";
import type { ApiStatePayload, LatestStoneSummary, Stone, WorldState } from "./types.js";

export const DEFAULT_SEED = 1163;
export const DEFAULT_INITIAL_COUNT = 48_240; // 4 completed lower bays + active Bay 05 scaffold
export const DEFAULT_TARGET_TOTAL = 5_000_000;
export const DEFAULT_PACING_SECONDS = 600; // 1 stone / 600s (10 min) = 52,560 stones/year
export const SECONDS_PER_YEAR = 365 * 24 * 3600;

export interface CreateWorldOptions {
  seed?: number;
  initialCount?: number;
  targetTotal?: number;
  pacingSeconds?: number;
  startedAt?: string;
  updatedAt?: string;
  demoPacing?: boolean;
}

/**
 * Honest completion year derived directly from (targetTotal - count) * pacingSeconds.
 * For 48,240 of 5,000,000 at 600s in 2026: 2026 + 94.21 yrs -> 2120.
 */
export function calculateHorizonYear(
  count: number,
  targetTotal: number,
  pacingSeconds: number,
  referenceIso: string,
): number {
  const refDate = new Date(referenceIso);
  const baseYear = Number.isNaN(refDate.getTime())
    ? new Date().getUTCFullYear()
    : refDate.getUTCFullYear();
  const remaining = Math.max(0, targetTotal - count);
  const yearsRemaining = (remaining * pacingSeconds) / SECONDS_PER_YEAR;
  return Math.floor(baseYear + yearsRemaining);
}

export function formatStoneId(tick: number): string {
  return `S-${String(tick).padStart(6, "0")}`;
}

export function createSeededWorld(options: CreateWorldOptions = {}): WorldState {
  const seed = options.seed ?? DEFAULT_SEED;
  const initialCount = options.initialCount ?? DEFAULT_INITIAL_COUNT;
  const targetTotal = options.targetTotal ?? DEFAULT_TARGET_TOTAL;
  const pacingSeconds = options.pacingSeconds ?? DEFAULT_PACING_SECONDS;
  const startedAt = options.startedAt ?? "2026-12-17T00:00:00Z";
  const updatedAt = options.updatedAt ?? "2026-12-18T00:00:00Z";

  // Advance PRNG deterministically to match the seeded stone index
  let prng = createPrngState(seed);
  const steps = Math.min(initialCount, 1024);
  for (let i = 0; i < steps; i++) {
    prng = nextRandom(prng).next;
  }

  const bay = Math.floor(Math.max(0, initialCount - 1) / CATHEDRAL.STONES_PER_BAY) + 1;
  const stepInBay = initialCount % CATHEDRAL.STONES_PER_BAY;
  const latestPlan = planStoneAtTick(initialCount);

  return {
    meta: {
      name: "Cantenary",
      version: 2,
      startedAt,
      updatedAt,
      pacingSeconds,
      targetTotal,
      ...(options.demoPacing ? { demoPacing: true } : {}),
    },
    seed: {
      algorithm: "mulberry32",
      seed,
      initialCount,
    },
    count: initialCount,
    prng,
    cursor: {
      bay,
      stepInBay,
    },
    latest: {
      stoneId: formatStoneId(initialCount),
      bay: latestPlan.bay,
      pier: latestPlan.pier,
      type: latestPlan.type,
      placedAt: updatedAt,
    },
    committedStones: [],
  };
}

/**
 * Advances the cathedral by exactly one permanent stone, deterministically updating
 * count, PRNG state, cursor, latest summary, and committedStones. Pure function.
 */
export function tickWorld(world: WorldState, timestamp?: string): WorldState {
  const placedAt = timestamp ?? new Date().toISOString();
  const nextCount = world.count + 1;
  const planned = planStoneAtTick(nextCount);
  const rand = nextRandom(world.prng);

  const stone: Stone = {
    id: formatStoneId(nextCount),
    tick: nextCount,
    placedAt,
    bay: planned.bay,
    pier: planned.pier,
    part: planned.part,
    type: planned.type,
    kind: planned.kind,
    position: planned.position,
    size: planned.size,
    rotation: planned.rotation,
    material: {
      variant: Math.round(rand.value * 10000) / 10000,
      courseY: planned.position[1],
    },
  };

  const nextBay = Math.floor((nextCount - 1) / CATHEDRAL.STONES_PER_BAY) + 1;
  const nextStepInBay = nextCount % CATHEDRAL.STONES_PER_BAY;

  return {
    meta: {
      ...world.meta,
      updatedAt: placedAt,
    },
    seed: world.seed,
    count: nextCount,
    prng: rand.next,
    cursor: {
      bay: nextBay,
      stepInBay: nextStepInBay,
    },
    latest: {
      stoneId: stone.id,
      bay: stone.bay,
      pier: stone.pier,
      type: stone.type,
      placedAt,
    },
    committedStones: [...world.committedStones, stone],
  };
}

/**
 * Returns up to `limit` newest stone summaries (newest-first).
 * Backfills downward from `world.seed.initialCount` without duplicating committed ticks,
 * anchoring synthetic backfill timestamps to `world.latest.placedAt`.
 */
export function getRecentStones(world: WorldState, limit = 10): LatestStoneSummary[] {
  if (limit <= 0) return [];

  const committed: LatestStoneSummary[] = world.committedStones
    .slice(-limit)
    .reverse()
    .map((s) => ({
      stoneId: s.id,
      bay: s.bay,
      pier: s.pier,
      type: s.type,
      placedAt: s.placedAt,
    }));

  const needed = limit - committed.length;
  if (needed <= 0) {
    return committed;
  }

  const parsedAnchor = Date.parse(world.latest.placedAt);
  const fallbackAnchor = Date.parse(world.meta.updatedAt);
  const anchorMs = Number.isFinite(parsedAnchor)
    ? parsedAnchor
    : Number.isFinite(fallbackAnchor)
      ? fallbackAnchor
      : 0;
  const pacingMs = world.meta.pacingSeconds * 1000;

  const startTick = Math.min(world.seed.initialCount, world.count);
  const minTick = Math.max(1, world.count - limit + 1);

  for (let tick = startTick; tick >= minTick && committed.length < limit; tick--) {
    const planned = planStoneAtTick(tick);
    const stepIndex = world.count - tick;
    const placedAt = new Date(anchorMs - stepIndex * pacingMs).toISOString();
    committed.push({
      stoneId: formatStoneId(tick),
      bay: planned.bay,
      pier: planned.pier,
      type: planned.type,
      placedAt,
    });
  }

  return committed;
}

export function toApiStatePayload(
  world: WorldState,
  serverNow: string = new Date().toISOString(),
): ApiStatePayload {
  const visible = materializeVisibleStones(world);
  const latestStone = visible[visible.length - 1];
  return {
    count: world.count,
    targetTotal: world.meta.targetTotal,
    pacingSeconds: world.meta.pacingSeconds,
    startedAt: world.meta.startedAt,
    serverNow,
    ...(world.meta.demoPacing ? { demoPacing: true } : {}),
    latest: world.latest,
    ...(latestStone ? { latestStone } : {}),
    recent: getRecentStones(world, 10),
  };
}

export function validateWorld(world: WorldState): void {
  if (!world || typeof world !== "object") {
    throw new Error("World state must be an object");
  }
  if (world.meta?.version !== 2) {
    throw new Error(`Unsupported world version: ${String(world.meta?.version)}`);
  }
  if (!Number.isInteger(world.count) || world.count < 1) {
    throw new Error(`Invalid count: ${String(world.count)}`);
  }
  if (!Number.isInteger(world.seed?.initialCount) || world.seed.initialCount < 1) {
    throw new Error(`Invalid seed.initialCount: ${String(world.seed?.initialCount)}`);
  }
  if (!Array.isArray(world.committedStones)) {
    throw new Error("committedStones must be an array");
  }
  const expectedCount = world.seed.initialCount + world.committedStones.length;
  if (world.count !== expectedCount) {
    throw new Error(
      `count (${world.count}) does not match seed.initialCount + committedStones (${expectedCount})`,
    );
  }
  if (world.meta.targetTotal < world.count) {
    throw new Error("targetTotal must be >= count");
  }
  if (!Number.isFinite(world.meta.pacingSeconds) || world.meta.pacingSeconds <= 0) {
    throw new Error("pacingSeconds must be positive");
  }
  if (!world.latest?.stoneId || world.latest.bay < 1) {
    throw new Error("Invalid latest stone summary");
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < world.committedStones.length; i++) {
    const stone = world.committedStones[i]!;
    const expectedTick = world.seed.initialCount + i + 1;
    if (stone.tick !== expectedTick) {
      throw new Error(`Committed stone at index ${i} has non-monotonic tick ${stone.tick}`);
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
