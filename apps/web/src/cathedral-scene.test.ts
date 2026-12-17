import { describe, expect, it } from "vitest";
import { computeMasonPose, computeSitePropsKey } from "./cathedral-scene.js";

describe("CathedralScene intra-bay static props & mason orientation", () => {
  it("invalidates static props key when activeSide flips or lantern height changes within the same bay", () => {
    const northLow = computeSitePropsKey(5, -1, { x: -3.1, y: 3.6, z: 29.1 });
    const southLow = computeSitePropsKey(5, 1, { x: 3.1, y: 3.6, z: 29.1 });
    const northHigher = computeSitePropsKey(5, -1, { x: -3.1, y: 4.35, z: 29.1 });
    const northSame = computeSitePropsKey(5, -1, { x: -3.1, y: 3.6, z: 29.1 });

    expect(northLow).not.toBe(southLow);
    expect(northLow).not.toBe(northHigher);
    expect(northLow).toBe(northSame);
  });

  it("orients the articulated mason so the extended arm meets the 2.0m rod on both North and South sides", () => {
    // Extended hand in local mason-geometry space sits at (+0.47, 1.2, +0.04)
    for (const activeSide of [-1, 1] as const) {
      const figX = activeSide * 2.18;
      const figZ = 22.76;
      const pose = computeMasonPose(figX, figZ, activeSide, 0.66);

      const cosY = Math.cos(pose.rotationY);
      const sinY = Math.sin(pose.rotationY);
      const worldHandX = pose.position[0] + 0.47 * cosY + 0.04 * sinY;
      const worldHandZ = pose.position[2] - 0.47 * sinY + 0.04 * cosY;

      expect(pose.position[1]).toBeCloseTo(0.66, 6);
      expect(worldHandX).toBeCloseTo(pose.rodX, 6);
      expect(worldHandZ).toBeCloseTo(pose.rodZ, 6);
    }
  });
});
