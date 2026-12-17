import { describe, expect, it } from "vitest";
import {
  computeCameraViewTargets,
  computeLanternFlicker,
  computeMasonPose,
  computeSitePropsKey,
  upperBound,
} from "./cathedral-scene.js";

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

  it("binary-searches upperBound accurately for zero-allocation scrub counts", () => {
    const ticks = [10, 20, 35, 35, 50, 100];
    expect(upperBound(ticks, 0)).toBe(0);
    expect(upperBound(ticks, 10)).toBe(1);
    expect(upperBound(ticks, 34)).toBe(2);
    expect(upperBound(ticks, 35)).toBe(4);
    expect(upperBound(ticks, 99)).toBe(5);
    expect(upperBound(ticks, 100)).toBe(6);
    expect(upperBound(ticks, 500)).toBe(6);
  });

  it("computes Active Bay, Nave, and Vault camera targets per spec §3.2", () => {
    const newest: [number, number, number] = [-5.11, 3.825, 28.52];
    const activeDesktop = computeCameraViewTargets("active-bay", newest, 28.8, -1, false);
    expect(activeDesktop.camTargetPos[2]).toBeCloseTo(36.3, 4);

    const naveMobile = computeCameraViewTargets("nave", newest, 28.8, -1, true);
    expect(naveMobile.camTargetPos).toEqual([0, 2.4, 28.8 + 18.5]);
    expect(naveMobile.lookAtTarget).toEqual([0, 5.8, 14.8]);

    const vaultDesktop = computeCameraViewTargets("vault", newest, 28.8, -1, false);
    expect(vaultDesktop.camTargetPos).toEqual([1.1, 2.1, 32.0]);
    expect(vaultDesktop.lookAtTarget).toEqual([0, 12.6, 24.6]);
  });

  it("keeps lantern flicker strictly within ±3% and static under reducedMotion or proofLocked", () => {
    expect(computeLanternFlicker(12.5, true, false)).toBe(1);
    expect(computeLanternFlicker(12.5, false, true)).toBe(1);
    expect(computeLanternFlicker(Number.NaN, false, false)).toBe(1);

    const samples: number[] = [];
    for (let i = 0; i < 600; i++) {
      const f = computeLanternFlicker(i * 0.13, false, false);
      expect(f).toBeGreaterThanOrEqual(0.97);
      expect(f).toBeLessThanOrEqual(1.03);
      samples.push(f);
    }
    const min = Math.min(...samples);
    const max = Math.max(...samples);
    expect(max - min).toBeGreaterThan(0.02);
  });
});
