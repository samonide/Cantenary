import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BANKER_STONE, HOIST_SECONDS, Workshop } from "./workshop.js";

const DT = 1 / 30;
const stone = new THREE.Box3().setFromCenterAndSize(BANKER_STONE.centre, BANKER_STONE.size).expandByScalar(-0.01);

/** How many vertices of the figure and their tools lie inside the block being dressed. */
function inside(workshop: Workshop): number {
  workshop.root.updateMatrixWorld(true);
  const point = new THREE.Vector3();
  let hits = 0;
  workshop.mason.root.traverseVisible((object) => {
    const position = (object as THREE.Mesh).geometry?.getAttribute("position");
    for (let i = 0; position && i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld);
      if (stone.containsPoint(point)) hits++;
    }
  });
  return hits;
}

/** Worst overlap over `seconds`, ignoring the first moment while the pose settles. */
function worst(workshop: Workshop, seconds: number): number {
  let most = 0;
  for (let t = 0; t < seconds; t += DT) {
    workshop.update(DT);
    if (t > 0.5) most = Math.max(most, inside(workshop));
  }
  return most;
}

describe("the mason and the stone", () => {
  it("never passes through the block in a whole idle round", () => {
    const workshop = new Workshop();
    workshop.mason.setPerson(60, true);
    expect(worst(workshop, 80)).toBe(0);
  }, 30_000);

  it("walks round the block to the wheel and back", () => {
    const workshop = new Workshop();
    workshop.update(1);
    workshop.hoist();
    expect(worst(workshop, HOIST_SECONDS + 2)).toBe(0);
  }, 30_000);

  it("lands the mallet on the chisel, on the stone", () => {
    const workshop = new Workshop();
    let strikes = 0;
    workshop.onSound = (sound) => {
      if (sound === "chisel") strikes++;
    };
    for (let t = 0; t < 30; t += DT) workshop.update(DT);
    expect(strikes).toBeGreaterThan(12);
    expect(workshop.mason.contact.y).toBeCloseTo(1.06, 1);
  });
});
