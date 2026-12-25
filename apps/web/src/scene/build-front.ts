/**
 * Maps the share of stones laid to a "build front". A point is built when
 * height / SLOPE + distance-from-west-end < front (see the BUILT shader chunk).
 * The mapping is weighted by real surface area, so 1% of stones looks like 1%.
 */
export const SLOPE = 1.05;
const BIN = 0.5;
const COMPLETE = 2000;

export function createFrontMap(triangles: readonly Float32Array[]): (fraction: number) => number {
  const bins: number[] = [];
  let total = 0;
  for (const p of triangles) {
    for (let i = 0; i + 8 < p.length; i += 9) {
      const ux = p[i + 3]! - p[i]!, uy = p[i + 4]! - p[i + 1]!, uz = p[i + 5]! - p[i + 2]!;
      const vx = p[i + 6]! - p[i]!, vy = p[i + 7]! - p[i + 1]!, vz = p[i + 8]! - p[i + 2]!;
      const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      const y = (p[i + 1]! + p[i + 4]! + p[i + 7]!) / 3;
      const z = (p[i + 2]! + p[i + 5]! + p[i + 8]!) / 3;
      const bin = Math.max(0, Math.floor((y / SLOPE + Math.max(-z, 0)) / BIN));
      bins[bin] = (bins[bin] ?? 0) + area;
      total += area;
    }
  }
  return (fraction) => {
    if (fraction >= 1) return COMPLETE;
    let wanted = Math.max(0, fraction) * total;
    for (let i = 0; i < bins.length; i++) {
      const area = bins[i] ?? 0;
      if (area > 0 && wanted <= area) return (i + wanted / area) * BIN;
      wanted -= area;
    }
    return COMPLETE;
  };
}
