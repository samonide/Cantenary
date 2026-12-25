/**
 * Where each day's stone goes, and the way it is brought there.
 *
 * Eight walls between the nave columns go up together, and the days are shared out between them,
 * so consecutive stones are never in the same wall. A wall gets a stone every eighth day, course
 * upon course; when all eight are topped out, work moves on to the next four bays, and when it has
 * been down the whole nave it comes back to thicken them. No stone is taken away for some 23 years:
 * by then the walls are as thick as the columns, count as part of them, and a new set is begun.
 */
import * as THREE from "three";

export const BAY = 16;
/** The line of the nave columns, either side of the middle. */
export const WALL_X = 15;
export const SLOTS = 9;
export const COURSES = 4;
export const PITCH = 0.98;
export const COURSE = 0.42;
/** From one thickness of a wall to the next, and how many bays the nave has. */
const THICKNESS = 0.64;
const THICKEST = 6;
const NAVE = 24;
const TOGETHER = 4;
/** Stones already up when the ledger opened; the days are counted from there. */
const OPENED = 48_240;
/** Today's wall for each day of the round, as bay * 2 + side. */
const ROUND = [0, 5, 2, 7, 4, 1, 6, 3] as const;
const TOPPED_OUT = SLOTS * COURSES;

export interface Site {
  /** -1 to the left of the nave, 1 to the right, walking in. */
  side: number;
  /** From the middle of the nave to the middle of the stone. */
  x: number;
  /** Down the nave (negative). */
  z: number;
  /** Height of the courses it goes on top of. */
  rise: number;
}

export interface Wall {
  side: number;
  x: number;
  z: number;
  /** Stones already on it, today's left out. */
  laid: number;
}

/** Joints never line up from one course to the next. */
export function stoneAt(wall: Wall, n: number): Site {
  const course = Math.floor(n / SLOTS);
  const along = ((n % SLOTS) - (SLOTS - 1) / 2) * -PITCH + (course % 2 ? 0.24 : -0.24);
  return { side: wall.side, x: wall.x, z: wall.z + along, rise: course * COURSE };
}

/** The walls as they stand before stone number `count` is set, and where that one goes. */
export function siteOf(count: number, w: number): { today: Site; walls: Wall[] } {
  const day = Math.max(0, count - 1 - OPENED);
  const turn = day % ROUND.length;
  const each = Math.floor(day / ROUND.length);
  const stage = Math.floor(each / TOPPED_OUT);
  const first = Math.max(2, Math.round(-w / BAY - 0.5)) - 2;
  const stretches = Math.max(1, Math.floor((NAVE - first) / TOGETHER));
  const walls: Wall[] = [];
  let today: Site | undefined;
  for (let s = stage - (stage % (stretches * THICKEST)); s <= stage; s++) {
    const x = WALL_X - (Math.floor(s / stretches) % THICKEST) * THICKNESS;
    for (let i = 0; i < TOGETHER * 2; i++) {
      const bay = first + (s % stretches) * TOGETHER + Math.floor(i / 2);
      const done = s < stage ? TOPPED_OUT : (each % TOPPED_OUT) + (ROUND.indexOf(i as (typeof ROUND)[number]) < turn ? 1 : 0);
      const wall = { side: i % 2 ? 1 : -1, x, z: -(bay + 0.5) * BAY, laid: done };
      walls.push(wall);
      if (s === stage && i === ROUND[turn]) today = stoneAt(wall, wall.laid);
    }
  }
  return { today: today!, walls };
}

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
    const { side, z, x } = site;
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
    line.push([side * x, z]);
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
