/** Banker, unfinished pier, scaffold, crane and the daily hoist. */
import * as THREE from "three";
import { Mason, type Activity } from "./mason.js";
import { lump, seeded } from "./land.js";
import { KIND, beam, block, group, mesh, span } from "./parts.js";

export type WorkshopSound = "chisel" | "hoist" | "set";

/** Where the mason stands to work, stops to rest by the lantern, and turns on the way to the wheel. */
const BANKER = new THREE.Vector3(-5.2, 0, 0.55);
const STAND_BACK = 0.18;
const ASIDE = new THREE.Vector3(-5.55, 0, -0.2);
const CORNER = new THREE.Vector3(-4.98, 0, -0.65);
/** The block being dressed: it sits on the trestle, a little ahead of the mason. */
export const BANKER_STONE = {
  centre: new THREE.Vector3(BANKER.x + 0.98, 0.78, BANKER.z),
  size: new THREE.Vector3(0.7, 0.55, 1.15),
};
const WINCH = new THREE.Vector3(2.7, 0, -0.6);
const MAST_X = 3.1;
const MAST_Z = -2.3;
const TOP_Y = 4.3;
const ASIDE_Y = 0.29 + 4 * 0.58;
const slotX = (slot: number) => -1.66 + slot * 1.08;

/** Seconds into a hoist at which each thing happens. */
const WALKED = 4;
const LIFTED = 10;
const ACROSS = 12;
const ASIDEED = 14;
const LINGERED = 16;
export const HOIST_SECONDS = 21;

/** The quiet round between stones: carve, step aside to rest, look up. */
const IDLE_ROUND = 78;
const SIT_AT = 44;
const RISE_AT = 56.5;
const STEP = 1.5;
function idleActivity(t: number): Activity {
  const k = t % IDLE_ROUND;
  if (k < SIT_AT) return "carving";
  if (k < SIT_AT + STEP) return "walking";
  if (k < RISE_AT) return "resting";
  if (k < RISE_AT + STEP) return "walking";
  if (k < 66) return "looking";
  return "carving";
}

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const CHIPS = 40;

export class Workshop {
  readonly root = new THREE.Group();
  readonly mason: Mason;
  /** Lantern position, local to the workshop. */
  readonly lantern = new THREE.Vector3(-6.55, 1.75, 1.35);
  /** Everything that moves, so it can be left out of the cached sun shadow. */
  readonly moving: THREE.Object3D[];
  onSound: (sound: WorkshopSound) => void = () => {};

  private readonly slots: THREE.Mesh[];
  private readonly load: THREE.Mesh;
  private readonly rope: THREE.Mesh;
  private readonly slings: THREE.Mesh[];
  private readonly wheel: THREE.Group;
  private readonly chips: THREE.Points;
  private readonly chipVelocity = Array.from({ length: CHIPS }, () => new THREE.Vector3());
  private count = 1;
  private clock = 0;
  private hoistAt: number | null = null;
  private stage = "";

