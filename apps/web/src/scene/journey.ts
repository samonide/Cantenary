/** The one shot: where the camera is, what it sees and what light it sees it in, by scroll. */
import * as THREE from "three";
import { groundAt } from "./land.js";
import type { Site } from "./site.js";

export interface Shot {
  eye: THREE.Vector3;
  at: THREE.Vector3;
  /** Hour of the staged day. */
  hour: number;
  /** Vertical angle of view, degrees, on a wide screen. */
  fov: number;
}

type Key = [t: number, eye: [number, number, number], at: [number, number, number], hour: number, fov: number];

/** The middle of the shot goes to wherever today's stone is being set. */
function keys({ side: s, z: w, x, rise }: Site): Key[] {
  const hill = groundAt(52, 205);
  const field = groundAt(-46, 168);
  return [
    [0, [52, hill + 7, 205], [2, 24, 0], 7.6, 48],
    [0.1, [24, 7, 138], [1, 14, 0], 8.2, 48],
    [0.2, [4, 2, 62], [0, 13, 8], 9, 54],
    [0.28, [1.2, 1.9, 27], [0, 12, 6], 9.8, 58],
    [0.35, [0.4, 2, 6], [0, 7, -40], 10.6, 58],
    [0.44, [-2.6, 1.9, -15], [6, 13, -41], 11.5, 56],
    [0.53, [1.2 + s * 0.5, 1.8, w + 21], [1.2 + s * 1.5, 1.7, w], 12.5, 48],
    [0.6, [s * (x - 7.4), 1.45 + rise * 0.5, w + 7.8], [s * (x - 4.2), 1 + rise * 0.8, w - 0.2], 13, 40],
    [0.67, [s * (x - 8.4), 1.6 + rise * 0.6, w + 5.4], [s * (x - 2.2), 1 + rise * 0.85, w - 0.3], 13.8, 37],
    [0.73, [s * 6, 20, w + 21], [s * 9, 0, w - 6], 14.6, 52],
    [0.8, [6, 92, w + 62], [0, 0, w - 34], 15.4, 52],
    [0.86, [74, 34, 52], [22, 6, -8], 16.4, 48],
    [0.91, [60.5, 2.1, 21], [35, 4.5, 1], 17.1, 50],
    [0.95, [62, 9, 84], [4, 13, 0], 17.8, 46],
    [1, [-46, field + 4, 168], [2, 38, -10], 18.4, 46],
  ];
}

/** Smooth through every key with no overshoot in time (cubic Hermite, finite-difference tangents). */
function curve(ks: Key[], i: number, t: number, read: (k: Key) => number): number {
  const a = ks[i]!, b = ks[i + 1]!;
  const slope = (j: number) => {
    const p = ks[Math.max(0, j - 1)]!, n = ks[Math.min(ks.length - 1, j + 1)]!;
    if (j === 0 || j === ks.length - 1) return 0;
    const m = ks[j]!;
    const before = (read(m) - read(p)) / (m[0] - p[0]);
    const after = (read(n) - read(m)) / (n[0] - m[0]);
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  };
  const h = b[0] - a[0], s = (t - a[0]) / h, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * read(a) + (s3 - 2 * s2 + s) * h * slope(i) + (3 * s2 - 2 * s3) * read(b) + (s3 - s2) * h * slope(i + 1);
}

export function shotAt(progress: number, site: Site): Shot {
  const ks = keys(site);
  const t = Math.min(1, Math.max(0, progress));
  let i = ks.findIndex((k, j) => j + 1 < ks.length && t <= ks[j + 1]![0]);
  if (i < 0) i = ks.length - 2;
  const at = (part: 1 | 2) => new THREE.Vector3(...([0, 1, 2] as const).map((c) => curve(ks, i, t, (k) => k[part][c])));
  return { eye: at(1), at: at(2), hour: curve(ks, i, t, (k) => k[3]), fov: curve(ks, i, t, (k) => k[4]) };
}
