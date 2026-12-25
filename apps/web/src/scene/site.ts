/**
 * Where each day's stone goes, and the way it is brought there. The low walls that tie the feet of
 * the nave columns together are going up in several bays at once, and the days are shared out
 * between them: consecutive stones are never in the same wall.
 */
import * as THREE from "three";

export const BAY = 16;
/** The line of the nave columns, either side of the middle. */
export const WALL_X = 15;
export const SLOTS = 9;
export const PITCH = 0.98;
/** Today's wall for each day of the round, as bay * 2 + side. */
const ROUND = [0, 5, 2, 7, 4, 1, 6, 3] as const;

export interface Site {
  /** -1 to the left of the nave, 1 to the right, walking in. */
  side: number;
  /** Down the nave (negative). */
  z: number;
}

export interface Wall extends Site {
  /** Stones already on it, today's left out. */
  laid: number;
}

const slotZ = (slot: number) => (slot - (SLOTS - 1) / 2) * -PITCH;

/** Middles of the four bays being worked in when building has got to `w`. */
function bays(w: number): number[] {
  const nearest = Math.round(-w / BAY - 0.5);
  return [-2, -1, 0, 1].map((i) => -(Math.max(2, nearest) + i + 0.5) * BAY);
}

/** The walls as they stand before stone number `count` is set, and where that one goes. */
export function siteOf(count: number, w: number): { today: Site; walls: Wall[] } {
  const day = Math.max(0, count - 1);
  const turn = day % ROUND.length;
  const slot = Math.floor(day / ROUND.length) % SLOTS;
  const middles = bays(w);
  const walls = middles.flatMap((z, bay) =>
    [-1, 1].map((side, s) => ({ side, z, laid: ROUND.indexOf((bay * 2 + s) as (typeof ROUND)[number]) < turn ? slot + 1 : slot })),
  );
  const { side, z } = walls[ROUND[turn]!]!;
  return { today: { side, z: z + slotZ(slot) }, walls };
}

export const stoneZ = (wall: Wall, slot: number): number => wall.z + slotZ(slot);

/** The trodden line down the nave. The same curve is in the light shader. */
export const trailX = (z: number): number => 1.6 + 1.2 * Math.sin(z * 0.047);

const START = 60;
const LEAVE = 7;
const SQUARE_X = 8;

/** The way from the west down the nave, then round to meet the wall square on. */
export class Way {
  /** x, z and distance so far, in the world. */
  readonly points: THREE.Vector3[] = [];
  readonly length: number;
  /** Distance at which the way leaves the trodden line. */
  readonly turnsAt: number;

  constructor(readonly site: Site) {
    const { side, z } = site;
    const line: [number, number][] = [];
    for (let d = START; d > LEAVE; d -= 1) line.push([trailX(z + d), z + d]);
    const trodden = line.length;
    const from = trailX(z + LEAVE);
    const drift = trailX(z + LEAVE - 1) - from;
    const curve = new THREE.CubicBezierCurve(
      new THREE.Vector2(from, z + LEAVE),
      new THREE.Vector2(from + drift * 5, z + LEAVE - 5),
      new THREE.Vector2(side * (SQUARE_X - 4.5), z),
      new THREE.Vector2(side * SQUARE_X, z),
    );
    for (const p of curve.getSpacedPoints(16)) line.push([p.x, p.y]);
    line.push([side * WALL_X, z]);
    let gone = 0;
    line.forEach(([x, pz], i) => {
      const last = this.points[i - 1];
      if (last) gone += Math.hypot(x - last.x, pz - last.y);
      this.points.push(new THREE.Vector3(x, pz, gone));
    });
    this.length = gone;
    this.turnsAt = this.points[trodden]!.z;
  }

  /** Distance along the way at which it is still `gap` metres short of the middle of the wall. */
  short(gap: number): number {
    return this.length - gap;
  }

  at(distance: number): { x: number; z: number; yaw: number } {
    const p = this.points;
    let i = p.findIndex((q) => q.z > distance) - 1;
    if (i === -2) i = p.length - 2;
    i = Math.max(0, i);
    const a = p[i]!, b = p[i + 1]!;
    const t = (distance - a.z) / (b.z - a.z);
    const heading = (j: number) => {
      const from = p[Math.max(0, j - 1)]!, to = p[Math.min(p.length - 1, j + 1)]!;
      return Math.atan2(to.x - from.x, to.y - from.y);
    };
    const [h, k] = i === p.length - 2 ? [heading(i + 1), heading(i + 1)] : [heading(i), heading(i + 1)];
    const turn = Math.atan2(Math.sin(k - h), Math.cos(k - h));
    return { x: a.x + (b.x - a.x) * t, z: a.y + (b.y - a.y) * t, yaw: h + turn * Math.min(1, Math.max(0, t)) };
  }
}
