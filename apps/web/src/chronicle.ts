/** Pure rules for time: years, generations of masons, seasons, daylight, return visits. */
export interface Mason {
  name: string;
  from: number;
  /** Year they died and the next took over. */
  to: number;
  beard: boolean;
}

// The stones already standing when the ledger began were laid by those before.
const FIRST_YEAR = 1894;
const TENURE = 44;
const FIRST_AGE = 24;
const NAMES = ["Aldous", "Maren", "Ivo", "Wren", "Osric", "Hedda", "Bram", "Sefa", "Corin", "Ilse"];

export function fractionalYear(ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  return year + (ms - start) / (Date.UTC(year + 1, 0, 1) - start);
}

function masonByIndex(index: number): Mason {
  const from = FIRST_YEAR + index * TENURE;
  return { name: NAMES[index % NAMES.length]!, from, to: from + TENURE, beard: index % 2 === 0 };
}

export function masonAt(year: number) {
  const index = Math.max(0, Math.floor((year - FIRST_YEAR) / TENURE));
  const mason = masonByIndex(index);
  return { ...mason, index, age: Math.floor(FIRST_AGE + Math.max(0, year - mason.from)) };
}

/** The most recent predecessors, oldest first. */
export function gravesAt(year: number, limit = 6): Mason[] {
  const { index } = masonAt(year);
  const first = Math.max(0, index - limit);
  return Array.from({ length: index - first }, (_, i) => masonByIndex(first + i));
}

export type Season = "winter" | "spring" | "summer" | "autumn";

/** Northern-hemisphere calendar seasons. `month` is 0-11. */
export function seasonOf(month: number): Season {
  if (month >= 2 && month <= 4) return "spring";
  if (month >= 5 && month <= 7) return "summer";
  if (month >= 8 && month <= 10) return "autumn";
  return "winter";
}

export interface Daylight {
  sunDir: [number, number, number];
  sun: number;
  ambient: number;
  sky: number;
  lantern: number;
  /** 0 by day, 1 in full night. */
  night: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Light for a local clock hour (0-24). The sun keeps to one side so the nave stays legible. */
export function daylightAt(hour: number): Daylight {
  const elevation = Math.sin(((hour - 6) / 12) * Math.PI); // 1 at noon, -1 at midnight
  const night = clamp01((0.12 - elevation) / 0.45);
  const low = 1 - clamp01(elevation);
  const x = mix(0.66, 0.5, night);
  const y = night > 0.5 ? 0.62 : mix(0.15, 0.42, clamp01(elevation * 1.2));
  const z = hour >= 6 && hour < 13 ? -0.5 : -0.62;
  const len = Math.hypot(x, y, z);
  return {
    sunDir: [x / len, y / len, z / len],
    sun: mix(mix(2.6, 2.4, low), 0.62, night),
    ambient: mix(1.4, 0.66, night),
    sky: mix(mix(1, 0.82, low), 0.24, night),
    lantern: mix(1, 1.9, night),
    night,
  };
}

export interface Visit {
  count: number;
  at: number;
}

const MIN_AWAY_MS = 5 * 60 * 1000;

export function awayMessage(last: Visit | null, count: number, nowMs: number): string | null {
  if (!last || !Number.isFinite(last.count) || nowMs - last.at < MIN_AWAY_MS) return null;
  const stones = count - last.count;
  if (stones <= 0) return "Since you were last here, nothing. It waited.";
  const noun = stones === 1 ? "stone" : "stones";
  return `Since you were last here, ${stones.toLocaleString("en-US")} ${noun}.`;
}

/** Between two lights, `t` from 0 to 1. */
export function blendDaylight(a: Daylight, b: Daylight, t: number): Daylight {
  const dir = a.sunDir.map((v, i) => mix(v, b.sunDir[i]!, t));
  const len = Math.hypot(...dir);
  return {
    sunDir: [dir[0]! / len, dir[1]! / len, dir[2]! / len],
    sun: mix(a.sun, b.sun, t),
    ambient: mix(a.ambient, b.ambient, t),
    sky: mix(a.sky, b.sky, t),
    lantern: mix(a.lantern, b.lantern, t),
    night: mix(a.night, b.night, t),
  };
}
