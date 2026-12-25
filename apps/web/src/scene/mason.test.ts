import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { WALL_X, siteOf } from "./site.js";
import { Workshop } from "./workshop.js";

const DT = 1 / 30;
const LEFT = 48_276;
const RIGHT = 48_277;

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
  it.each([LEFT, RIGHT])("is hauled in and set without anyone passing through it (%i)", (count) => {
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
    expect(workshop.stone.position.x).toBeCloseTo(workshop.site.side * WALL_X, 3);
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

  it("goes to another wall every day, and yesterday's stays where it was put", () => {
    for (let count = LEFT; count < LEFT + 16; count++) {
      const a = siteOf(count, -85);
      const b = siteOf(count + 1, -85);
      expect(a.today).not.toEqual(b.today);
      const laid = (s: typeof a) => s.walls.reduce((n, wall) => n + wall.laid, 0);
      if (laid(b)) expect(laid(b)).toBe(laid(a) + 1);
    }
  });
});
