/** The country round the cathedral: ground, woods, dead grass, fallen stone, rooks. */
import * as THREE from "three";
import { KIND, block, material, mesh } from "./parts.js";

const smooth = THREE.MathUtils.smoothstep;

/** Repeatable randomness, so the country is the same on every visit. */
export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Height of the ground. Level under the cathedral, rolling beyond, rising to far ridges. */
export function groundAt(x: number, z: number): number {
  const out = Math.hypot(Math.max(Math.abs(x) - 62, 0), Math.max(z - 60, -z - 480, 0));
  if (out === 0) return 0;
  const roll = 7 * Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.009) + 3.5 * Math.sin(x * 0.027 + z * 0.019);
  const ridge = 46 + 34 * Math.sin(x * 0.0031 + 0.6) * Math.cos(z * 0.0027 + 1) + 16 * Math.sin(x * 0.0087 - z * 0.0071);
  return roll * smooth(out, 0, 240) + ridge * smooth(out, 420, 1300);
}

export function ground(): THREE.Mesh {
  const n = 220;
  const spread = (i: number) => {
    const s = (i / n) * 2 - 1;
    return Math.sign(s) * Math.abs(s) ** 2.1 * 2100;
  };
  const position = new Float32Array((n + 1) * (n + 1) * 3);
  const index: number[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const k = j * (n + 1) + i;
      const x = spread(i);
      const z = spread(j);
      position.set([x, groundAt(x, z), z], k * 3);
      if (i < n && j < n) index.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2);
    }
  }
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(position, 3)).setIndex(index);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material(KIND.GROUND));
}

/** Collects loose triangles into one mesh. */
class Soup {
  private readonly points: number[] = [];

  triangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void {
    this.points.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }

  /** A tapering limb. */
  limb(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, sides: number): void {
    const along = b.clone().sub(a).normalize();
    const u = new THREE.Vector3(along.y, -along.x, 0.31).cross(along).normalize();
    const v = along.clone().cross(u);
    const ring = (at: THREE.Vector3, r: number, i: number) => {
      const t = (i / sides) * Math.PI * 2;
      return at.clone().addScaledVector(u, Math.cos(t) * r).addScaledVector(v, Math.sin(t) * r);
    };
    for (let i = 0; i < sides; i++) {
      const [p, q, r, s] = [ring(a, ra, i), ring(a, ra, i + 1), ring(b, rb, i), ring(b, rb, i + 1)];
      this.triangle(p, q, r);
      this.triangle(q, s, r);
    }
  }

  mesh(kind: number): THREE.Mesh {
    const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(this.points, 3));
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, material(kind));
  }
}

function bareTree(soup: Soup, x: number, z: number, height: number, depth: number, random: () => number): void {
  const grow = (from: THREE.Vector3, dir: THREE.Vector3, length: number, radius: number, left: number) => {
    // each limb bends once on its way
    const middle = from.clone().addScaledVector(dir, length * 0.5);
    const bent = dir.clone().add(new THREE.Vector3(random() - 0.5, random() * 0.25, random() - 0.5).multiplyScalar(0.45)).normalize();
    const end = middle.clone().addScaledVector(bent, length * 0.5);
    const sides = left > 3 ? 7 : left > 1 ? 4 : 3;
    soup.limb(from, middle, radius, radius * 0.82, sides);
    soup.limb(middle, end, radius * 0.82, radius * 0.62, sides);
    if (left === 0) return;
    const forks = left > 2 ? 3 : 2 + Math.round(random());
    for (let i = 0; i < forks; i++) {
      const turn = random() * 0.9 + (i / forks) * Math.PI * 2;
      const open = i ? 0.5 + random() * 0.4 : 0.12 + random() * 0.2;
      const next = bent.clone().multiplyScalar(Math.cos(open))
        .add(new THREE.Vector3(Math.cos(turn), 0.3, Math.sin(turn)).multiplyScalar(Math.sin(open))).normalize();
      grow(i ? from.clone().lerp(end, 0.45 + random() * 0.5) : end, next, length * (i ? 0.58 + random() * 0.2 : 0.78), radius * (i ? 0.5 : 0.62), left - 1);
    }
  };
  const root = new THREE.Vector3(x, groundAt(x, z) - 0.2, z);
  grow(root, new THREE.Vector3((random() - 0.5) * 0.25, 1, (random() - 0.5) * 0.25).normalize(), height * 0.27, height * 0.026, depth);
}

