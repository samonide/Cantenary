export type Vec3 = [number, number, number];

export type StoneKind =
  | "plinth"
  | "pier"
  | "buttress"
  | "arch"
  | "keystone"
  | "flyer"
  | "clerestory"
  | "vault"
  | "pinnacle"
  | "spire";

export interface StoneMaterial {
  /** Deterministic 0..1 tonal variation for per-instance shader jitter. */
  variant: number;
  /** Elevation in meters used by the vertical weathering shader term. */
  courseY: number;
}

export interface Stone {
  id: string;
  tick: number;
  placedAt: string;
  bay: number;
  pier: "North" | "South" | "Center";
  part: string;
  type: string;
  kind: StoneKind;
  position: Vec3;
  size: Vec3;
  rotation: Vec3;
  material: StoneMaterial;
}

export interface PrngState {
  algorithm: "mulberry32";
  seed: number;
  state: number;
}

export interface SeedSpec {
  algorithm: "mulberry32";
  seed: number;
  initialCount: number;
}

export interface GrammarCursor {
  /** 1-based bay currently receiving stones. */
  bay: number;
  /** Zero-based index into the bay's stone counter (0 .. STONES_PER_BAY - 1). */
  stepInBay: number;
}

export interface LatestStoneSummary {
  stoneId: string;
  bay: number;
  pier: string;
  type: string;
  placedAt: string;
}

export interface WorldMeta {
  name: string;
  version: 2;
  startedAt: string;
  updatedAt: string;
  pacingSeconds: number;
  targetTotal: number;
  demoPacing?: boolean;
}

/**
 * Compact persisted world ledger (world/state.json).
 * The 48,240 seeded stones are generated deterministically from `seed`;
 * every post-seed commit is permanently appended to `committedStones`.
 */
export interface WorldState {
  meta: WorldMeta;
  seed: SeedSpec;
  count: number;
  prng: PrngState;
  cursor: GrammarCursor;
  latest: LatestStoneSummary;
  committedStones: Stone[];
}

/** Public HTTP / SSE API contract (§4.2). */
export interface ApiStatePayload {
  count: number;
  targetTotal: number;
  pacingSeconds: number;
  startedAt: string;
  serverNow: string;
  demoPacing?: boolean;
  latest: LatestStoneSummary;
  /** Latest stone geometry so SSE clients can animate arrivals without re-fetching full ledger. */
  latestStone?: Stone;
  /** Up to 10 newest stones (newest-first) for the Chronicle stone log. */
  recent?: LatestStoneSummary[];
}

export type CameraBand = "floor" | "arcade" | "clerestory" | "spire";

export interface CameraPreset {
  band: CameraBand;
  eyeY: number;
  targetY: number;
  standoff: number;
}

export interface ConstructionSite {
  activeBay: number;
  activeBayZ: number;
  completedBays: number;
  activePart: string;
  lanternPosition: Vec3;
  newestStone: Stone;
}
