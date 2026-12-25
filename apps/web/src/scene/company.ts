/** Those who keep the mason company and do no work: a sheepdog, a rook and, in winter, a snowman. */
import * as THREE from "three";
import { KIND, beam, block, group, mesh } from "./parts.js";

export type DogMood = "trotting" | "sitting" | "riding";

const HIP = 0.43;

function ball(parent: THREE.Object3D, kind: number, at: [number, number, number], size: [number, number, number], tilt = 0): THREE.Mesh {
  const m = mesh(parent, new THREE.SphereGeometry(1, 20, 14), kind, at, [tilt, 0, 0]);
  m.scale.set(...size);
  return m;
}

export class Dog {
  readonly root: THREE.Group;
  private readonly body: THREE.Group;
  private readonly head: THREE.Group;
  private readonly tail: THREE.Group;
  private readonly legs: { hip: THREE.Group; knee: THREE.Group; hind: boolean }[] = [];
  private stride = 0;
  private sat = 0;
  private called = 0;

  constructor(parent: THREE.Object3D) {
    this.root = group(parent);
    // pivots at the hips, so that sitting is a tilt
    this.body = group(this.root, [0, HIP, -0.2]);
    const b = this.body;
    ball(b, KIND.CLOTH, [0, 0.0, 0.02], [0.105, 0.125, 0.17]);
    ball(b, KIND.CLOTH, [0, 0.0, 0.2], [0.11, 0.125, 0.22]);
    ball(b, KIND.CLOTH, [0, 0.02, 0.38], [0.12, 0.15, 0.16]);
    ball(b, KIND.LINEN, [0, -0.02, 0.45], [0.085, 0.14, 0.11]);
    ball(b, KIND.CLOTH, [0, 0.12, 0.47], [0.075, 0.13, 0.085], 0.6);
    this.head = group(b, [0, 0.24, 0.55]);
    const h = this.head;
    ball(h, KIND.CLOTH, [0, 0, 0], [0.074, 0.074, 0.09]);
    ball(h, KIND.LINEN, [0, -0.02, 0.1], [0.036, 0.034, 0.08], 0.12);
    ball(h, KIND.CLOTH, [0, -0.012, 0.177], [0.016, 0.014, 0.014]);
    for (const s of [-1, 1]) {
      const ear = mesh(h, new THREE.ConeGeometry(0.032, 0.085, 8), KIND.CLOTH, [s * 0.052, 0.078, -0.02], [-0.25, 0, -s * 0.35]);
      ear.scale.z = 0.5;
    }
    this.tail = group(b, [0, 0.05, -0.12]);
    ball(this.tail, KIND.CLOTH, [0, -0.02, -0.12], [0.035, 0.04, 0.14], 0.25);
    ball(this.tail, KIND.CLOTH, [0, 0.0, -0.27], [0.042, 0.045, 0.1], 0.5);
    ball(this.tail, KIND.LINEN, [0, 0.05, -0.36], [0.026, 0.028, 0.05], 0.7);
    for (const hind of [false, true]) {
      for (const s of [-1, 1]) {
        const hip = group(b, [s * 0.075, -0.03, hind ? 0 : 0.38]);
        mesh(hip, new THREE.CylinderGeometry(hind ? 0.055 : 0.042, 0.028, 0.2, 10), KIND.CLOTH, [0, -0.1, 0]);
        const knee = group(hip, [0, -0.2, 0]);
        mesh(knee, new THREE.CylinderGeometry(0.027, 0.02, 0.19, 8), hind ? KIND.CLOTH : KIND.LINEN, [0, -0.09, 0]);
        ball(knee, KIND.LINEN, [0, -0.185, 0.018], [0.026, 0.018, 0.04]);
        this.legs.push({ hip, knee, hind });
      }
    }
  }

  /** Someone out there made a noise. */
  call(): void {
    this.called = 2.6;
  }