function fir(soup: Soup, x: number, z: number, height: number, random: () => number): void {
  const y = groundAt(x, z);
  const tiers = 6;
  soup.limb(new THREE.Vector3(x, y - 0.3, z), new THREE.Vector3(x, y + height * 0.3, z), height * 0.018, height * 0.014, 4);
  for (let t = 0; t < tiers; t++) {
    const low = y + height * (0.12 + (t / tiers) * 0.8);
    const tip = new THREE.Vector3(x, low + height * 0.27, z);
    const reach = height * 0.2 * (1 - (t / tiers) * 0.86);
    const rim = Array.from({ length: 9 }, (_, i) => {
      const a = (i / 9) * Math.PI * 2 + t;
      const r = reach * (i % 2 ? 0.62 : 0.9 + random() * 0.3);
      return new THREE.Vector3(x + Math.cos(a) * r, low - r * 0.25, z + Math.sin(a) * r);
    });
    rim.forEach((p, i) => soup.triangle(tip, rim[(i + 1) % rim.length]!, p));
  }
}

/** Where the old tree by the graves stands. */
export const OLD_TREE = { x: 42, z: 26 };

export function woods(): THREE.Object3D {
  const random = seeded(1894);
  const group = new THREE.Group();
  const firs = [new Soup(), new Soup(), new Soup(), new Soup()];
  // stands of firs, thick in places and absent in others
  for (let placed = 0, tries = 0; placed < 900 && tries < 9000; tries++) {
    const a = random() * Math.PI * 2;
    const r = 130 + random() ** 1.4 * 620;
    const x = Math.cos(a) * r;
    const z = -170 + Math.sin(a) * r * 1.45;
    if (Math.abs(x) < 95 && z > -560 && z < 235) continue;
    if (Math.hypot(x, z - 180) < 190) continue;
    if (Math.sin(x * 0.013 + 2) + Math.sin(z * 0.011) + Math.sin((x + z) * 0.021) * 0.6 < 0.35) continue;
    fir(firs[(x > 0 ? 1 : 0) + (z > -170 ? 2 : 0)]!, x, z, 13 + random() * 14, random);
    placed++;
  }
  firs.forEach((soup) => group.add(soup.mesh(KIND.TREE)));

  const bare = new Soup();
  bareTree(bare, OLD_TREE.x, OLD_TREE.z, 17, 6, random);
  for (const [x, z, h] of [[-74, 52, 14], [-88, 20, 11], [96, -30, 13], [-70, -96, 12], [84, -120, 15], [-104, -60, 16], [-62, 112, 12], [70, 118, 15]] as const) {
    bareTree(bare, x, z, h, 5, random);
  }
  group.add(bare.mesh(KIND.TREE));

  const grass = new Soup();
  for (let i = 0; i < 900; i++) {
    const x = (random() - 0.5) * 230;
    const z = 110 - random() * 330;
    if (Math.abs(x) < 38 && z < 16) continue;
    if (Math.abs(x) < 7 || Math.sin(x * 0.09) + Math.sin(z * 0.07 + x * 0.03) < 0.1) continue;
    const y = groundAt(x, z);
    for (let b = 0; b < 9; b++) {
      const bx = x + (random() - 0.5) * 0.9;
      const bz = z + (random() - 0.5) * 0.9;
      const a = random() * Math.PI;
      const h = 0.25 + random() * 0.5;
      const w = 0.012;
      grass.triangle(
        new THREE.Vector3(bx - Math.cos(a) * w, y - 0.05, bz - Math.sin(a) * w),
        new THREE.Vector3(bx + Math.cos(a) * w, y - 0.05, bz + Math.sin(a) * w),
        new THREE.Vector3(bx + (random() - 0.3) * 0.35, y + h, bz + (random() - 0.5) * 0.3),
      );
    }
  }
  group.add(grass.mesh(KIND.TREE));
  return group;
}

