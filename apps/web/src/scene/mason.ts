/** The mason: a jointed figure whose pose eases toward whatever they are doing. */
import * as THREE from "three";
import { KIND, beam, group, material, mesh } from "./parts.js";

export type Activity = "carving" | "walking" | "winding" | "resting" | "looking";

function limb(parent: THREE.Object3D, top: number, bottom: number, length: number) {
  mesh(parent, new THREE.CylinderGeometry(top, bottom, length, 10), KIND.CLOTH, [0, -length / 2, 0]);
  mesh(parent, new THREE.SphereGeometry(bottom, 10, 8), KIND.CLOTH, [0, -length, 0]);
}

/** A lathe profile rippled into cloth folds. */
function folds(profile: [number, number][], count: number, depth: number): THREE.BufferGeometry {
  const geometry = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 40);
  const p = geometry.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const f = 1 + depth * Math.sin(Math.atan2(x, z) * count + y * 3) * (1.1 - Math.min(1, y));
    p.setXYZ(i, x * f, y, z * f * 0.8);
  }
  geometry.computeVertexNormals();
  return geometry;
}

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const STRIKE_PERIOD = 1.25;

export class Mason {
  readonly root: THREE.Group;
  private readonly body: THREE.Group;
  private readonly torso: THREE.Group;
  private readonly head: THREE.Group;
  private readonly legs: { hip: THREE.Group; knee: THREE.Group }[];
  private readonly arms: { shoulder: THREE.Group; elbow: THREE.Group }[];
  private readonly beard: THREE.Mesh;
  private readonly tools: THREE.Object3D[];
  private stoop = 0;
  private beat = -1;

  constructor(parent: THREE.Object3D) {
    this.root = group(parent);
    this.body = group(this.root);
    this.legs = [-1, 1].map((side) => {
      const hip = group(this.body, [side * 0.11, 0.92, 0]);
      limb(hip, 0.1, 0.075, 0.44);
      const knee = group(hip, [0, -0.44, 0]);
      limb(knee, 0.078, 0.058, 0.42);
      mesh(knee, new THREE.CapsuleGeometry(0.075, 0.14, 4, 10), KIND.WOOD, [0, -0.44, 0.06], [Math.PI / 2, 0, 0]);
      return { hip, knee };
    });

    this.torso = group(this.body, [0, 0.92, 0]);
    const t = this.torso;
    mesh(t, folds([[0.001, -0.3], [0.28, -0.3], [0.21, -0.05], [0.18, 0.05], [0.215, 0.3], [0.235, 0.46], [0.17, 0.57], [0.07, 0.62], [0.001, 0.63]], 11, 0.07), KIND.CLOTH);
    // apron, belt, pouch, shoulder cape
    mesh(t, new THREE.CylinderGeometry(0.19, 0.285, 0.62, 20, 1, true, -1, 2), KIND.WOOD, [0, -0.02, 0.012]).scale.z = 0.86;
    mesh(t, new THREE.TorusGeometry(0.185, 0.028, 6, 24), KIND.WOOD, [0, 0.04, 0], [Math.PI / 2, 0, 0]).scale.y = 0.82;
    mesh(t, new THREE.BoxGeometry(0.11, 0.13, 0.07), KIND.WOOD, [0.19, -0.03, 0.08]);
    mesh(t, folds([[0.34, 0.27], [0.3, 0.45], [0.19, 0.56], [0.09, 0.63]], 9, 0.07), KIND.CLOTH);

    this.head = group(t, [0, 0.73, 0.02]);
    const h = this.head;
    mesh(h, new THREE.SphereGeometry(0.115, 20, 16), KIND.LINEN).scale.set(0.92, 1.08, 0.95);
    this.beard = mesh(h, new THREE.ConeGeometry(0.085, 0.2, 12), KIND.CLOTH, [0, -0.11, 0.075], [Math.PI + 0.35, 0, 0]);
    mesh(h, new THREE.SphereGeometry(0.025, 8, 8), KIND.LINEN, [0, -0.005, 0.112]);
    mesh(h, new THREE.SphereGeometry(0.152, 24, 16, Math.PI * 0.82, Math.PI * 1.36), KIND.CLOTH, [0, 0.012, -0.012]);
    mesh(h, new THREE.ConeGeometry(0.085, 0.24, 10), KIND.CLOTH, [0, 0.07, -0.15], [-1.9, 0, 0]);

    this.arms = [-1, 1].map((side) => {
      const shoulder = group(t, [side * 0.25, 0.48, 0]);
      limb(shoulder, 0.082, 0.065, 0.31);
      const elbow = group(shoulder, [0, -0.31, 0]);
      limb(elbow, 0.065, 0.042, 0.28);
      mesh(elbow, new THREE.SphereGeometry(0.052, 10, 8), KIND.LINEN, [0, -0.33, 0]);
      return { shoulder, elbow };
    });
    const mallet = group(this.arms[1]!.elbow, [0, -0.33, 0]);
    beam(mallet, [0, 0, 0], [0, 0, 0.24], 0.018);
    mesh(mallet, new THREE.CylinderGeometry(0.07, 0.07, 0.14, 12), KIND.WOOD, [0, 0, 0.26], [0, 0, Math.PI / 2]);
    const chisel = group(this.arms[0]!.elbow, [0, -0.33, 0]);
    beam(chisel, [0, 0.04, 0.02], [0, -0.2, 0.08], 0.014, KIND.LINEN);
    this.tools = [mallet, chisel];
  }

