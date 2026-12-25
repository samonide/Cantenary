/** The mason: a jointed figure whose pose eases toward whatever they are doing. */
import * as THREE from "three";
import { KIND, group, material, mesh } from "./parts.js";

export type Activity = "hauling" | "breathing" | "pushing" | "walking" | "resting" | "looking" | "waving";

function limb(parent: THREE.Object3D, top: number, bottom: number, length: number) {
  mesh(parent, new THREE.CylinderGeometry(top, bottom, length, 16), KIND.CLOTH, [0, -length / 2, 0]);
  mesh(parent, new THREE.SphereGeometry(bottom, 16, 12), KIND.CLOTH, [0, -length, 0]);
}

/** A lathe profile hung as heavy cloth: uneven folds, deepest at the hem. */
function cloth(profile: [number, number][], depth: number, flat = 0.82): THREE.BufferGeometry {
  const curve = new THREE.SplineCurve(profile.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.LatheGeometry(curve.getPoints(26), 72);
  const p = geometry.attributes.position!;
  const low = Math.min(...profile.map(([, y]) => y)), high = Math.max(...profile.map(([, y]) => y));
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(x, z), hang = 1 - (y - low) / (high - low);
    const fold = Math.sin(a * 5 + 0.6 + y * 1.7) * 0.5 + Math.sin(a * 9 - 1.1 - y * 2.3) * 0.32 + Math.sin(a * 14 + 2.2) * 0.18;
    const f = 1 + depth * fold * (0.15 + hang * hang);
    p.setXYZ(i, x * f, y + Math.sin(a * 3 + 1) * 0.012 * hang, z * f * flat);
  }
  geometry.computeVertexNormals();
  return geometry;
}

const UPPER = 0.31;
const FORE = 0.33;
const DOWN = new THREE.Vector3(0, -1, 0);
/** Radians of stride per metre covered, so that boots do not slide. */
const STRIDE = 5.6;
/** Where the fists hold the rope against the chest, and where it crosses the shoulders (torso frame). */
const FIST = new THREE.Vector3(0.1, 0.27, 0.27);
const YOKE = new THREE.Vector3(0.13, 0.545, -0.07);

type Arm = { shoulder: THREE.Group; elbow: THREE.Group };

/** Two-bone reach: turns shoulder and elbow so the hand arrives at `target` (torso frame). */
function reach(arm: Arm, side: number, target: THREE.Vector3, k: number): void {
  const along = target.clone().sub(arm.shoulder.position);
  const distance = THREE.MathUtils.clamp(along.length(), Math.abs(UPPER - FORE) + 0.01, UPPER + FORE - 0.005);
  along.normalize();
  const pole = new THREE.Vector3(side * 0.9, -0.15, -0.45);
  pole.addScaledVector(along, -pole.dot(along)).normalize();
  const bend = Math.acos(THREE.MathUtils.clamp((UPPER ** 2 + distance ** 2 - FORE ** 2) / (2 * UPPER * distance), -1, 1));
  const upper = along.clone().multiplyScalar(Math.cos(bend)).addScaledVector(pole, Math.sin(bend));
  const fore = along.multiplyScalar(distance).addScaledVector(upper, -UPPER).normalize();
  const shoulder = new THREE.Quaternion().setFromUnitVectors(DOWN, upper);
  const elbow = shoulder.clone().invert().multiply(new THREE.Quaternion().setFromUnitVectors(DOWN, fore));
  arm.shoulder.quaternion.slerp(shoulder, k);
  arm.elbow.quaternion.slerp(elbow, k);
}

/** Eases a joint toward a pose given as forward/sideways angles. */
function turn(joint: THREE.Object3D, x: number, z: number, k: number): void {
  joint.quaternion.slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, 0, z)), k);
}

export class Mason {
  readonly root: THREE.Group;
  private readonly body: THREE.Group;
  private readonly torso: THREE.Group;
  private readonly head: THREE.Group;
  private readonly legs: { hip: THREE.Group; knee: THREE.Group }[];
  private readonly arms: Arm[];
  private readonly beard: THREE.Mesh;
  private stoop = 0;
  private stride = 0;