  /** Goes to `target`, looks at `watch`, and at `visitor` when called. All in the world. */
  update(mood: DogMood, target: THREE.Vector3, yaw: number, watch: THREE.Vector3, visitor: THREE.Vector3, time: number, dt: number, jump: boolean): void {
    this.called = Math.max(0, this.called - dt);
    const root = this.root;
    const step = target.clone().sub(root.position);
    const away = Math.hypot(step.x, step.z);
    const was = root.position.clone();
    if (jump) root.position.copy(target);
    else root.position.addScaledVector(step, Math.min(1 - Math.exp(-dt * 5), (dt * 2.6) / Math.max(step.length(), 1e-6)));
    const moved = jump ? 0 : Math.hypot(root.position.x - was.x, root.position.z - was.z);
    this.stride += moved * 11;
    const going = away > 0.12 && mood !== "riding";
    const facing = going && moved > 1e-4 ? Math.atan2(step.x, step.z) : yaw;
    const turn = Math.atan2(Math.sin(facing - root.rotation.y), Math.cos(facing - root.rotation.y));
    root.rotation.y += turn * (jump ? 1 : 1 - Math.exp(-dt * 6));

    const sitting = mood !== "trotting" && !going;
    this.sat += ((sitting ? 1 : 0) - this.sat) * (jump ? 1 : 1 - Math.exp(-dt * 6));
    const s = this.sat;
    const hop = this.called > 0 ? Math.abs(Math.sin(this.called * 6)) * 0.07 * (1 - s) : 0;
    const bounce = Math.abs(Math.sin(this.stride)) * 0.02 * (1 - s);
    this.body.position.y = HIP - s * 0.27 + bounce + hop;
    this.body.rotation.x = -s * 0.78;
    this.legs.forEach(({ hip, knee, hind }, i) => {
      const beat = Math.sin(this.stride + (i === 0 || i === 3 ? 0 : Math.PI)) * Math.min(1, moved / Math.max(dt, 1e-3));
      const swing = beat * 0.5 * (1 - s);
      hip.rotation.x = swing + (hind ? s * -0.55 : s * 0.78);
      knee.rotation.x = Math.max(0, -swing) * 0.9 + (hind ? s * 1.35 : 0);
    });
    const glad = this.called > 0 || mood === "riding" ? 1 : 0.35;
    this.tail.rotation.set(-0.5 * (1 - s) + s * 0.75, Math.sin(time * (glad > 0.5 ? 15 : 6)) * 0.5 * glad, 0);

    root.updateWorldMatrix(true, true);
    const eye = this.body.worldToLocal((this.called > 0 ? visitor : watch).clone()).sub(this.head.position);
    const side = THREE.MathUtils.clamp(Math.atan2(eye.x, eye.z), -1.2, 1.2);
    const up = THREE.MathUtils.clamp(Math.atan2(eye.y, Math.hypot(eye.x, eye.z)), -0.5, 0.7);
    const k = 1 - Math.exp(-dt * 5);
    this.head.rotation.order = "YXZ";
    this.head.rotation.y += (side - this.head.rotation.y) * k;
    this.head.rotation.x += (-up - this.head.rotation.x) * k;
    this.head.rotation.z += ((this.called > 0 ? 0.35 : 0) - this.head.rotation.z) * k;
  }
}

/** Rides on the lantern post, looking about in jerks as rooks do. */
export class Passenger {
  private readonly root: THREE.Group;
  private readonly head: THREE.Group;

  constructor(parent: THREE.Object3D, at: [number, number, number]) {
    this.root = group(parent, at);
    ball(this.root, KIND.CLOTH, [0, 0.1, 0], [0.055, 0.06, 0.11], -0.5);
    ball(this.root, KIND.CLOTH, [0, 0.045, -0.13], [0.032, 0.014, 0.08], -0.55);
    for (const s of [-1, 1]) beam(this.root, [s * 0.02, 0, 0], [s * 0.02, 0.06, 0], 0.005, KIND.CLOTH);
    this.head = group(this.root, [0, 0.185, 0.07]);
    ball(this.head, KIND.CLOTH, [0, 0, 0], [0.036, 0.036, 0.042]);
    mesh(this.head, new THREE.ConeGeometry(0.013, 0.075, 6), KIND.LINEN, [0, -0.006, 0.066], [Math.PI / 2, 0, 0]);
  }

  update(time: number): void {
    const glance = Math.floor(time * 0.9);
    const look = Math.sin(glance * 12.9) * 1.3;
    this.head.rotation.y += (look - this.head.rotation.y) * 0.35;
    this.root.rotation.y = Math.sin(Math.floor(time / 7) * 4.1) * 0.9;
  }
}

/** Someone had a spare hour. The hat is an offcut. */
export function snowman(): THREE.Group {
  const man = new THREE.Group();
  ball(man, KIND.SNOW, [0, 0.34, 0], [0.44, 0.4, 0.43]);
  ball(man, KIND.SNOW, [0.01, 0.88, 0], [0.31, 0.29, 0.3]);
  ball(man, KIND.SNOW, [0, 1.29, 0.01], [0.21, 0.2, 0.2]);
  const hat = mesh(man, block(0.36, 0.17, 0.26, 0.015), KIND.LOAD, [0.02, 1.53, 0], [0.04, 0.3, -0.09]);
  hat.name = "hat";
  mesh(man, new THREE.ConeGeometry(0.024, 0.2, 7), KIND.WOOD, [0, 1.28, 0.28], [Math.PI / 2, 0, 0]);
  for (const s of [-1, 1]) {
    ball(man, KIND.CLOTH, [s * 0.075, 1.35, 0.18], [0.022, 0.022, 0.016]);
    beam(man, [s * 0.26, 0.95, 0], [s * 0.72, 1.2 + s * 0.08, 0.08], 0.014);
    beam(man, [s * 0.6, 1.13 + s * 0.06, 0.06], [s * 0.7, 1.33, 0.02], 0.008);
  }
  for (const y of [0.98, 0.86, 0.74]) ball(man, KIND.CLOTH, [0.01, y, 0.295], [0.02, 0.02, 0.014]);
  return man;
}
