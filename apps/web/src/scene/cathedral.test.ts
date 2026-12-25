import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildCathedralSoup } from "./cathedral.js";

const mesh = new THREE.Mesh(
  new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.Float32BufferAttribute(buildCathedralSoup().solid.flatMap((piece) => Array.from(piece)), 3),
  ),
  new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
);

/** Depth of the first surface met looking into the west front from just outside it. */
function westFrontAt(x: number, y: number): number | undefined {
  const ray = new THREE.Raycaster(new THREE.Vector3(x, y, 8.8), new THREE.Vector3(0, 0, -1), 0, 4);
  return ray.intersectObject(mesh)[0]?.point.z;
}

describe("the west front", () => {
  it("has solid wall between its doors", () => {
    for (const x of [-15, -13, 13, 15]) expect(westFrontAt(x, 3), `x = ${x}`).toBeCloseTo(8.5, 1);
  });

  it("is open where the doors are", () => {
    for (const x of [-23, 0, 23]) expect(westFrontAt(x, 3), `x = ${x}`).toBeUndefined();
  });
});