/** A rough lump, flat-bottomed and no two alike. */
export function lump(size: number, random: () => number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(size, 1);
  const p = g.attributes.position!;
  const moved = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(4)).join();
    const f = moved.get(key) ?? 0.62 + random() * 0.6;
    moved.set(key, f);
    p.setXYZ(i, p.getX(i) * f * 1.25, p.getY(i) * f * 0.6, p.getZ(i) * f);
  }
  g.computeVertexNormals();
  return g;
}

/** Blocks waiting, or fallen and never moved, along the walls that have begun. */
export function strayStone(front: number): THREE.Group {
  const random = seeded(Math.floor(front / 8) + 7);
  const group = new THREE.Group();
  const shapes = [block(1.1, 0.55, 0.7), block(0.7, 0.45, 0.6), block(1.4, 0.6, 0.8)];
  for (let i = 0; i < 46; i++) {
    const side = random() < 0.5 ? -1 : 1;
    const aisle = random() < 0.6;
    const x = side * (aisle ? 27 + random() * 5 : 40 + random() * 7);
    const z = 12 - random() * (front * 0.95 + 10);
    const m = mesh(group, shapes[i % 3]!, KIND.STONE, [x, groundAt(x, z) + 0.12 + random() * 0.14, z]);
    m.rotation.set((random() - 0.5) * 0.3, random() * 3, (random() - 0.5) * 0.35);
  }
  return group;
}

/** A few rooks, forever going round the west front. */
export class Rooks {
  readonly root = new THREE.Group();
  private readonly birds: { root: THREE.Group; wings: THREE.Mesh[]; phase: number; radius: number; height: number }[] = [];

  private fright = 0;
  private hurry = 0;
  private last = 0;

  constructor() {
    const random = seeded(44);
    const flat = (points: number[]) => {
      const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
      g.computeVertexNormals();
      return g;
    };
    const body = flat([0, 0, 0.42, -0.07, 0, 0, 0.07, 0, 0, -0.07, 0, 0, 0, 0, -0.5, 0.07, 0, 0]);
    const wing = (s: number) => flat([0, 0, 0.16, s * 0.5, 0, 0.12, 0, 0, -0.14, s * 0.5, 0, 0.12, s * 0.95, 0, -0.16, 0, 0, -0.14]);
    for (let i = 0; i < 11; i++) {
      const root = new THREE.Group();
      mesh(root, body, KIND.CLOTH);
      const wings = [-1, 1].map((s) => mesh(root, wing(s), KIND.CLOTH));
      this.root.add(root);
      this.birds.push({ root, wings, phase: random() * 6.28, radius: 16 + random() * 26, height: 30 + random() * 16 });
    }
  }

  /** Up they all go. */
  startle(): void {
    this.fright = 1;
  }

  update(time: number): void {
    const dt = Math.min(0.1, Math.max(0, time - this.last));
    this.last = time;
    this.fright *= Math.exp(-dt * 0.5);
    this.hurry += dt * this.fright * 4;
    for (const b of this.birds) {
      const a = b.phase + (time + this.hurry) * (3.4 / b.radius);
      b.root.position.set(Math.cos(a) * b.radius * 1.3 + 6, b.height + Math.sin(time * 0.3 + b.phase) * 3 + this.fright * (4 + b.phase), 2 + Math.sin(a) * b.radius);
      b.root.rotation.y = -a;
      // a few beats, then a glide
      const beating = this.fright > 0.3 || Math.sin(time * 0.7 + b.phase * 3) > -0.2 ? 1 : 0.12;
      const flap = Math.sin(time * 11 + b.phase * 5) * 0.65 * beating + 0.12;
      b.wings[0]!.rotation.z = -flap;
      b.wings[1]!.rotation.z = flap;
    }
  }
}
