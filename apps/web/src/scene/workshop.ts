/**
 * The day's work: one stone dragged in on a sledge, pushed off onto the wall it belongs to, and
 * the empty sledge dragged away again.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Dog, Passenger, snowman, type DogMood } from "./company.js";
import { seeded } from "./land.js";
import { Mason, type Activity } from "./mason.js";
import { KIND, beam, block, group, mesh, span } from "./parts.js";
import { COURSE, PITCH, SLOTS, Way, siteOf, stoneAt, type Site, type Wall } from "./site.js";

export type WorkshopSound = "haul" | "set";

const STONE = { along: 0.95, high: COURSE, deep: 0.62 };
/** The first course, and so the deck of the sledge: a stone slides from one to the other. */
const BED = 0.36;
const BED_HALF = 0.4;
/** The sledge, about its middle: runners reach further back than the deck, to stand between. */
const NOSE = 0.6;
const TAIL = -0.75;
const RUNNER = 0.44;
const RIDE = NOSE - STONE.deep / 2;
/** From the mason to the middle of the sledge when roped to it. */
const ROPE = 1.95;
/** From the stone's back to the feet of whoever is pushing it. */
const ARM = 0.62;

/* Distances short of the middle of the wall. */
const MASON_STOPS = BED_HALF + 0.5;
const SLEDGE_STOPS = MASON_STOPS + ROPE;
const SLEDGE_TOUCHES = BED_HALF + NOSE;
const FEET_LIMIT = SLEDGE_TOUCHES - RIDE + STONE.deep / 2 + 0.26;
const PUSH_FROM = SLEDGE_STOPS - RIDE + STONE.deep / 2 + ARM;

