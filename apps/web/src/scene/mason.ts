/** The mason: a jointed figure whose pose eases toward whatever they are doing. */
import * as THREE from "three";
import { KIND, beam, group, material, mesh } from "./parts.js";

export type Activity = "carving" | "walking" | "winding" | "resting" | "looking";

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

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/* The work, in the mason's own frame: a few blows, then a look and a new spot for the chisel. */
const BEAT = 1.15;
const BLOWS = 6;
const CYCLE = BEAT * BLOWS + 2.6;
const IMPACT = 0.84;
const SPOTS = [[-0.1, 0.8], [-0.03, 0.84], [-0.14, 0.79], [0.0, 0.8]] as const;
const STONE_TOP = 1.06;
const UPPER = 0.31;
const FORE = 0.33;
const HANDLE = 0.22;
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const AHEAD = new THREE.Vector3(0, 0, 1);
const CHISEL_AXIS = new THREE.Vector3(0, 0.9, -0.44).normalize();
const HANDLE_LOW = new THREE.Vector3(-0.7, 0, 0.71);
const HANDLE_HIGH = new THREE.Vector3(-0.2, 0.85, 0.45);

/** How high the mallet is, 0 on the chisel to 1 at the top of the swing. */
function swing(phase: number): number {
  if (phase < 0.62) return ease(phase / 0.62);
  if (phase < 0.72) return 1;
  if (phase < IMPACT) return 1 - ((phase - 0.72) / (IMPACT - 0.72)) ** 2;
  return 0.05 * Math.sin(((phase - IMPACT) / (1 - IMPACT)) * Math.PI);
}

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
  private readonly mallet: THREE.Group;
  private readonly chisel: THREE.Group;
  /** Where the chisel meets the stone, in the mason's own frame. */
  readonly contact = new THREE.Vector3(SPOTS[0][0], STONE_TOP, SPOTS[0][1]);
  private stoop = 0;
  private beat = -1;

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
    mesh(t, cloth([[0.3, 0.36], [0.272, 0.44], [0.2, 0.53], [0.11, 0.6], [0.085, 0.66]], 0.07, 0.8), KIND.CLOTH);

    this.head = group(t, [0, 0.72, 0.03]);
    const h = this.head;
    mesh(h, new THREE.SphereGeometry(0.1, 24, 18), KIND.LINEN, [0, 0, 0.012]).scale.set(0.84, 1.12, 0.95);
    mesh(h, new THREE.SphereGeometry(0.02, 10, 8), KIND.LINEN, [0, -0.012, 0.112]).scale.set(0.8, 1.5, 1);
    this.beard = mesh(h, new THREE.SphereGeometry(0.07, 18, 12), KIND.CLOTH, [0, -0.085, 0.062]);
    // the hood itself: open at the face, drawn back to a soft point
    const hood = new THREE.SphereGeometry(0.142, 40, 28);
    const p = hood.attributes.position!;
    const kept: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const back = Math.max(0, -z) / 0.142;
      p.setXYZ(i, x * (0.92 - back * 0.1), y * 1.16 + back * back * 0.015 - 0.012, z * (1 + back * 0.32) + 0.018);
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
    this.mallet = group(this.root);
    beam(this.mallet, [0, 0, -0.05], [0, 0, HANDLE], 0.018);
    mesh(this.mallet, new THREE.CylinderGeometry(0.065, 0.065, 0.14, 12), KIND.WOOD, [0, 0, HANDLE]);
    this.chisel = group(this.root);
    beam(this.chisel, [0, 0, 0], [0, 0.25, 0], 0.014, KIND.LINEN);
  }

  /** Age bends the back and whitens the beard. */
  setPerson(age: number, hasBeard: boolean): void {
    this.stoop = Math.max(0, age - 30) * 0.006;
    this.beard.visible = hasBeard;
    this.beard.material = material(age >= 50 ? KIND.LINEN : KIND.CLOTH);
    this.beard.scale.set(0.85, 0.9 + Math.min(age, 70) / 70, 0.7);
  }

  /** Poses the figure; returns true on the frame the mallet lands. */
  pose(activity: Activity, time: number, dt: number): boolean {
    const blend = 1 - Math.exp(-dt * 8);
    const to = (object: THREE.Object3D, x: number, z = 0, k = blend) => {
      object.rotation.x += (x - object.rotation.x) * k;
      object.rotation.z += (z - object.rotation.z) * k;
    };
    const gait = activity === "walking" ? Math.sin(time * 6.4) : 0;
    const resting = activity === "resting";
    const height = activity === "walking" ? Math.abs(Math.cos(time * 6.4)) * 0.03 : 0;
    this.body.position.y += (height - this.body.position.y) * blend;

    this.legs.forEach((leg, i) => {
      const side = i ? -1 : 1;
      to(leg.hip, gait * 0.34 * side);
      to(leg.knee, activity === "walking" ? Math.max(0, -Math.cos(time * 6.4) * side) * 0.5 : 0);
    });

    const working = activity === "carving";
    const cycle = time % CYCLE;
    const pausing = working && cycle >= BEAT * BLOWS;
    const phase = (cycle / BEAT) % 1;
    const lift = pausing ? 0 : swing(phase);
    const blow = !pausing && phase >= IMPACT ? 1 - (phase - IMPACT) / (1 - IMPACT) : 0;

    const lean = {
      carving: 0.42 + (pausing ? 0.12 : blow * 0.035 - lift * 0.05),
      winding: 0.16 + Math.sin(time * 2.6) * 0.09,
      walking: 0.06,
      resting: 0.12,
      looking: -0.08,
    }[activity];
    to(this.torso, lean + this.stoop * (working ? 0.5 : 1));
    const nod = { carving: pausing ? 0.45 : 0.3, winding: -0.45, walking: 0.05, resting: 0.3, looking: -0.6 }[activity];
    to(this.head, nod - this.stoop * 0.5);

    this.mallet.visible = this.chisel.visible = working;
    const [left, right] = this.arms as [Arm, Arm];

    if (working) {
      this.work(time, cycle, lift, blow, left, right, 1 - Math.exp(-dt * 30));
      const beat = Math.floor(time / CYCLE) * BLOWS + Math.floor(cycle / BEAT);
      if (!pausing && beat !== this.beat && phase >= IMPACT) {
        this.beat = beat;
        return true;
      }
      return false;
    }

    this.arms.forEach((arm, i) => {
      const side = i ? 1 : -1;
      if (activity === "winding") {
        const q = time * 2.6 + i * Math.PI;
        turn(arm.shoulder, -1.15 + Math.sin(q) * 0.35, -side * 0.08, blend);
        turn(arm.elbow, -0.55 + Math.cos(q) * 0.35, 0, blend);
      } else if (resting) {
        // eating standing up, one hand lifting bread now and then
        const eat = i === 1 ? Math.max(0, Math.sin(time * 1.1)) : 0;
        turn(arm.shoulder, -0.45 - eat * 0.5, -side * 0.12, blend);
        turn(arm.elbow, -0.8 - eat * 1.3, 0, blend);
      } else {
        turn(arm.shoulder, gait * 0.4 * side, side * 0.1, blend);
        turn(arm.elbow, -0.2, 0, blend);
      }
    });
    return false;
  }

  /** Places chisel and mallet on the stone, then reaches both hands to them. */
  private work(time: number, cycle: number, lift: number, blow: number, left: Arm, right: Arm, k: number): void {
    const spot = Math.floor(time / CYCLE);
    const from = SPOTS[spot % SPOTS.length]!;
    const next = SPOTS[(spot + 1) % SPOTS.length]!;
    const pause = Math.max(0, cycle - BEAT * BLOWS) / (CYCLE - BEAT * BLOWS);
    const shift = ease(pause * 2 - 0.6);
    const hop = Math.sin(Math.PI * shift) * 0.07;
    this.contact.set(from[0] + (next[0] - from[0]) * shift, STONE_TOP, from[1] + (next[1] - from[1]) * shift);

    this.chisel.position.copy(this.contact);
    this.chisel.position.y += hop - blow * 0.008;
    this.chisel.quaternion.setFromUnitVectors(UP, CHISEL_AXIS);
    const grip = this.chisel.position.clone().addScaledVector(CHISEL_AXIS, 0.15);

    // between runs of blows the mallet is let down to one side
    const down = ease(Math.min(pause * 5, (1 - pause) * 5));
    const head = this.chisel.position.clone().addScaledVector(CHISEL_AXIS, 0.25);
    head.x += lift * 0.28 + down * 0.28;
    head.y += 0.07 + lift * 0.42 - down * 0.14;
    head.z -= lift * 0.1 + down * 0.12;
    const handle = HANDLE_LOW.clone().lerp(HANDLE_HIGH, lift).normalize();
    const hand = head.clone().addScaledVector(handle, -HANDLE);
    this.mallet.position.copy(hand);
    this.mallet.quaternion.setFromUnitVectors(AHEAD, handle);

    const inverse = this.torso.quaternion.clone().invert();
    const toTorso = (point: THREE.Vector3) => point.sub(this.body.position).sub(this.torso.position).applyQuaternion(inverse);
    reach(left, -1, toTorso(grip), k);
    reach(right, 1, toTorso(hand), k);
  }
}
