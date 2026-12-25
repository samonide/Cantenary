import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createFrontMap, layOrder } from "./build-front.js";
import { buildCathedralSoup } from "./cathedral.js";
import { begun, workAt } from "./film.js";
import { shotAt } from "./journey.js";
import { groundAt } from "./land.js";
import { siteOf } from "./site.js";

const { solid } = buildCathedralSoup();
const front = createFrontMap(solid);

function standing(at: number): THREE.Mesh {
  const points = solid.filter((piece) => begun(piece, at)).flatMap((piece) => Array.from(piece));
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
}

describe("the shot", () => {
  // today, in a lifetime, and in a thousand years
  it.each([48_273, 48_274, 48_275, 48_276, 48_277, 48_278, 48_279, 48_280, 77_500, 413_000])("never passes through standing stone, at %i stones", (count) => {
    const at = front(count / 6_000_000);
    const walls = standing(at);
    const w = siteOf(count, workAt(at)).today;
    const ray = new THREE.Raycaster();
    let from = shotAt(0, w).eye;
    for (let p = 0.005; p <= 1; p += 0.005) {
      const to = shotAt(p, w).eye;
      const step = to.clone().sub(from);
      ray.set(from, step.clone().normalize());
      ray.far = step.length();
      const hit = ray.intersectObject(walls).find(({ point }) => layOrder(point.x, point.y, point.z) < at * 1.1);
      expect(hit?.point.toArray(), `at ${p.toFixed(3)}`).toBeUndefined();
      from = to;
    }
  });

  it("keeps above the ground and moves without jumps", () => {
    let before = shotAt(0, { side: -1, x: 15, z: -86, rise: 1.26 }).eye;
    for (let p = 0.001; p <= 1; p += 0.001) {
      const { eye } = shotAt(p, { side: -1, x: 15, z: -86, rise: 1.26 });
      expect(eye.y - groundAt(eye.x, eye.z)).toBeGreaterThan(1.2);
      expect(eye.distanceTo(before)).toBeLessThan(6);
      before = eye;
    }
  });
});
