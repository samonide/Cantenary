import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { siteOf } from "./site.js";
import { Workshop } from "./workshop.js";

const DT = 1 / 30;
const LEFT = 48_276;
const RIGHT = 48_277;
/** Fourth course, so up the ramp. */
const HIGH = 48_240 + 72 * 3 + 5;

function at(count: number): Workshop {
  const workshop = new Workshop();
  workshop.setDay(count, -85);
  workshop.mason.setPerson(60, true);
  // the camera has arrived, and nothing holds the work back
  workshop.follow(0.6);
  return workshop;
}

/** Vertices of the figure inside a mesh's own box. */
function inside(workshop: Workshop, solid: THREE.Mesh): number {
  solid.geometry.computeBoundingBox();
  const box = solid.geometry.boundingBox!.clone().expandByScalar(-0.012);
  const toBox = solid.matrixWorld.clone().invert();
  const point = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  let hits = 0;
  workshop.mason.root.traverseVisible((object) => {
    const position = (object as THREE.Mesh).geometry?.getAttribute("position");
    matrix.multiplyMatrices(toBox, object.matrixWorld);
    for (let i = 0; position && i < position.count; i += 2) {
      if (box.containsPoint(point.fromBufferAttribute(position, i).applyMatrix4(matrix))) hits++;
    }
  });
  return hits;
}

describe("the day's stone", () => {
  it.each([LEFT, RIGHT, HIGH])("is hauled in and set without anyone passing through it (%i)", (count) => {
    const workshop = at(count);
    let sounds = 0;
    workshop.onSound = (sound) => {
      if (sound === "set") sounds++;
    };
    let worst = 0;
    let when = "";
    for (let t = 0; t < 45; t += DT) {
      workshop.update(DT);
      workshop.root.updateMatrixWorld(true);
      const hits = t > 1 ? inside(workshop, workshop.stone) : 0;
      if (hits > worst) [worst, when] = [hits, `${workshop.phase} ${t.toFixed(1)}`];
    }
    expect(worst, when).toBe(0);
    expect(sounds).toBe(1);
    expect(workshop.stone.position.x).toBeCloseTo(workshop.site.side * workshop.site.x, 3);
    expect(workshop.stone.position.y).toBeCloseTo(workshop.site.rise + 0.57, 3);
    expect(workshop.stone.position.z).toBeCloseTo(workshop.site.z, 3);
  }, 30_000);

  it("is pushed by hands that reach it", () => {
    const workshop = at(RIGHT);
    let furthest = 0;
    let settled = 0;
    for (let t = 0; t < 45; t += DT) {
      workshop.update(DT);
      settled = workshop.phase === "setting it" ? settled + DT : 0;
      if (settled < 0.8) continue;
      workshop.root.updateMatrixWorld(true);
      const face = Math.abs(workshop.stone.position.x) - 0.31;
      for (const palm of workshop.mason.palms()) furthest = Math.max(furthest, face - Math.abs(palm.x));
    }
    expect(furthest).toBeGreaterThan(0);
    expect(furthest).toBeLessThan(0.1);
  });

  it("goes to another wall every day, and no place is used twice in 23 years", () => {
    const place = ({ side, x, z, rise }: ReturnType<typeof siteOf>["today"]) => [side, x, z, rise].map((v) => v.toFixed(2)).join();
    const taken = new Set<string>();
    let before = siteOf(48_241, -85);
    taken.add(place(before.today));
    for (let count = 48_242; count < 48_241 + 23 * 365; count++) {
      const now = siteOf(count, -85);
      expect([now.today.side, Math.round(now.today.z / 16 - 0.5)]).not.toEqual([before.today.side, Math.round(before.today.z / 16 - 0.5)]);
      const key = place(now.today);
      expect(taken.has(key), key).toBe(false);
      taken.add(key);
      before = now;
    }
  }, 30_000);
});