  constructor() {
    const fixed = group(this.root);
    this.mason = new Mason(this.root);
    this.mason.root.position.copy(BANKER);
    this.mason.root.rotation.y = Math.PI / 2;

    // banker: the stone being dressed, on its trestle
    mesh(fixed, block(1.15, 0.55, 0.7, 0.02), KIND.STONE, BANKER_STONE.centre.toArray(), [0, Math.PI / 2, 0]);
    for (const a of [-0.45, 0.45]) {
      for (const b of [-0.24, 0.24]) {
        beam(fixed, [BANKER_STONE.centre.x + b * 1.2, 0, BANKER.z + a * 1.15], [BANKER_STONE.centre.x + b, 0.5, BANKER.z + a], 0.05);
      }
    }
    // spoil: thick under the banker, thinning out
    const random = seeded(9);
    for (let i = 0; i < 70; i++) {
      const a = random() * Math.PI * 2;
      const r = random() ** 0.7 * 1.5;
      const size = 0.018 + random() ** 5 * 0.08;
      mesh(fixed, lump(size, random), KIND.STONE, [BANKER_STONE.centre.x + Math.cos(a) * r, size * 0.3, BANKER.z + 0.25 + Math.sin(a) * r * 0.8], [0, a, 0]);
    }

    // the pier being raised
    for (let course = 0; course < 4; course++) {
      for (let i = 0; i < 4 - (course % 2); i++) {
        mesh(fixed, block(1.06, 0.57, 0.95, 0.018), KIND.STONE, [-2.2 + i * 1.08 + (course % 2) * 0.54, 0.29 + course * 0.58, -3]);
      }
      // half blocks close the ends of every other course
      if (course % 2) for (const x of [-2.47, 1.31]) mesh(fixed, block(0.52, 0.57, 0.95, 0.018), KIND.STONE, [x, 0.29 + course * 0.58, -3]);
    }
    this.slots = [0, 1, 2].map((i) => mesh(this.root, block(1.06, 0.57, 0.95, 0.018), KIND.STONE, [slotX(i), ASIDE_Y, -3]));

    // scaffold and ladder
    for (const x of [-2.9, -0.4, 1.7]) for (const z of [-3.75, -4.9]) beam(fixed, [x, 0, z], [x, 4.6, z], 0.07);
    for (const y of [1.9, 3.6]) {
      for (let i = 0; i < 4; i++) mesh(fixed, new THREE.BoxGeometry(4.9, 0.06, 0.25), KIND.WOOD, [-0.6, y, -3.85 - i * 0.29]);
      beam(fixed, [-3, y - 0.1, -3.75], [1.8, y - 0.1, -3.75], 0.05);
    }
    beam(fixed, [-2.9, 0, -4.9], [-0.4, 3.6, -4.9], 0.04);
    for (const x of [-0.14, 0.14]) beam(fixed, [1.95 + x, 0, -3.4], [1.95 + x, 3.7, -4.1], 0.04);
    for (let y = 0.3; y < 3.6; y += 0.33) beam(fixed, [1.81, y, -3.4 - y * 0.19], [2.09, y, -3.4 - y * 0.19], 0.022);

    // crane
    beam(fixed, [MAST_X, 0, MAST_Z], [MAST_X, 6.4, MAST_Z], 0.16);
    beam(fixed, [MAST_X, 6.2, MAST_Z], [-1.9, 6, -3], 0.11);
    beam(fixed, [MAST_X, 3.9, MAST_Z], [0.9, 6.1, -2.75], 0.08);
    for (const s of [-1, 1]) beam(fixed, [MAST_X, 2.4, MAST_Z], [MAST_X + s * 1.3, 0, MAST_Z - 0.9], 0.09);
    beam(fixed, [MAST_X, 6.4, MAST_Z], [MAST_X + 2.4, 0, MAST_Z - 1.8], 0.02, KIND.LINEN);
    this.wheel = group(this.root, [WINCH.x, 1.05, -1.35]);
    mesh(this.wheel, new THREE.TorusGeometry(0.72, 0.055, 8, 32), KIND.WOOD);
    for (let i = 0; i < 4; i++) mesh(this.wheel, new THREE.BoxGeometry(1.44, 0.06, 0.06), KIND.WOOD, [0, 0, 0], [0, 0, (i * Math.PI) / 4]);
    beam(fixed, [WINCH.x, 1.05, -1.35], [MAST_X, 1.05, MAST_Z], 0.07);
    this.load = mesh(this.root, block(1.04, 0.56, 0.95, 0.025), KIND.LOAD);
    this.rope = mesh(this.root, new THREE.CylinderGeometry(0.018, 0.018, 1, 5), KIND.LINEN);
    this.slings = [0, 1].map(() => mesh(this.root, new THREE.CylinderGeometry(0.014, 0.014, 1, 4), KIND.LINEN));

    this.buildLantern(fixed);

    const positions = new THREE.BufferAttribute(new Float32Array(CHIPS * 3), 3);
    const chipGeometry = new THREE.BufferGeometry().setAttribute("position", positions);
    this.chips = new THREE.Points(chipGeometry, new THREE.PointsMaterial({ color: 0xbbbbbb, size: 0.02 }));
    this.chips.frustumCulled = false;

    this.moving = [this.mason.root, this.wheel, this.load, this.rope, ...this.slings, ...this.slots];
  }