  /** Age bends the back and whitens the beard. */
  setPerson(age: number, hasBeard: boolean): void {
    this.stoop = Math.max(0, age - 30) * 0.006;
    this.beard.visible = hasBeard;
    this.beard.material = material(age >= 50 ? KIND.LINEN : KIND.CLOTH);
    this.beard.scale.setScalar(0.8 + Math.min(age, 70) / 120);
  }

  /** Poses the figure; returns true on the frame the mallet lands. */
  pose(activity: Activity, time: number, dt: number): boolean {
    const blend = 1 - Math.exp(-dt * 8);
    const to = (object: THREE.Object3D, x: number, z = 0, k = blend) => {
      object.rotation.x += (x - object.rotation.x) * k;
      object.rotation.z += (z - object.rotation.z) * k;
    };
    const gait = activity === "walking" ? Math.sin(time * 6.4) : 0;
    const sitting = activity === "resting";
    const height = sitting ? -0.42 : activity === "walking" ? Math.abs(Math.cos(time * 6.4)) * 0.03 : 0;
    this.body.position.y += (height - this.body.position.y) * blend;

    this.legs.forEach((leg, i) => {
      const side = i ? -1 : 1;
      to(leg.hip, sitting ? -1.45 : gait * 0.5 * side);
      to(leg.knee, sitting ? 1.45 : activity === "walking" ? Math.max(0, -Math.cos(time * 6.4) * side) * 0.8 : 0);
    });

    const lean = { carving: 0.3, winding: 0.16 + Math.sin(time * 2.6) * 0.09, walking: 0.06, resting: 0.12, looking: -0.08 }[activity];
    to(this.torso, lean + this.stoop);
    const nod = { carving: 0.28, winding: -0.45, walking: 0.05, resting: 0.3, looking: -0.6 }[activity];
    to(this.head, nod - this.stoop * 0.5);

    for (const tool of this.tools) tool.visible = activity === "carving";
    const [left, right] = this.arms as [Mason["arms"][number], Mason["arms"][number]];

    if (activity === "carving") {
      const phase = (time / STRIKE_PERIOD) % 1;
      const lift = phase < 0.75 ? ease(phase / 0.75) : 1 - ease((phase - 0.75) / 0.09);
      to(right.shoulder, -0.55 - lift * 0.75, 0.12, 0.6);
      to(right.elbow, -0.75 - lift * 0.8, 0, 0.6);
      to(left.shoulder, -0.7, 0.18);
      to(left.elbow, -0.8);
      const beat = Math.floor(time / STRIKE_PERIOD);
      if (beat !== this.beat && phase > 0.84) {
        this.beat = beat;
        return true;
      }
      return false;
    }

    this.arms.forEach((arm, i) => {
      const side = i ? 1 : -1;
      if (activity === "winding") {
        const q = time * 2.6 + i * Math.PI;
        to(arm.shoulder, -1.15 + Math.sin(q) * 0.35, -side * 0.08);
        to(arm.elbow, -0.55 + Math.cos(q) * 0.35);
      } else if (sitting) {
        // one hand lifts bread now and then
        const eat = i === 1 ? Math.max(0, Math.sin(time * 1.1)) : 0;
        to(arm.shoulder, -0.45 - eat * 0.5, -side * 0.12);
        to(arm.elbow, -0.8 - eat * 1.3);
      } else {
        to(arm.shoulder, gait * 0.4 * side, side * 0.1);
        to(arm.elbow, -0.2);
      }
    });
    return false;
  }
}
