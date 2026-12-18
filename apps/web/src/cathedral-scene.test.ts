import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  ARRIVAL_DROP_M,
  ARRIVAL_HOVER_Y,
  computeCameraViewTargets,
  computeCraneBeat,
  computeLanternFlicker,
  computeMasonPose,
  computeSitePropsKey,
  shouldContinueAnimationLoop,
  upperBound,
} from "./cathedral-scene.js";
import { createBeveledAshlarGeometry } from "./stone-material.js";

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

  it("keeps lantern flicker strictly within ±6% and static under reducedMotion or proofLocked", () => {
    expect(computeLanternFlicker(12.5, true, false)).toBe(1);
    expect(computeLanternFlicker(12.5, false, true)).toBe(1);
    expect(computeLanternFlicker(Number.NaN, false, false)).toBe(1);

    const samples: number[] = [];
    for (let i = 0; i < 600; i++) {
      const f = computeLanternFlicker(i * 0.13, false, false);
      expect(f).toBeGreaterThanOrEqual(0.94);
      expect(f).toBeLessThanOrEqual(1.06);
      samples.push(f);
    }
    const min = Math.min(...samples);
    const max = Math.max(...samples);
    expect(max - min).toBeGreaterThan(0.06);
  });

  it("builds a watertight 44-triangle beveled ashlar block with outward split face normals", () => {
    const geo = createBeveledAshlarGeometry(0.045);
    const pos = geo.getAttribute("position");
    const norm = geo.getAttribute("normal");

    expect(pos.count).toBe(44 * 3);
    expect(norm.count).toBe(44 * 3);

    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const n = new THREE.Vector3();
    const centroid = new THREE.Vector3();

    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      for (const v of [a, b, c]) {
        expect(Math.abs(v.x)).toBeLessThanOrEqual(0.50001);
        expect(Math.abs(v.y)).toBeLessThanOrEqual(0.50001);
        expect(Math.abs(v.z)).toBeLessThanOrEqual(0.50001);
      }
      n.fromBufferAttribute(norm, i);
      expect(n.length()).toBeCloseTo(1, 4);
      centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
      expect(n.dot(centroid)).toBeGreaterThan(0);
    }
    geo.dispose();
  });

  it("solves all 5 crane choreography beats cleanly across hold, swing, lower, pause, gravity, and retract", () => {
    const hold = computeCraneBeat(-0.5);
    expect(hold.phase).toBe("hold");
    expect(hold.yOffset).toBe(ARRIVAL_DROP_M);
    expect(hold.tongOpenRad).toBe(0);
    expect(hold.followsBoomTip).toBe(true);

    const swing = computeCraneBeat(0.6);
    expect(swing.phase).toBe("swing");
    expect(swing.swingOffsetRad).toBeGreaterThan(0);
    expect(swing.tongOpenRad).toBe(0);

    // At t = 4.0s proofTime with startLocalS = 1.5 -> beat t = 2.5s (mid-lowering)
    const lower = computeCraneBeat(2.5);
    expect(lower.phase).toBe("lower");
    expect(lower.swingOffsetRad).toBe(0);
    expect(lower.yOffset).toBeGreaterThan(ARRIVAL_HOVER_Y);
    expect(lower.yOffset).toBeLessThan(ARRIVAL_DROP_M);
    expect(lower.followsBoomTip).toBe(false);

    const pause = computeCraneBeat(3.48);
    expect(pause.phase).toBe("pause");
    expect(pause.yOffset).toBeCloseTo(ARRIVAL_HOVER_Y, 6);

    const gravity = computeCraneBeat(3.59);
    expect(gravity.phase).toBe("gravity");
    expect(gravity.yOffset).toBeGreaterThan(0);
    expect(gravity.yOffset).toBeLessThan(ARRIVAL_HOVER_Y);

    // At t = 5.2s proofTime with startLocalS = 1.5 -> beat t = 3.7s (post-contact dust + tongs opening)
    const retract = computeCraneBeat(3.7);
    expect(retract.phase).toBe("retract");
    expect(retract.yOffset).toBe(0);
    expect(retract.tongOpenRad).toBeGreaterThan(0);
    expect(retract.ropeRetractM).toBeGreaterThan(0);

    const idle = computeCraneBeat(5.0);
    expect(idle.phase).toBe("idle");
    expect(idle.ropeRetractM).toBeCloseTo(0.95, 4);
    expect(idle.tongOpenRad).toBeCloseTo(THREE.MathUtils.degToRad(18), 4);
  });

  it("keeps the animation loop running during scrub when a camera preset spring has not settled", () => {
    expect(
      shouldContinueAnimationLoop({
        reducedMotion: false,
        proofLocked: false,
        isHidden: false,
        scrubTick: 12000,
        cameraSettled: false,
      }),
    ).toBe(true);

    expect(
      shouldContinueAnimationLoop({
        reducedMotion: false,
        proofLocked: false,
        isHidden: false,
        scrubTick: 12000,
        cameraSettled: true,
      }),
    ).toBe(false);

    expect(
      shouldContinueAnimationLoop({
        reducedMotion: true,
        proofLocked: false,
        isHidden: false,
        scrubTick: null,
        cameraSettled: false,
      }),
    ).toBe(false);
    expect(
      shouldContinueAnimationLoop({
        reducedMotion: false,
        proofLocked: true,
        isHidden: false,
        scrubTick: null,
        cameraSettled: false,
      }),
    ).toBe(false);
    expect(
      shouldContinueAnimationLoop({
        reducedMotion: false,
        proofLocked: false,
        isHidden: true,
        scrubTick: null,
        cameraSettled: false,
      }),
    ).toBe(false);
  });
});