  /** Chips are unlit specks drawn after the light pass. */
  get particles(): THREE.Points {
    return this.chips;
  }

  get phase(): string {
    return this.stage;
  }

  /** `count` is the number of the newest stone laid. */
  setCount(count: number): void {
    this.count = Math.max(1, count);
  }

  /** Raise and set the newest stone. Ignored while one is already on the rope. */
  hoist(): void {
    if (this.hoistAt === null) this.hoistAt = this.clock;
  }

  update(dt: number): void {
    this.clock += dt;
    let k = this.hoistAt === null ? -1 : this.clock - this.hoistAt;
    if (k >= HOIST_SECONDS) {
      this.hoistAt = null;
      k = -1;
    }
    const hoisting = k >= 0;
    const slot = (this.count - 1) % 3;
    const laid = !hoisting || k >= ASIDEED;
    this.slots.forEach((s, i) => (s.visible = i < slot || (i === slot && laid)));

    const activity: Activity = !hoisting
      ? idleActivity(this.clock)
      : k < WALKED || k >= LINGERED
        ? "walking"
        : k < ASIDEED
          ? "winding"
          : "looking";
    this.stage = !hoisting
      ? { carving: "dressing the next stone", resting: "resting", looking: "looking up", walking: "", winding: "" }[activity]
      : k < WALKED ? "walking to the wheel" : k < ASIDEED ? "a stone is rising" : "set";

    this.placeMason(k, activity, dt);
    if (this.mason.pose(activity, this.clock, dt)) this.strike();
    this.updateHoist(k, slot, dt);
    this.updateChips(dt);
  }

  private placeMason(k: number, activity: Activity, dt: number): void {
    const man = this.mason.root;
    const target = BANKER.clone();
    let yaw = Math.PI / 2;
    if (k >= 0) {
      const walk = k < LINGERED ? ease(k / WALKED) : 1 - ease((k - LINGERED) / (HOIST_SECONDS - LINGERED));
      // round the back of the banker, not through it
      const first = BANKER.distanceTo(CORNER);
      const length = first + CORNER.distanceTo(WINCH);
      const gone = walk * length;
      if (gone < first) target.lerp(CORNER, gone / first);
      else target.lerpVectors(CORNER, WINCH, (gone - first) / (length - first));
      yaw = Math.PI;
    } else {
      const t = this.clock % IDLE_ROUND;
      const sat = t < SIT_AT || t >= RISE_AT + STEP ? 0 : ease((t - SIT_AT) / STEP) * (1 - ease((t - RISE_AT) / STEP));
      // off the work they stand back from the block, so their arms can fall clear of it
      if (activity !== "carving") target.x -= STAND_BACK;
      target.lerp(ASIDE, sat);
      if (activity === "resting") yaw = -0.9;
    }
    const step = target.clone().sub(man.position);
    if (activity === "walking" && step.lengthSq() > 1e-6) yaw = Math.atan2(step.x, step.z);
    // stepping in is slower than raising the tools; stepping back is quick
    man.position.addScaledVector(step, 1 - Math.exp(-dt * (activity === "carving" ? 3.5 : 14)));
    const swing = Math.atan2(Math.sin(yaw - man.rotation.y), Math.cos(yaw - man.rotation.y));
    man.rotation.y += swing * (1 - Math.exp(-dt * 9));
  }