const SPEED = 0.82;
const AWAY_SPEED = 0.95;
const START_BACK = 36;
const ROUND = 5.5;
const PUSH = 8;
const ADMIRE = 10;
/** The ramp to the higher courses: level by the wall for this far, then down at this slope. */
const LEVEL = 4.3;
const SLOPE = 0.31;
const RAMP = { west: 1.55, east: -1.85 };

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export class Workshop {
  readonly root = new THREE.Group();
  readonly mason: Mason;
  /** The lantern on the sledge. */
  readonly lantern = new THREE.Vector3();
  /** Everything that moves, so it can be left out of the cached sun shadow. */
  readonly moving: THREE.Object3D[];
  readonly stone: THREE.Mesh;
  readonly sledge: THREE.Group;
  site: Site = { side: 1, x: 15, z: -40, rise: 0 };
  way = new Way(this.site);
  /** The furthest along the way the sledge has been: where its tracks end. */
  reached = 0;
  onSound: (sound: WorkshopSound) => void = () => {};

  /** Where the visitor is looking from. */
  readonly visitor = new THREE.Vector3();
  private readonly dog: Dog;
  private readonly passenger: Passenger;
  private readonly snowman = snowman();
  private readonly walls = new THREE.Group();
  private readonly ramp = new THREE.Group();
  private readonly ropes: THREE.Mesh[];
  private readonly lamp: THREE.Group;
  private readonly post: THREE.Group;
  /** Seconds into the day's work. */
  private at = 0;
  private clock = 0;
  private progress = 0;
  private stage = "";
  private from = 0;

  constructor() {
    this.root.add(this.walls, this.ramp, this.snowman);
    this.mason = new Mason(this.root);
    this.stone = mesh(this.root, block(STONE.along, STONE.high, STONE.deep, 0.022), KIND.LOAD);
    this.sledge = group(this.root);
    for (const x of [-RUNNER, RUNNER]) {
      const runner = [[TAIL - 0.12, 0.3], [TAIL, 0.1], [TAIL + 0.15, 0.045], [NOSE - 0.2, 0.045], [NOSE - 0.06, 0.12], [NOSE, 0.26]] as const;
      runner.slice(1).forEach(([z, y], i) => beam(this.sledge, [x, runner[i]![1], runner[i]![0]], [x, y, z], 0.036));
      beam(this.sledge, [x, 0.27, TAIL - 0.08], [x, 0.27, NOSE], 0.03);
      for (const z of [-0.45, -0.02, 0.42]) beam(this.sledge, [x, 0.05, z], [x, 0.27, z], 0.028);
    }
    for (let i = 0; i < 4; i++) {
      mesh(this.sledge, new THREE.BoxGeometry(RUNNER * 2 + 0.1, 0.05, 0.14), KIND.WOOD, [0, BED - 0.03, NOSE - 0.09 - i * 0.155]);
    }
    this.post = group(this.sledge);
    this.lamp = this.buildLantern();
    this.passenger = new Passenger(this.post, [-RUNNER, 1.46, TAIL + 0.1]);
    this.dog = new Dog(this.root);
    this.sledge.rotation.order = this.stone.rotation.order = "YXZ";
    // each side: sledge to shoulder, shoulder to fist
    this.ropes = [0, 1, 2, 3].map(() => mesh(this.root, new THREE.CylinderGeometry(0.019, 0.019, 1, 6), KIND.LINEN));
    this.moving = [this.mason.root, this.dog.root, this.stone, this.sledge, ...this.ropes];
    this.setDay(1, -40);
  }

  get phase(): string {
    return this.stage;
  }

  /** `count` is the number of the newest stone laid; `w` how far down the nave work has got. */
  setDay(count: number, w: number): void {
    const { today, walls } = siteOf(count, w);
    this.site = today;
    this.way = new Way(today);
    this.from = this.way.turnsAt - (START_BACK - 7);
    // the lantern rides on the far side, behind the mason
    this.post.scale.x = -today.side;
    this.build(walls);
    this.buildRamp();
    this.snowman.position.set(today.side * (today.x - 6.4), 0, today.z - 4.2);
    this.snowman.rotation.y = today.side * 0.25;
    this.begin();
  }

  setWinter(winter: boolean): void {
    this.snowman.visible = winter;
  }

  /** The visitor tapped on the picture. Only the dog takes any notice. */
  call(): void {
    this.dog.call();
  }

  /** Starts the day again: the stone is still on the sledge, up the nave. */
  begin(): void {
    this.at = 0;
    this.reached = 0;
  }

  /** The work keeps in step with the camera, so that it is there to be seen. */
  follow(progress: number): void {
    if (progress < 0.3 && this.progress >= 0.3) this.begin();
    this.progress = progress;
  }

  private get hauled(): number {
    return (this.way.short(MASON_STOPS) - this.from) / SPEED;
  }

  /** When the stone is home, in seconds into the work. */
  get setAt(): number {
    return this.hauled + ROUND + PUSH;
  }

  private get leavesAt(): number {
    return this.setAt + ADMIRE;
  }

  /** The earliest and latest the work may be at while the camera is where it is. */
  private pace(): [number, number] {
    const { hauled, setAt, leavesAt, progress } = this;
    const corner = (this.way.turnsAt - this.from) / SPEED;
    const steps: [number, number, number][] = [
      [0.3, 0, 3],
      [0.44, 7, 14],
      [0.53, corner - 3, corner + 1],
      [0.585, hauled - 3.5, leavesAt],
      [0.64, hauled + ROUND, leavesAt],
      [0.665, setAt - 1.5, leavesAt],
      [0.7, setAt + 2, leavesAt],
      [0.72, leavesAt, Infinity],
    ];
    if (progress <= steps[0]![0]) return [0, 0];
    const i = steps.findIndex(([p]) => p >= progress);
    if (i < 0) return [leavesAt, Infinity];
    const a = steps[i - 1]!, b = steps[i]!;
    const t = (progress - a[0]) / (b[0] - a[0]);
    return [mix(a[1], b[1], t), b[2] === Infinity || a[2] === leavesAt ? a[2] : mix(a[2], b[2], t)];
  }

  update(dt: number): void {
    this.clock += dt;
    const before = this.at;
    const [least, most] = this.pace();
    // a visitor who hurries ahead finds the work further on
    if (this.at < least - 5) this.at = least - 5;
    const waiting = this.at >= most && (this.at < this.hauled || this.at >= this.leavesAt - 0.01);
    if (!waiting) {
      this.at += dt * (this.at < least ? 2 : 1);
      if (before < this.leavesAt && most <= this.leavesAt) this.at = Math.min(this.at, this.leavesAt);
    }
    this.play(this.at, waiting, dt, this.at - before);
    if (before < this.setAt && this.at >= this.setAt && this.at - before < 1) this.onSound("set");
    const moving = this.at < this.hauled || (this.at > this.hauled + ROUND && this.at < this.setAt);
    if (!waiting && moving && Math.floor(this.at / 2.6) !== Math.floor(before / 2.6)) this.onSound("haul");
  }

  private play(k: number, waiting: boolean, dt: number, passed: number): void {
    const { way, hauled, setAt, leavesAt } = this;
    const { side } = this.site;
    const jumped = passed > 1;
    const inward = side * (Math.PI / 2);
    let activity: Activity;
    let sledge = way.short(SLEDGE_TOUCHES);
    let mood: DogMood = "sitting";
    let beside: { x: number; z: number } = this.place(2.5, -1.4);
    let look = inward - side * 0.5;
    let stoneShort = 0;
    let feet: { x: number; z: number };
    let yaw = inward;
    let rope: "ahead" | "behind" | null = null;

    if (k < hauled) {
      const d = this.from + k * SPEED;
      const p = way.at(d);
      feet = p;
      yaw = p.yaw;
      // the dog ranges ahead and waits
      const ahead = way.at(Math.min(d + 1.3 + Math.sin(this.clock * 0.4) * 0.6, way.short(2.5)));
      beside = { x: ahead.x + Math.cos(ahead.yaw) * side * 1.25, z: ahead.z - Math.sin(ahead.yaw) * side * 1.25 };
      look = waiting ? p.yaw + Math.PI : p.yaw;
      mood = waiting ? "sitting" : "trotting";
      sledge = d - ROPE;
      activity = waiting ? "breathing" : "hauling";
      rope = "ahead";
      this.stage = "bringing today's stone";
    } else if (k < hauled + ROUND) {
      // the rope is let go, and round the near side to stand behind the stone
      sledge = way.short(SLEDGE_STOPS);
      const t = (k - hauled) / ROUND;
      const line = [[MASON_STOPS, 0], [MASON_STOPS + 0.25, 1.05], [PUSH_FROM - 0.2, 1.05], [PUSH_FROM + 0.25, 0.1], [PUSH_FROM, 0]] as const;
      const lengths = line.slice(1).map(([x, z], i) => Math.hypot(x - line[i]![0], z - line[i]![1]));
      let left = ease(t * 1.06) * lengths.reduce((a, b) => a + b);
      let i = 0;
      while (i < lengths.length - 1 && left > lengths[i]!) left -= lengths[i++]!;
      const f = Math.min(1, left / lengths[i]!);
      const [ax, az] = line[i]!, [bx, bz] = line[i + 1]!;
      feet = this.place(mix(ax, bx, f), mix(az, bz, f));
      const facing = Math.atan2(-(bx - ax) * side, bz - az);
      yaw = i === lengths.length - 1 ? inward : facing;
      activity = "walking";
      this.stage = "going round";
    } else if (k < leavesAt) {
      const t = Math.min(1, (k - hauled - ROUND) / PUSH);
      // sledge and stone together as far as the wall, a breath, then the stone alone
      const first = ease(t / 0.55), then = ease((t - 0.62) / 0.36);
      const s = mix(SLEDGE_STOPS, SLEDGE_TOUCHES, first);
      sledge = way.short(s);
      stoneShort = mix(s - RIDE, 0, then);
      const behind = Math.max(FEET_LIMIT, stoneShort + STONE.deep / 2 + ARM);
      const back = ease((k - setAt - 0.6) / 1.8);
      feet = this.place(mix(behind, SLEDGE_TOUCHES + ROPE, back), 0);
      activity = k < setAt + 0.6 ? "pushing" : back < 1 ? "walking" : "looking";
      if (k > setAt + 4.4) {
        // it turns out someone was watching
        yaw = Math.atan2(this.visitor.x - feet.x, this.visitor.z - feet.z);
        activity = k < setAt + 8 ? "waving" : "resting";
      }
      this.stage = k < setAt ? "setting it" : "set";
    } else if (waiting) {
      feet = this.place(SLEDGE_TOUCHES + ROPE, 0);
      activity = "resting";
      this.stage = "set";
    } else {
      const last = way.short(SLEDGE_TOUCHES + ROPE);
      const d = Math.max(2, last - (k - leavesAt) * AWAY_SPEED);
      const p = way.at(d);
      feet = p;
      yaw = p.yaw + Math.PI;
      sledge = d + ROPE;
      activity = d > 2 ? "hauling" : "resting";
      mood = "riding";
      rope = "behind";
      this.stage = "going back";
    }

    const man = this.mason.root;
    const was = man.position.clone();
    man.position.set(feet.x, this.height(feet), feet.z);
    const turn = Math.atan2(Math.sin(yaw - man.rotation.y), Math.cos(yaw - man.rotation.y));
    man.rotation.y += turn * (jumped ? 1 : 1 - Math.exp(-dt * 6));

    const s = way.at(sledge);
    const [nose, tail] = [NOSE, TAIL].map((z) => this.height({ x: s.x + Math.sin(s.yaw) * z, z: s.z + Math.cos(s.yaw) * z })) as [number, number];
    this.sledge.rotation.set(-Math.atan2(nose - tail, NOSE - TAIL), s.yaw, 0);
    this.sledge.position.set(s.x, mix(tail, nose, -TAIL / (NOSE - TAIL)), s.z);
    if (k < leavesAt) this.reached = Math.max(this.reached, sledge);

    const riding = k < hauled + ROUND;
    if (riding) {
      this.sledge.updateMatrixWorld(true);
      this.sledge.localToWorld(this.stone.position.set(0, BED + STONE.high / 2, RIDE));
      this.stone.rotation.copy(this.sledge.rotation);
    } else {
      this.stone.position.set(side * (this.site.x - stoneShort), this.site.rise + BED + STONE.high / 2, this.site.z);
      this.stone.rotation.set(0, inward, 0);
    }

    this.root.updateMatrixWorld(true);
    const palms = [-1, 1].map((i) => {
      // left and right as the mason has them, facing the wall
      const face = this.stone.position.x - side * (STONE.deep / 2 + 0.035);
      return new THREE.Vector3(face, this.site.rise + BED + STONE.high * 0.72, this.site.z - i * side * 0.2);
    }) as [THREE.Vector3, THREE.Vector3];
    this.mason.pose(activity, this.clock, dt, jumped ? 0 : was.distanceTo(man.position), palms);
    this.hang(rope);
    const spot = new THREE.Vector3(beside.x, this.height(beside), beside.z);
    if (mood === "riding") {
      this.sledge.updateMatrixWorld(true);
      this.sledge.localToWorld(spot.set(0, BED, NOSE - 0.32));
      look = s.yaw + Math.PI;
    }
    const watch = man.position.clone().setY(man.position.y + 1.3);
    this.dog.update(mood, spot, look, watch, this.visitor, this.clock, dt, jumped);
    this.passenger.update(this.clock);
    this.lamp.rotation.x = Math.sin(this.clock * 2.2) * (rope ? 0.07 : 0.015);
    this.lamp.updateWorldMatrix(true, false);
    this.lamp.localToWorld(this.lantern.set(0, -0.3, 0));
  }

  /** A point this far short of the wall, and this far towards the west of the stone's place. */
  private place(short: number, west: number): { x: number; z: number } {
    return { x: this.site.side * (this.site.x - short), z: this.site.z + west };
  }

  /** What is underfoot: the snow, or the ramp. */
  private height({ x, z }: { x: number; z: number }): number {
    const { side, rise } = this.site;
    const west = z - this.site.z;
    if (!rise || west > RAMP.west || west < RAMP.east) return 0;
    const short = this.site.x - x * side;
    return Math.min(rise, Math.max(0, rise - (short - LEVEL) * SLOPE));
  }

  private hang(rope: "ahead" | "behind" | null): void {
    this.ropes.forEach((r) => (r.visible = rope !== null));
    if (!rope) return;
    this.mason.root.updateWorldMatrix(true, true);
    [-1, 1].forEach((side, i) => {
      const [yoke, fist] = this.mason.rope(side);
      const end = rope === "ahead" ? new THREE.Vector3(side * RUNNER, 0.25, NOSE) : new THREE.Vector3(-side * RUNNER, 0.27, TAIL - 0.08);
      span(this.ropes[i * 2]!, this.sledge.localToWorld(end), yoke);
      span(this.ropes[i * 2 + 1]!, yoke, fist);
    });
  }

  /** Boards on trestles, moved every morning to wherever the stone is going. */
  private buildRamp(): void {
    this.ramp.children.forEach((m) => (m as THREE.Mesh).geometry.dispose());
    this.ramp.clear();
    const { side, x, z, rise } = this.site;
    if (!rise) return;
    const at = (short: number, y: number, west: number): [number, number, number] => [side * (x - short), y, z + west];
    const foot = LEVEL + rise / SLOPE;
    const random = seeded(Math.round(z * 10));
    const boards = 9;
    const wide = (RAMP.west - RAMP.east) / boards;
    const board = (from: number, to: number, high: number, low: number, west: number) => {
      const m = mesh(this.ramp, new THREE.BoxGeometry(wide - 0.025, 0.05, Math.hypot(to - from, high - low)), KIND.WOOD, at((from + to) / 2, (high + low) / 2 - 0.03, west));
      m.rotation.order = "YXZ";
      m.rotation.set(-Math.atan2(high - low, to - from), side * (Math.PI / 2), 0);
    };
    for (let i = 0; i < boards; i++) {
      const west = RAMP.east + (i + 0.5) * wide;
      board(BED_HALF + 0.04 + random() * 0.05, LEVEL, rise, rise, west);
      board(LEVEL, foot + random() * 0.15, rise, 0, west);
    }
    for (const short of [0.7, 2.5, LEVEL, LEVEL + (foot - LEVEL) * 0.45]) {
      const top = Math.min(rise, rise - (short - LEVEL) * SLOPE) - 0.09;
      if (top < 0.15) continue;
      beam(this.ramp, at(short, top, RAMP.east + 0.05), at(short, top, RAMP.west - 0.05), 0.05);
      for (const west of [RAMP.east + 0.2, RAMP.west - 0.2]) {
        beam(this.ramp, at(short - 0.12, 0, west), at(short, top, west), 0.045);
        beam(this.ramp, at(short + 0.12, 0, west), at(short, top, west), 0.045);
      }
    }
  }

  /** The low walls: a footing from column to column, and the stones set on it so far. */
  private build(walls: Wall[]): void {
    this.walls.children.forEach((m) => (m as THREE.Mesh).geometry.dispose());
    this.walls.clear();
    const random = seeded(31);
    const bed = block(PITCH - 0.015, BED, BED_HALF * 2, 0.02);
    const stone = block(STONE.along, STONE.high, STONE.deep, 0.022);
    const lay = (g: THREE.BufferGeometry, x: number, y: number, z: number, skew: number) =>
      g.clone().rotateY(Math.PI / 2 + (random() - 0.5) * skew).translate(x, y, z);
    const first: THREE.BufferGeometry[] = [];
    const second: THREE.BufferGeometry[] = [];
    for (const wall of walls) {
      const x = wall.side * wall.x;
      for (let i = 0; i < SLOTS; i++) first.push(lay(bed, x, BED / 2, wall.z + (i - (SLOTS - 1) / 2) * PITCH, 0.012));
      for (let i = 0; i < wall.laid; i++) {
        const at = stoneAt(wall, i);
        second.push(lay(stone, x, at.rise + BED + STONE.high / 2, at.z, 0.03));
      }
    }
    mesh(this.walls, mergeGeometries(first), KIND.STONE);
    if (second.length) mesh(this.walls, mergeGeometries(second), KIND.LOAD);
    bed.dispose();
    stone.dispose();
    [...first, ...second].forEach((g) => g.dispose());
  }

  /** A post on the sledge's tail, and the lantern swinging from it. Returns the part that swings. */
  private buildLantern(): THREE.Group {
    const z = TAIL + 0.1;
    beam(this.post, [-RUNNER, 0.25, z], [-RUNNER, 1.45, z], 0.022);
    beam(this.post, [-RUNNER, 1.42, z], [-RUNNER - 0.24, 1.46, z], 0.016);
    const lamp = group(this.post, [-RUNNER - 0.22, 1.45, z]);
    beam(lamp, [0, 0, 0], [0, -0.14, 0], 0.006, KIND.CLOTH);
    mesh(lamp, new THREE.CylinderGeometry(0.06, 0.06, 0.17, 6), KIND.GLOW, [0, -0.3, 0]);
    for (const end of [-1, 1]) {
      mesh(lamp, new THREE.ConeGeometry(0.1, 0.07, 6), KIND.CLOTH, [0, -0.3 + end * 0.11, 0], [end < 0 ? Math.PI : 0, 0, 0]);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const [x, d] = [Math.cos(a) * 0.066, Math.sin(a) * 0.066];
      beam(lamp, [x, -0.39, d], [x, -0.21, d], 0.007, KIND.CLOTH);
    }
    return lamp;
  }
}