  constructor(parent: THREE.Object3D) {
    this.root = group(parent);
    this.body = group(this.root);
    this.legs = [-1, 1].map((side) => {
      const hip = group(this.body, [side * 0.1, 0.92, 0]);
      limb(hip, 0.09, 0.075, 0.44);
      const knee = group(hip, [0, -0.44, 0]);
      limb(knee, 0.075, 0.062, 0.36);
      // boot: ankle, foot and heel
      mesh(knee, new THREE.CylinderGeometry(0.066, 0.06, 0.2, 14), KIND.WOOD, [0, -0.34, 0]);
      const foot = mesh(knee, new THREE.SphereGeometry(0.07, 16, 10), KIND.WOOD, [0, -0.435, 0.055]);
      foot.scale.set(0.8, 0.62, 1.9);
      return { hip, knee };
    });
    // a long winter coat, belted: the skirt hangs from the hips, the rest leans with the back
    mesh(this.body, cloth([[0.31, 0.2], [0.27, 0.5], [0.215, 0.8], [0.18, 1.0]], 0.15), KIND.CLOTH);

    this.torso = group(this.body, [0, 0.92, 0]);
    const t = this.torso;
    mesh(t, cloth([[0.2, -0.1], [0.178, 0.06], [0.205, 0.27], [0.222, 0.42], [0.17, 0.53], [0.075, 0.6]], 0.035, 0.74), KIND.CLOTH);
    mesh(t, new THREE.TorusGeometry(0.178, 0.016, 8, 40), KIND.WOOD, [0, 0.05, 0], [Math.PI / 2, 0, 0]).scale.set(1, 0.8, 1.8);
    // the hood's skirts over the shoulders
    mesh(t, cloth([[0.3, 0.34], [0.275, 0.43], [0.215, 0.53], [0.15, 0.61], [0.118, 0.7]], 0.07, 0.8), KIND.CLOTH);

    this.head = group(t, [0, 0.72, 0.03]);
    const h = this.head;
    mesh(h, new THREE.SphereGeometry(0.1, 24, 18), KIND.LINEN, [0, 0, 0.012]).scale.set(0.84, 1.12, 0.95);
    mesh(h, new THREE.SphereGeometry(0.02, 10, 8), KIND.LINEN, [0, -0.012, 0.112]).scale.set(0.8, 1.5, 1);
    for (const side of [-1, 1]) mesh(h, new THREE.SphereGeometry(0.0125, 10, 8), KIND.CLOTH, [side * 0.034, 0.018, 0.1]);
    this.beard = mesh(h, new THREE.SphereGeometry(0.07, 18, 12), KIND.CLOTH, [0, -0.085, 0.062]);
    // the hood itself: open at the face, drawn back to a soft point
    const hood = new THREE.SphereGeometry(0.142, 40, 28);
    const p = hood.attributes.position!;
    const kept: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const back = Math.max(0, -z) / 0.142;
      p.setXYZ(i, x * (0.9 - back * 0.22), y * (y < 0 ? 1.4 : 1.12) - back * back * 0.045 - 0.008, z * (1 + back * back * 0.62) + 0.016);
    }
    const index = hood.index!;
    for (let i = 0; i < index.count; i += 3) {
      const corners = [0, 1, 2].map((k) => index.getX(i + k));
      const open = corners.every((k) => p.getZ(k) > 0.085 && p.getY(k) < 0.105);
      if (!open) kept.push(...corners);
    }
    hood.setIndex(kept);
    hood.computeVertexNormals();
    mesh(h, hood, KIND.CLOTH);