  private updateHoist(k: number, slot: number, dt: number): void {
    const onHook = k >= 0 && k < ASIDEED;
    const tx = slotX(slot);
    let x = 0.9;
    let y = 0.29;
    if (k >= WALKED && k < LIFTED) y += (TOP_Y - y) * ease((k - WALKED) / (LIFTED - WALKED));
    else if (k >= LIFTED && k < ACROSS) {
      y = TOP_Y;
      x += (tx - x) * ease((k - LIFTED) / (ACROSS - LIFTED));
    } else if (k >= ACROSS) {
      x = tx;
      y = TOP_Y + (ASIDE_Y - TOP_Y) * ease((k - ACROSS) / (ASIDEED - ACROSS));
    }
    const sway = onHook && k >= WALKED ? Math.sin(this.clock * 1.7) * 0.05 : 0;
    // Between hoists the next block waits on the ground under the hook.
    this.load.visible = onHook || k < 0;
    this.load.position.set(x + sway, y, k < LIFTED ? -1.9 : -1.9 - 1.1 * ease((k - LIFTED) / (ACROSS - LIFTED)));

    const carrying = this.load.visible;
    const hook = carrying
      ? new THREE.Vector3(this.load.position.x, y + 0.75, this.load.position.z)
      : new THREE.Vector3(tx, Math.min(5, ASIDE_Y + 0.8 + (k - ASIDEED)), -3);
    span(this.rope, new THREE.Vector3(hook.x, 6.05, hook.z), hook);
    this.slings.forEach((sling, i) => {
      sling.visible = carrying;
      span(sling, hook, new THREE.Vector3(this.load.position.x + (i ? 0.4 : -0.4), y + 0.28, this.load.position.z));
    });
    if (k >= WALKED && k < ASIDEED) {
      this.wheel.rotation.z -= dt * 1.5;
      if (Math.floor(k / 1.2) !== Math.floor((k - dt) / 1.2)) this.onSound("hoist");
    }
    if (k >= ASIDEED && k - dt < ASIDEED) this.onSound("set");
  }

  private strike(): void {
    const at = this.mason.contact;
    const x = BANKER.x + at.z;
    const z = BANKER.z - at.x;
    const positions = this.chips.geometry.getAttribute("position") as THREE.BufferAttribute;
    this.chipVelocity.forEach((v, i) => {
      positions.setXYZ(i, x, at.y + 0.02, z);
      v.set(Math.random() - 0.5, Math.random() * 0.9, -Math.random() * 0.6).multiplyScalar(1.6);
    });
    this.onSound("chisel");
  }

  private updateChips(dt: number): void {
    const positions = this.chips.geometry.getAttribute("position") as THREE.BufferAttribute;
    this.chipVelocity.forEach((v, i) => {
      v.y -= 6 * dt;
      let y = positions.getY(i) + v.y * dt;
      if (y < 0.03) {
        y = 0.03;
        v.set(0, 0, 0);
      }
      positions.setXYZ(i, positions.getX(i) + v.x * dt, y, positions.getZ(i) + v.z * dt);
    });
    positions.needsUpdate = true;
    this.chips.position.copy(this.root.position);
  }

  private buildLantern(fixed: THREE.Object3D): void {
    const { x, y, z } = this.lantern;
    beam(fixed, [x - 0.45, 0, z], [x - 0.45, 2.3, z], 0.035);
    beam(fixed, [x - 0.45, 2.25, z], [x + 0.05, 2.2, z], 0.022);
    beam(fixed, [x, 2.2, z], [x, 1.98, z], 0.008, KIND.CLOTH);
    mesh(fixed, new THREE.CylinderGeometry(0.11, 0.11, 0.28, 6), KIND.GLOW, [x, y, z]);
    for (const side of [-1, 1]) {
      mesh(fixed, new THREE.ConeGeometry(0.17, 0.1, 6), KIND.CLOTH, [x, y + side * 0.17, z], [side < 0 ? Math.PI : 0, 0, 0]);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const px = x + Math.cos(a) * 0.12;
      const pz = z + Math.sin(a) * 0.12;
      beam(fixed, [px, y - 0.15, pz], [px, y + 0.15, pz], 0.012, KIND.CLOTH);
    }
  }
}
