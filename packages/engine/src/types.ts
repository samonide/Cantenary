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
  part: string;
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

export interface GrammarCursor {
  /** 1-based bay currently receiving stones. */
  bay: number;
  /** Zero-based index into the deterministic stone plan of the current bay. */
  stepInBay: number;
}

export interface WorldMeta {
  name: string;
  version: 1;
  createdAt: string;
  updatedAt: string;
  tickIntervalSeconds: number;
  horizonYear: number;
}

export interface WorldState {
  meta: WorldMeta;
  tick: number;
  prng: PrngState;
  cursor: GrammarCursor;
  stones: Stone[];
}

export interface ConstructionSite {
  activeBay: number;
  activeBayZ: number;
  completedBays: number;
  activePart: string;
  lanternPosition: Vec3;
  newestStone: Stone | null;
}