    this.arms = [-1, 1].map((side) => {
      const shoulder = group(t, [side * 0.215, 0.46, 0]);
      limb(shoulder, 0.078, 0.066, 0.31);
      const elbow = group(shoulder, [0, -0.31, 0]);
      mesh(elbow, new THREE.CylinderGeometry(0.066, 0.058, 0.27, 16), KIND.CLOTH, [0, -0.135, 0]);
      mesh(elbow, new THREE.SphereGeometry(0.04, 14, 10), KIND.LINEN, [0, -0.315, 0]).scale.set(0.85, 1.25, 1);
      return { shoulder, elbow };
    });
  }

  /** Age bends the back and whitens the beard. */
  setPerson(age: number, hasBeard: boolean): void {
    this.stoop = Math.max(0, age - 30) * 0.006;
    this.beard.visible = hasBeard;
    this.beard.material = material(age >= 50 ? KIND.LINEN : KIND.CLOTH);
    this.beard.scale.set(0.85, 0.9 + Math.min(age, 70) / 70, 0.7);
  }

  /**
   * Poses the figure. `moved` is how far they went this frame; `hands` is where the palms are
   * put when pushing, left then right, in the world.
   */
  pose(activity: Activity, time: number, dt: number, moved: number, hands?: readonly [THREE.Vector3, THREE.Vector3]): void {
    const blend = 1 - Math.exp(-dt * 7);
    const to = (object: THREE.Object3D, x: number) => {
      object.rotation.x += (x - object.rotation.x) * blend;
    };
    const roped = activity === "hauling" || activity === "breathing";
    const stepping = activity === "hauling" || activity === "walking" || activity === "pushing";
    this.stride += moved * STRIDE;
    const gait = stepping ? Math.sin(this.stride) : 0;
    const push = Math.abs(gait);
    const breath = Math.sin(time * 2.1);

    const height = stepping ? Math.abs(Math.cos(this.stride)) * 0.028 : 0;
    this.body.position.y += (height - this.body.position.y) * blend;
    // the whole body is thrown against the rope, and gives a little between steps
    to(this.body, { hauling: 0.2 + push * 0.05, breathing: 0.03, pushing: 0.1, walking: 0.02, resting: 0, looking: 0, waving: 0 }[activity]);
    this.body.rotation.z += (gait * (activity === "hauling" ? 0.035 : 0.012) - this.body.rotation.z) * blend;

    this.legs.forEach((leg, i) => {
      const side = i ? -1 : 1;
      to(leg.hip, gait * (activity === "pushing" ? 0.22 : 0.33) * side - (activity === "hauling" ? 0.08 : 0));
      to(leg.knee, stepping ? Math.max(0, -Math.cos(this.stride) * side) * 0.55 + (activity === "hauling" ? 0.12 : 0) : 0);
    });

    const lean = {
      hauling: 0.42 + push * 0.07,
      breathing: 0.3 + breath * 0.035,
      pushing: 1.0,
      walking: 0.07,
      resting: 0.06 + breath * 0.012,
      looking: -0.04,
      waving: -0.02,
    }[activity];
    to(this.torso, lean + this.stoop * (activity === "pushing" ? 0.2 : 1));
    const nod = { hauling: 0.05, breathing: 0.25, pushing: -0.5, walking: 0.08, resting: 0.3, looking: 0.45, waving: -0.12 }[activity];
    to(this.head, nod - this.stoop * 0.5);

    this.torso.updateWorldMatrix(true, false);
    this.arms.forEach((arm, i) => {
      const side = i ? 1 : -1;
      if (roped) reach(arm, side, FIST.clone().setX(FIST.x * side), blend);
      else if (activity === "pushing" && hands) reach(arm, side, this.torso.worldToLocal(hands[i]!.clone()), 1 - Math.exp(-dt * 14));
      else if (activity === "waving" && side === 1) {
        reach(arm, side, new THREE.Vector3(0.34 + Math.sin(time * 7) * 0.11, 0.98, 0.12), blend);
      } else {
        const hang = activity === "walking" ? gait * 0.4 * side : -0.08;
        turn(arm.shoulder, hang, side * 0.1, blend);
        turn(arm.elbow, -0.22, 0, blend);
      }
    });
  }

  /** Where the two hands are, in the world. */
  palms(): THREE.Vector3[] {
    return this.arms.map((arm) => arm.elbow.localToWorld(new THREE.Vector3(0, -FORE, 0)));
  }

  /** The rope's way over one shoulder, in the world: across the back, then down to the fist. */
  rope(side: number): [THREE.Vector3, THREE.Vector3] {
    this.torso.updateWorldMatrix(true, false);
    return [YOKE, FIST].map((p) => this.torso.localToWorld(p.clone().setX(p.x * side))) as [THREE.Vector3, THREE.Vector3];
  }
}
