import {
  bayCenterZ,
  CATHEDRAL,
  getCameraPreset,
  getConstructionSite,
  materializeVisibleStones,
  planStoneAtTick,
  type Stone,
  type WorldState,
} from "@cantenary/engine";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createArticulatedMasonGeometry } from "./mason-geometry.js";
import {
  createBeveledAshlarGeometry,
  createFlagstoneFloorMaterial,
  createLancetAndShaftsMesh,
  createMasonSilhouetteMaterial,
  createProceduralStoneMaterial,
  createSkyDome,
  createStaticStoneMaterial,
  createTimberMaterial,
  type StoneMaterialHandle,
} from "./stone-material.js";

export type CameraViewMode = "active-bay" | "nave" | "vault";

export interface CameraViewTargets {
  camTargetPos: [number, number, number];
  lookAtTarget: [number, number, number];
  initCamPos: [number, number, number];
  initLookAtPos: [number, number, number];
}

export const LANTERN_BASE_INTENSITY = 28.0;

/**
 * Computes a gentle ±6% warm lantern breath multiplier around 1.0 (0.94..1.06).
 * Returns 1.0 deterministically when reducedMotion or proofLocked is active.
 */
export function computeLanternFlicker(
  elapsedS: number,
  reducedMotion: boolean,
  proofLocked: boolean,
): number {
  if (reducedMotion || proofLocked || !Number.isFinite(elapsedS)) {
    return 1;
  }
  const wave =
    Math.sin(elapsedS * 1.35) * 0.55 +
    Math.sin(elapsedS * 2.9 + 1.1) * 0.3 +
    Math.sin(elapsedS * 4.7 + 2.4) * 0.15;
  return 1 + wave * 0.06;
}

/** Determines whether the scene animation loop should keep running after the current frame. */
export function shouldContinueAnimationLoop(state: {
  reducedMotion: boolean;
  proofLocked: boolean;
  isHidden: boolean;
  scrubTick: number | null;
  cameraSettled: boolean;
}): boolean {
  return (
    !state.reducedMotion &&
    !state.proofLocked &&
    !state.isHidden &&
    (state.scrubTick === null || !state.cameraSettled)
  );
}

/** Binary-search upper bound: count of elements in sorted `ticks` that are `<= targetTick`. */
export function upperBound(sortedTicks: readonly number[], targetTick: number): number {
  let lo = 0;
  let hi = sortedTicks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedTicks[mid]! <= targetTick) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/** Pure helper computing camera targets for Active Bay, Nave, and Vault presets (§3.2). */
export function computeCameraViewTargets(
  mode: CameraViewMode,
  newestPosition: readonly [number, number, number],
  activeZ: number,
  activeSide: -1 | 1,
  isMobile: boolean,
): CameraViewTargets {
  if (mode === "nave") {
    const camTargetPos: [number, number, number] = [0, 2.4, activeZ + (isMobile ? 18.5 : 15.0)];
    const lookAtTarget: [number, number, number] = [0, 5.8, Math.max(0, activeZ - 14.0)];
    return {
      camTargetPos,
      lookAtTarget,
      initCamPos: camTargetPos,
      initLookAtPos: lookAtTarget,
    };
  }
  if (mode === "vault") {
    const camTargetPos: [number, number, number] = [
      -activeSide * 1.1,
      2.1,
      activeZ + (isMobile ? 4.5 : 3.2),
    ];
    const lookAtTarget: [number, number, number] = [0, 12.6, activeZ - 4.2];
    return {
      camTargetPos,
      lookAtTarget,
      initCamPos: camTargetPos,
      initLookAtPos: lookAtTarget,
    };
  }

  const preset = getCameraPreset(newestPosition[1], isMobile);
  const camZ = activeZ + preset.standoff;
  const focusX = newestPosition[0] * (isMobile ? 0.42 : 0.28);
  const targetLookY =
    !isMobile && preset.band === "floor" ? 3.7 : Math.max(4.4, preset.targetY + 0.4);
  const initLookY =
    !isMobile && preset.band === "floor" ? 3.65 : Math.max(4.1, preset.targetY + 0.1);

  return {
    camTargetPos: [-activeSide * (isMobile ? 0.35 : 0.65), preset.eyeY, camZ],
    lookAtTarget: [focusX, targetLookY, activeZ - 6.5],
    initCamPos: [-activeSide * 0.95, preset.eyeY, camZ + 2.4],
    initLookAtPos: [focusX * 0.75, initLookY, activeZ - 5.5],
  };
}

interface ArrivalAnimation {
  chunkIndex: number; // -1 means active buffer
  instanceIndex: number;
  stone: Stone;
  startLocalS: number;
  serverPlacedAtS: number;
  hoistAudioTriggered: boolean;
  dustTriggered: boolean;
}

interface DustParticle {
  active: boolean;
  startLocalS: number;
  durationS: number;
  drag: number;
  gravityY: number;
  isSilt: boolean;
  origin: THREE.Vector3;
  velocity: THREE.Vector3;
  scale: number;
}

interface SunbeamMote {
  base: THREE.Vector3;
  phase: number;
  speed: number;
  scale: number;
}

export interface CraneBeatState {
  phase: "hold" | "swing" | "lower" | "pause" | "gravity" | "retract" | "idle";
  yOffset: number;
  swingOffsetRad: number;
  swayRad: number;
  tongOpenRad: number;
  ropeRetractM: number;
  followsBoomTip: boolean;
}

// 5-beat physical choreography (§2.3, 4.30s total):
// 0.00-1.20s: Jib boom pivots 28° from hoist well over mortar seat (+1.80m hover, ±0.035 rad sway)
// 1.20-3.40s: Hemp rope lowers stone + clamped scissor tongs (+1.80m -> +0.06m, sway damps to 0)
// 3.40-3.55s: Deliberate 0.15s hover pause at +0.06m above centering guide
// 3.55-3.63s: 0.08s gravity drop onto mortar bed (t = 3.63s contact -> 36-mote dust + thud + cool)
// 3.63-4.30s: Scissor tongs open ±18°, rope retracts +0.95m, boom eases 8° back to standby
export const ARRIVAL_DROP_M = 1.8;
export const ARRIVAL_HOVER_Y = 0.06;
export const ARRIVAL_SWING_S = 1.2;
export const ARRIVAL_LOWER_END_S = 3.4;
export const ARRIVAL_PAUSE_END_S = 3.55;
export const ARRIVAL_CONTACT_S = 3.63;
export const ARRIVAL_TOTAL_S = 4.3;

const CRANE_REF_REACH = 2.2;
const CRANE_TIP_Y = 0.72;
const DUST_POOL_SIZE = 72;
const SUNBEAM_MOTE_COUNT = 72;

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Pure 5-beat kinematics solver for the medieval timber jib crane (§2.3). */
export function computeCraneBeat(t: number): CraneBeatState {
  const maxSwingRad = THREE.MathUtils.degToRad(28);
  const openTongRad = THREE.MathUtils.degToRad(18);
  const standbySwingRad = THREE.MathUtils.degToRad(8);

  if (t < 0) {
    return {
      phase: "hold",
      yOffset: ARRIVAL_DROP_M,
      swingOffsetRad: maxSwingRad,
      swayRad: 0,
      tongOpenRad: 0,
      ropeRetractM: 0,
      followsBoomTip: true,
    };
  }
  if (t < ARRIVAL_SWING_S) {
    const p = easeInOutCubic(t / ARRIVAL_SWING_S);
    return {
      phase: "swing",
      yOffset: ARRIVAL_DROP_M,
      swingOffsetRad: maxSwingRad * (1 - p),
      swayRad: Math.sin(t * 4.2) * 0.035 * Math.sin(p * Math.PI),
      tongOpenRad: 0,
      ropeRetractM: 0,
      followsBoomTip: true,
    };
  }
  if (t < ARRIVAL_LOWER_END_S) {
    const p = easeInOutCubic((t - ARRIVAL_SWING_S) / (ARRIVAL_LOWER_END_S - ARRIVAL_SWING_S));
    return {
      phase: "lower",
      yOffset: ARRIVAL_DROP_M - (ARRIVAL_DROP_M - ARRIVAL_HOVER_Y) * p,
      swingOffsetRad: 0,
      swayRad: Math.sin(t * 4.2) * 0.012 * (1 - p),
      tongOpenRad: 0,
      ropeRetractM: 0,
      followsBoomTip: false,
    };
  }
  if (t < ARRIVAL_PAUSE_END_S) {
    return {
      phase: "pause",
      yOffset: ARRIVAL_HOVER_Y,
      swingOffsetRad: 0,
      swayRad: 0,
      tongOpenRad: 0,
      ropeRetractM: 0,
      followsBoomTip: false,
    };
  }
  if (t < ARRIVAL_CONTACT_S) {
    const gt = (t - ARRIVAL_PAUSE_END_S) / (ARRIVAL_CONTACT_S - ARRIVAL_PAUSE_END_S);
    return {
      phase: "gravity",
      yOffset: ARRIVAL_HOVER_Y * (1 - gt * gt),
      swingOffsetRad: 0,
      swayRad: 0,
      tongOpenRad: 0,
      ropeRetractM: 0,
      followsBoomTip: false,
    };
  }
  if (t < ARRIVAL_TOTAL_S) {
    const rt = easeInOutCubic((t - ARRIVAL_CONTACT_S) / (ARRIVAL_TOTAL_S - ARRIVAL_CONTACT_S));
    return {
      phase: "retract",
      yOffset: 0,
      swingOffsetRad: standbySwingRad * rt,
      swayRad: 0,
      tongOpenRad: openTongRad * Math.min(1, rt * 1.4),
      ropeRetractM: 0.95 * rt,
      followsBoomTip: false,
    };
  }
  return {
    phase: "idle",
    yOffset: 0,
    swingOffsetRad: standbySwingRad,
    swayRad: 0,
    tongOpenRad: openTongRad,
    ropeRetractM: 0.95,
    followsBoomTip: false,
  };
}

function createSoftDustTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, "rgba(214, 206, 190, 0.95)");
    grad.addColorStop(0.55, "rgba(214, 206, 190, 0.35)");
    grad.addColorStop(1, "rgba(214, 206, 190, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function appendPartGeometry(
  targetParts: THREE.BufferGeometry[],
  rawGeo: THREE.BufferGeometry,
  colorHex: number,
  partId: number,
): void {
  const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
  if (geo !== rawGeo) rawGeo.dispose();
  geo.deleteAttribute("uv");
  if (!geo.getAttribute("normal")) geo.computeVertexNormals();
  const count = geo.getAttribute("position").count;
  const col = new THREE.Color(colorHex);
  const colors = new Float32Array(count * 3);
  const partIds = new Float32Array(count).fill(partId);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aPartId", new THREE.BufferAttribute(partIds, 1));
  targetParts.push(geo);
}

function createCraneDynamicAssembly(castShadow: boolean): {
  mesh: THREE.Mesh;
  partMatrices: [THREE.Matrix4, THREE.Matrix4, THREE.Matrix4, THREE.Matrix4];
  dispose: () => void;
} {
  const parts: THREE.BufferGeometry[] = [];
  const oakColor = 0x6e553e;
  const ironColor = 0x2e323a;
  const ropeColor = 0x9c8668;
  const up = new THREE.Vector3(0, 1, 0);

  const pushOrientedCyl = (
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    r: number,
    colorHex: number,
    partId: number,
    radialSegments = 7,
  ) => {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    const cyl = new THREE.CylinderGeometry(r, r, len, radialSegments);
    const quat = new THREE.Quaternion().setFromUnitVectors(up, dir.normalize());
    const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
    cyl.applyMatrix4(new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1)));
    appendPartGeometry(parts, cyl, colorHex, partId);
  };

  // Part 0: Mast collar + sloped jib boom + diagonal brace + pulley sheave
  const collar = new THREE.BoxGeometry(0.24, 0.16, 0.24);
  appendPartGeometry(parts, collar, ironColor, 0);

  const boomStart = new THREE.Vector3(0, 0, -0.14);
  const boomEnd = new THREE.Vector3(0, CRANE_TIP_Y, CRANE_REF_REACH + 0.06);
  const boomDir = new THREE.Vector3().subVectors(boomEnd, boomStart);
  const boomLen = boomDir.length();
  const boomGeo = new THREE.BoxGeometry(0.11, 0.12, boomLen);
  const boomQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), boomDir.clone().normalize());
  const boomMid = new THREE.Vector3().addVectors(boomStart, boomEnd).multiplyScalar(0.5);
  boomGeo.applyMatrix4(new THREE.Matrix4().compose(boomMid, boomQuat, new THREE.Vector3(1, 1, 1)));
  appendPartGeometry(parts, boomGeo, oakColor, 0);

  pushOrientedCyl(
    new THREE.Vector3(0, -1.15, 0.02),
    new THREE.Vector3(0, CRANE_TIP_Y * 0.56, CRANE_REF_REACH * 0.58),
    0.048,
    oakColor,
    0,
  );

  // Forged-iron pulley sheave & bracket at tip
  const pulleyWheel = new THREE.CylinderGeometry(0.085, 0.085, 0.045, 10);
  pulleyWheel.rotateZ(Math.PI / 2);
  pulleyWheel.translate(0, CRANE_TIP_Y - 0.05, CRANE_REF_REACH);
  appendPartGeometry(parts, pulleyWheel, ironColor, 0);

  const tipCap = new THREE.BoxGeometry(0.14, 0.13, 0.14);
  tipCap.translate(0, CRANE_TIP_Y, CRANE_REF_REACH);
  appendPartGeometry(parts, tipCap, ironColor, 0);

  // Part 1: Matte hemp rope (unit length 1.0 hanging downward from y=0 to y=-1)
  const ropeGeo = new THREE.CylinderGeometry(0.016, 0.016, 1.0, 7);
  ropeGeo.translate(0, -0.5, 0);
  appendPartGeometry(parts, ropeGeo, ropeColor, 1);

  // Part 2 & 3: Forged-iron scissor tongs (left = -X, right = +X)
  for (const [idx, sSign] of [
    [2, -1],
    [3, 1],
  ] as const) {
    // Upper lever link crossing at scissor pin
    pushOrientedCyl(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-sSign * 0.12, 0.16, 0),
      0.016,
      ironColor,
      idx,
      6,
    );
    // Lower jaw arm curving outside stone face
    pushOrientedCyl(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(sSign * 0.055, -0.22, 0),
      0.018,
      ironColor,
      idx,
      6,
    );
    // Inward gripping pad clamping stone side
    const pad = new THREE.BoxGeometry(0.075, 0.065, 0.085);
    pad.translate(sSign * 0.018, -0.22, 0);
    appendPartGeometry(parts, pad, ironColor, idx);
  }

  // Central shackle pin attached to Part 2 (keeps zero stretch)
  const pin = new THREE.CylinderGeometry(0.028, 0.028, 0.06, 8);
  pin.rotateX(Math.PI / 2);
  appendPartGeometry(parts, pin, ironColor, 2);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error("Failed to merge crane dynamic assembly");
  }

  const partMatrices: [THREE.Matrix4, THREE.Matrix4, THREE.Matrix4, THREE.Matrix4] = [
    new THREE.Matrix4(),
    new THREE.Matrix4(),
    new THREE.Matrix4(),
    new THREE.Matrix4(),
  ];
  const sharedUniform = { value: partMatrices };

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.18,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPartMat = sharedUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute float aPartId;
        uniform mat4 uPartMat[4];`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
        int pidN = int(clamp(floor(aPartId + 0.5), 0.0, 3.0));
        objectNormal = normalize(mat3(uPartMat[pidN]) * objectNormal);`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        int pidV = int(clamp(floor(aPartId + 0.5), 0.0, 3.0));
        transformed = (uPartMat[pidV] * vec4(transformed, 1.0)).xyz;`,
      );
  };
  mat.customProgramCacheKey = () => "cantenary-crane-v3";

  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });
  depthMat.onBeforeCompile = (shader) => {
    shader.uniforms.uPartMat = sharedUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute float aPartId;
        uniform mat4 uPartMat[4];`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        int pidV = int(clamp(floor(aPartId + 0.5), 0.0, 3.0));
        transformed = (uPartMat[pidV] * vec4(transformed, 1.0)).xyz;`,
      );
  };
  depthMat.customProgramCacheKey = () => "cantenary-crane-depth-v3";

  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = castShadow;
  mesh.frustumCulled = false;
  if (castShadow) {
    mesh.customDepthMaterial = depthMat;
  }

  return {
    mesh,
    partMatrices,
    dispose: () => {
      merged.dispose();
      mat.dispose();
      depthMat.dispose();
    },
  };
}

function createSeatGuideAssembly(): {
  mesh: THREE.Mesh;
  setGlow: (glow: number) => void;
  dispose: () => void;
} {
  const parts: THREE.BufferGeometry[] = [];
  const pushGeo = (raw: THREE.BufferGeometry, colorHex: number, isFrameVal: number) => {
    const geo = raw.index ? raw.toNonIndexed() : raw;
    if (geo !== raw) raw.dispose();
    geo.deleteAttribute("uv");
    if (!geo.getAttribute("normal")) geo.computeVertexNormals();
    const count = geo.getAttribute("position").count;
    const col = new THREE.Color(colorHex);
    const colors = new Float32Array(count * 3);
    const isFrame = new Float32Array(count).fill(isFrameVal);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.setAttribute("aIsFrame", new THREE.BufferAttribute(isFrame, 1));
    parts.push(geo);
  };

  // Fresh #7D7668 mortar bed (0.025m thick, 0.94x footprint)
  const bed = new THREE.BoxGeometry(0.94, 0.025, 0.94);
  pushGeo(bed, 0x7d7668, 0.0);

  // Hairline #E8C48E centering perimeter strips
  for (const zOff of [-0.49, 0.49]) {
    const barZ = new THREE.BoxGeometry(1.0, 0.008, 0.022);
    barZ.translate(0, 0.014, zOff);
    pushGeo(barZ, 0xe8c48e, 1.0);
  }
  for (const xOff of [-0.49, 0.49]) {
    const barX = new THREE.BoxGeometry(0.022, 0.008, 1.0);
    barX.translate(xOff, 0.014, 0);
    pushGeo(barX, 0xe8c48e, 1.0);
  }

  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (!merged) {
    throw new Error("Failed to merge mortar seat guide geometry");
  }

  const uGuideGlow = { value: 0.22 };
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGuideGlow = uGuideGlow;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute float aIsFrame;
        varying float vIsFrame;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vIsFrame = aIsFrame;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uGuideGlow;
        varying float vIsFrame;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(0.910, 0.769, 0.557) * vIsFrame * uGuideGlow;`,
      );
  };
  mat.customProgramCacheKey = () => "cantenary-seat-guide-v3";

  const mesh = new THREE.Mesh(merged, mat);
  mesh.visible = false;
  mesh.frustumCulled = false;

  return {
    mesh,
    setGlow: (glow: number) => {
      uGuideGlow.value = glow;
    },
    dispose: () => {
      merged.dispose();
      mat.dispose();
    },
  };
}

export interface CathedralSceneOptions {
  container: HTMLElement;
  getServerNowSeconds: () => number;
  onContextLost: () => void;
  onContextRestored: () => void;
  onAudioEvent?: (event: "hoist" | "contact") => void;
}

export function computeSitePropsKey(
  activeBay: number,
  activeSide: -1 | 1,
  lanternPos: { x: number; y: number; z: number },
): string {
  return `${activeBay}:${activeSide}:${lanternPos.x.toFixed(2)},${lanternPos.y.toFixed(2)},${lanternPos.z.toFixed(2)}`;
}

export function computeMasonPose(
  figX: number,
  figZ: number,
  activeSide: -1 | 1,
  baseY = 0,
): {
  position: [number, number, number];
  rotationY: number;
  rodX: number;
  rodZ: number;
} {
  const inward = -activeSide;
  return {
    position: [figX, baseY, figZ],
    rotationY: inward > 0 ? 0 : Math.PI,
    rodX: figX + inward * 0.47,
    rodZ: figZ + inward * 0.04,
  };
}

export class CathedralScene {
  private readonly container: HTMLElement;
  private readonly getServerNowSeconds: () => number;
  private readonly onContextLostCb: () => void;
  private readonly onContextRestoredCb: () => void;
  private readonly onAudioEventCb: ((event: "hoist" | "contact") => void) | undefined;

  private readonly isMobile: boolean;
  private baysPerChunk: number;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly stoneHandle: StoneMaterialHandle;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly lanternLight: THREE.PointLight;
  private readonly lanternCore: THREE.Mesh;
  private readonly lanternCoreMat: THREE.MeshBasicMaterial;
  private readonly lanternBaseColor = new THREE.Color(0xe89b48);
  private readonly lancetShaftsMesh: THREE.Mesh;
  private readonly floorMesh: THREE.Mesh;
  private readonly masonMesh: THREE.Mesh;

  private readonly craneAssembly: ReturnType<typeof createCraneDynamicAssembly>;
  private readonly seatGuide: ReturnType<typeof createSeatGuideAssembly>;
  private craneMastPos = new THREE.Vector3(-3.45, 5.55, 29.9);
  private craneTargetStone: Stone | null = null;
  private craneActiveSide: -1 | 1 = -1;

  // Completed InstancedMesh chunks (32+ bays/chunk on mobile, 8 on desktop) + active buffer
  private completedChunks: THREE.InstancedMesh[] = [];
  private completedChunkTicks: number[][] = [];
  private activeMesh: THREE.InstancedMesh | null = null;
  private activeTicks: number[] = [];
  private activeCapacity = 0;
  private activeCount = 0;
  private activeJitterAttr: THREE.InstancedBufferAttribute | null = null;
  private activePlacedAtAttr: THREE.InstancedBufferAttribute | null = null;
  private activeCourseYAttr: THREE.InstancedBufferAttribute | null = null;

  // Consolidated static props keeping Mobile <= 12 / Desktop <= 14 peak draw calls
  private staticBoxMesh: THREE.InstancedMesh | null = null;
  private timberStaticMesh: THREE.Mesh | null = null;
  private ironMesh: THREE.Mesh | null = null;

  private dustMesh: THREE.InstancedMesh;
  private dustParticles: DustParticle[] = [];
  private dustCursor = 0;

  private sunbeamMotesMesh: THREE.InstancedMesh | null = null;
  private sunbeamMotes: SunbeamMote[] = [];

  private world: WorldState | null = null;
  private visibleStones: Stone[] = [];
  private arrivals: ArrivalAnimation[] = [];
  private reducedMotion: boolean;
  private lastContactServerS = -1000;
  private scrubTick: number | null = null;
  private lastScrubShadowMs = 0;
  private chronicleOpen = false;
  private cameraViewMode: CameraViewMode = "active-bay";
  private cameraOverrideTriggered = false;
  private microThudElapsed = -1;

  // Render-on-demand / 24fps ambient idle state (§2.4)
  private rafId: number | null = null;
  private isHidden = false;
  private proofLocked = false;
  private startPerfMs = performance.now();
  private lastFrameMs = performance.now();
  private localElapsedS = 0;

  // Critically damped spring camera state
  private camPos = new THREE.Vector3(0, 1.65, 36.3);
  private camVel = new THREE.Vector3();
  private camTargetPos = new THREE.Vector3(0, 1.65, 36.3);
  private lookAtPos = new THREE.Vector3(-1.2, 3.25, 22.3);
  private lookAtVel = new THREE.Vector3();
  private lookAtTarget = new THREE.Vector3(-1.2, 3.25, 22.3);
  private cameraInitialized = false;
  private lastActiveBay = -1;
  private lastActiveSide: -1 | 1 = -1;
  private lastPropsKey = "";

  private readonly tmpObj = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly motionQuery: MediaQueryList;
  private readonly handleMotionChange: (e: MediaQueryListEvent) => void;
  private readonly handleResize: () => void;
  private readonly handleVisibility: () => void;
  private readonly handleContextLost: (e: Event) => void;
  private readonly handleContextRestored: () => void;

  constructor(options: CathedralSceneOptions) {
    this.container = options.container;
    this.getServerNowSeconds = options.getServerNowSeconds;
    this.onContextLostCb = options.onContextLost;
    this.onContextRestoredCb = options.onContextRestored;
    this.onAudioEventCb = options.onAudioEvent;

    this.isMobile = window.innerWidth < 768;
    this.baysPerChunk = this.isMobile ? 32 : 8;
    this.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.reducedMotion = this.motionQuery.matches;

    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", {
      antialias: !this.isMobile,
      powerPreference: "high-performance",
      alpha: false,
    });
    if (!gl) {
      throw new Error("WebGL2 unavailable");
    }

    // Three.js r170+ pinned renderer config (§3.1)
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      antialias: !this.isMobile,
      powerPreference: "high-performance",
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.5),
    );
    // One cached 2048 directional shadow map, redrawn ONLY on commit; disabled on mobile
    this.renderer.shadowMap.enabled = !this.isMobile;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0e17);
    this.scene.fog = new THREE.FogExp2(0x141820, 0.02);
    this.scene.add(createSkyDome());
    this.lancetShaftsMesh = createLancetAndShaftsMesh();
    this.scene.add(this.lancetShaftsMesh);

    const aspect = Math.max(this.container.clientWidth, 1) / Math.max(this.container.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(this.computeVerticalFov(aspect), aspect, 0.15, 180);

    // Balanced warm/cool sculpting lights (§3 — NO figureFillLight)
    const hemi = new THREE.HemisphereLight(0x5b7399, 0x2a2622, 0.95);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xe8c48e, 2.8);
    this.sunLight.castShadow = !this.isMobile;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 95;
    const shadowBound = 28;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.bias = -0.00015;
    this.sunLight.shadow.normalBias = 0.035;
    this.sunLight.shadow.radius = 2.0;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Soft warm rim catching the 3D mason & #6E553E timber edges (§3)
    this.rimLight = new THREE.DirectionalLight(0xe8c48e, 0.9);
    this.rimLight.castShadow = false;
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    // Mason's lantern: 28 candela ±6%, decay 2, distance 14m, castShadow = false
    this.lanternLight = new THREE.PointLight(0xe89b48, LANTERN_BASE_INTENSITY, 14, 2);
    this.lanternLight.castShadow = false;
    this.scene.add(this.lanternLight);

    // Emissive #E89B48 lantern core seated inside the iron cage on the scaffold bracket
    this.lanternCoreMat = new THREE.MeshBasicMaterial({ color: 0xe89b48 });
    this.lanternCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.062, 0.19, 8),
      this.lanternCoreMat,
    );
    this.lanternCore.visible = false;
    this.scene.add(this.lanternCore);

    // Medieval timber jib crane dynamic assembly (boom, brace, pulley, hemp rope, scissor tongs)
    this.craneAssembly = createCraneDynamicAssembly(!this.isMobile);
    this.craneAssembly.mesh.visible = false;
    this.scene.add(this.craneAssembly.mesh);

    // Prepared mortar bed & #E8C48E centering guide
    this.seatGuide = createSeatGuideAssembly();
    this.scene.add(this.seatGuide.mesh);

    // Weathered staggered flagstone nave floor (§1.3, 0 extra draw calls)
    const floorMat = createFlagstoneFloorMaterial(this.isMobile);
    this.floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(160, 260), floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.receiveShadow = !this.isMobile;
    this.scene.add(this.floorMesh);

    // Grounded 3D sculpted 1.75m medieval mason (#23262E wool tunic + 0.75 Fresnel rim)
    this.masonMesh = new THREE.Mesh(
      createArticulatedMasonGeometry(),
      createMasonSilhouetteMaterial(),
    );
    this.masonMesh.castShadow = !this.isMobile;
    this.masonMesh.receiveShadow = !this.isMobile;
    this.masonMesh.visible = false;
    this.scene.add(this.masonMesh);

    this.stoneHandle = createProceduralStoneMaterial(this.isMobile);

    // Mortar dust instanced billboard pool (hidden when inactive so 0 idle draw calls)
    const softDustTex = createSoftDustTexture();
    const dustGeo = new THREE.PlaneGeometry(0.42, 0.42);
    const dustMat = new THREE.MeshBasicMaterial({
      map: softDustTex,
      color: 0xeae3d6,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, DUST_POOL_SIZE);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.visible = false;
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      this.dustParticles.push({
        active: false,
        startLocalS: -100,
        durationS: 2.5,
        drag: 1.8,
        gravityY: -0.22,
        isSilt: false,
        origin: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        scale: 0,
      });
      this.tmpObj.scale.set(0, 0, 0);
      this.tmpObj.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.tmpObj.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.dustMesh);

    // Desktop-only sunbeam dust motes (+1 draw call desktop, 0 mobile)
    if (!this.isMobile) {
      const moteGeo = new THREE.PlaneGeometry(0.08, 0.08);
      const moteMat = new THREE.MeshBasicMaterial({
        map: softDustTex,
        color: 0xe8c48e,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
      });
      const motesMesh = new THREE.InstancedMesh(moteGeo, moteMat, SUNBEAM_MOTE_COUNT);
      motesMesh.frustumCulled = false;
      for (let i = 0; i < SUNBEAM_MOTE_COUNT; i++) {
        const u = ((i * 73) % 97) / 97;
        const v = ((i * 41 + 19) % 89) / 89;
        const w = ((i * 59 + 31) % 83) / 83;
        this.sunbeamMotes.push({
          base: new THREE.Vector3((u - 0.5) * 6.8, 0.8 + v * 7.5, (w - 0.5) * 11.0),
          phase: (i * 0.618) % (Math.PI * 2),
          speed: 0.08 + (i % 5) * 0.02,
          scale: 0.75 + (i % 4) * 0.22,
        });
      }
      this.sunbeamMotesMesh = motesMesh;
      this.scene.add(motesMesh);
    }

    this.handleMotionChange = (e: MediaQueryListEvent) => {
      this.reducedMotion = e.matches;
      if (this.reducedMotion) {
        this.stopLoop();
        this.updateLanternWarmth(0);
        this.seatGuide.setGlow(0.22);
        this.snapAllArrivals();
        this.renderOnce();
      } else {
        this.ensureLoopRunning();
      }
    };
    this.motionQuery.addEventListener("change", this.handleMotionChange);

    this.handleResize = () => {
      this.resize();
      this.ensureLoopRunning();
    };
    window.addEventListener("resize", this.handleResize);

    this.handleVisibility = () => {
      this.isHidden = document.hidden;
      if (this.isHidden) {
        this.stopLoop();
      } else {
        this.snapAllArrivals();
        if (this.scrubTick !== null) {
          this.applyScrubTick(this.scrubTick);
        }
        this.lastFrameMs = performance.now();
        this.renderOnce();
        this.ensureLoopRunning();
      }
    };
    document.addEventListener("visibilitychange", this.handleVisibility);

    this.handleContextLost = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
      this.onContextLostCb();
    };
    this.renderer.domElement.addEventListener("webglcontextlost", this.handleContextLost);

    this.handleContextRestored = () => {
      this.onContextRestoredCb();
      if (this.world) {
        this.rebuildAllGeometry(this.world, false);
        this.markShadowDirty();
        this.renderOnce();
      }
    };
    this.renderer.domElement.addEventListener("webglcontextrestored", this.handleContextRestored);

    this.resize();
  }

  /** Guarantees >= 36° horizontal FOV on portrait mobile (~68-70° vFOV) and 40° vFOV on desktop. */
  private computeVerticalFov(aspect: number): number {
    if (aspect >= 1) return 40;
    const minHfovRad = THREE.MathUtils.degToRad(36);
    const vfovRad = 2 * Math.atan(Math.tan(minHfovRad / 2) / Math.max(aspect, 0.35));
    return Math.min(74, Math.max(40, THREE.MathUtils.radToDeg(vfovRad)));
  }

  public setWorld(nextWorld: WorldState): void {
    const isInitialLoad = this.world === null;
    this.world = nextWorld;
    this.visibleStones = materializeVisibleStones(nextWorld);

    if (isInitialLoad) {
      const nowMs = performance.now();
      this.startPerfMs = nowMs;
      this.lastFrameMs = nowMs;
      this.localElapsedS = 0;
    }

    this.rebuildAllGeometry(nextWorld, isInitialLoad);
    this.markShadowDirty();

    const proofParam = new URLSearchParams(window.location.search).get("proofTime");
    if (isInitialLoad && proofParam !== null) {
      const targetS = Number.parseFloat(proofParam);
      if (Number.isFinite(targetS) && targetS >= 0) {
        this.seekProofTime(targetS);
        return;
      }
    }

    this.ensureLoopRunning();
  }

  /**
   * Deterministic non-mutating seek used by scripts/render-proof.mjs to capture
   * exact Phase 3 frames (t=0s hold, t=4.0s mid-lowering, t=5.2s contact + dust).
   */
  public seekProofTime(targetSeconds: number): void {
    this.proofLocked = true;
    this.stopLoop();
    for (const a of this.arrivals) {
      a.startLocalS = 1.5;
    }
    const stepDt = 1 / 60;
    const steps = Math.max(1, Math.round(targetSeconds / stepDt));
    this.localElapsedS = 0;
    if (targetSeconds === 0) {
      this.stepAnimations(0);
    } else {
      for (let i = 0; i < steps; i++) {
        this.localElapsedS = (i + 1) * stepDt;
        this.stepAnimations(stepDt);
      }
    }
    this.markShadowDirty();
    this.renderOnce();
  }

  public setChronicleOpen(open: boolean): void {
    this.chronicleOpen = open;
    if (open && !this.reducedMotion) {
      this.ensureLoopRunning();
    }
  }

  public setCameraView(mode: CameraViewMode): void {
    this.cameraViewMode = mode;
    this.cameraOverrideTriggered = true;
    if (!this.world || this.visibleStones.length === 0) return;
    const site = getConstructionSite(this.world, this.visibleStones);
    const activeSide = (site.newestStone.position[0] < 0 ? -1 : 1) as -1 | 1;
    const targets = computeCameraViewTargets(
      mode,
      site.newestStone.position,
      site.activeBayZ,
      activeSide,
      this.isMobile,
    );
    this.camTargetPos.set(...targets.camTargetPos);
    this.lookAtTarget.set(...targets.lookAtTarget);

    if (this.reducedMotion) {
      this.camPos.copy(this.camTargetPos);
      this.lookAtPos.copy(this.lookAtTarget);
      this.camVel.set(0, 0, 0);
      this.lookAtVel.set(0, 0, 0);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAtPos);
      this.renderOnce();
      return;
    }

    this.ensureLoopRunning();
  }

  public setScrubTick(tick: number | null): void {
    if (!this.world) return;
    if (tick === null) {
      this.scrubTick = null;
      for (let i = 0; i < this.completedChunks.length; i++) {
        const chunk = this.completedChunks[i]!;
        chunk.count = this.completedChunkTicks[i]?.length ?? 0;
      }
      if (this.activeMesh) {
        this.activeMesh.count = this.activeCount;
      }
      if (this.staticBoxMesh) this.staticBoxMesh.visible = true;
      this.lancetShaftsMesh.visible = true;
      if (this.timberStaticMesh) this.timberStaticMesh.visible = true;
      if (this.ironMesh) this.ironMesh.visible = true;
      this.masonMesh.visible = true;
      this.lanternCore.visible = true;
      this.craneAssembly.mesh.visible = true;
      this.updateIdleSeatGuide();
      this.markShadowDirty();
      this.renderOnce();
      this.ensureLoopRunning();
      return;
    }

    const clamped = Math.max(0, Math.min(this.world.count, Math.round(tick)));
    this.scrubTick = clamped;
    this.clearPendingArrivalsForScrub();
    this.applyScrubTick(clamped);

    const nowMs = performance.now();
    if (nowMs - this.lastScrubShadowMs >= 150) {
      this.lastScrubShadowMs = nowMs;
      this.markShadowDirty();
    }
    this.renderOnce();
  }

  public flushScrubShadow(): void {
    if (this.scrubTick === null) return;
    this.lastScrubShadowMs = performance.now();
    this.markShadowDirty();
    this.renderOnce();
  }

  private clearPendingArrivalsForScrub(): void {
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      this.dustParticles[i]!.active = false;
    }
    this.dustMesh.visible = false;
    if (!this.activeMesh || !this.activePlacedAtAttr || this.arrivals.length === 0) {
      this.arrivals = [];
      return;
    }
    for (const a of this.arrivals) {
      this.writeMatrix(this.activeMesh, a.instanceIndex, a.stone, 0);
      this.activePlacedAtAttr.setX(a.instanceIndex, -1000);
    }
    this.arrivals = [];
    this.activeMesh.instanceMatrix.needsUpdate = true;
    this.activePlacedAtAttr.needsUpdate = true;
  }

  private applyScrubTick(tick: number): void {
    for (let i = 0; i < this.completedChunks.length; i++) {
      const chunk = this.completedChunks[i]!;
      const ticks = this.completedChunkTicks[i] ?? [];
      chunk.count = upperBound(ticks, tick);
    }
    if (this.activeMesh) {
      this.activeMesh.count = upperBound(this.activeTicks, tick);
    }

    const hasFourBays = tick >= 4 * CATHEDRAL.STONES_PER_BAY;
    const hasFirstBay = tick >= CATHEDRAL.STONES_PER_BAY;
    const hasActiveBayProps = tick >= (this.world?.seed.initialCount ?? 0);

    if (this.staticBoxMesh) this.staticBoxMesh.visible = hasFourBays;
    this.lancetShaftsMesh.visible = hasFirstBay;
    if (this.timberStaticMesh) this.timberStaticMesh.visible = hasActiveBayProps;
    if (this.ironMesh) this.ironMesh.visible = hasActiveBayProps;
    this.masonMesh.visible = hasActiveBayProps;
    this.lanternCore.visible = hasActiveBayProps;
    this.craneAssembly.mesh.visible = hasActiveBayProps;
    if (!hasActiveBayProps) {
      this.seatGuide.mesh.visible = false;
    }
  }

  public appendLiveStone(stone: Stone, updatedWorld: WorldState): void {
    this.world = updatedWorld;
    this.visibleStones.push(stone);

    const activeBay = updatedWorld.cursor.bay;
    const isScrubbing = this.scrubTick !== null;

    if (stone.bay !== this.lastActiveBay) {
      this.rebuildAllGeometry(updatedWorld, false);
    } else if (this.activeMesh && this.activeCount < this.activeCapacity) {
      const idx = this.activeCount;
      this.activeCount += 1;
      this.activeTicks.push(stone.tick);
      this.activeJitterAttr!.setX(idx, stone.material.variant);
      this.activeCourseYAttr!.setX(idx, stone.material.courseY);
      this.activeJitterAttr!.needsUpdate = true;
      this.activeCourseYAttr!.needsUpdate = true;

      if (isScrubbing || this.reducedMotion) {
        this.writeMatrix(this.activeMesh, idx, stone, 0);
        this.activePlacedAtAttr!.setX(idx, -1000);
        this.activePlacedAtAttr!.needsUpdate = true;
        this.activeMesh.instanceMatrix.needsUpdate = true;
        if (!isScrubbing && this.reducedMotion && !this.proofLocked) {
          this.onAudioEventCb?.("contact");
        }
      } else {
        this.queueArrival(idx, stone, this.localElapsedS);
      }

      if (!isScrubbing) {
        this.activeMesh.count = this.activeCount;
      }
      this.updateSiteProps(updatedWorld, false);
    } else {
      this.rebuildAllGeometry(updatedWorld, false);
    }

    if (activeBay !== this.lastActiveBay) {
      this.lastActiveBay = activeBay;
    }

    if (this.scrubTick !== null) {
      this.applyScrubTick(this.scrubTick);
      this.renderOnce();
      return;
    }

    this.markShadowDirty();
    this.ensureLoopRunning();
  }

  private rebuildAllGeometry(world: WorldState, isInitialLoad: boolean): void {
    for (const chunk of this.completedChunks) {
      this.scene.remove(chunk);
      chunk.geometry.dispose();
    }
    this.completedChunks = [];
    this.completedChunkTicks = [];
    this.activeTicks = [];
    this.arrivals = [];

    const activeBay = world.cursor.bay;
    // Scale mobile baysPerChunk if world grows beyond 32 bays so total DCs stay <= 12
    this.baysPerChunk = this.isMobile ? (activeBay > 32 ? 64 : 32) : 8;

    const chunkMap = new Map<number, Stone[]>();
    const activeBayStones: Stone[] = [];

    for (const s of this.visibleStones) {
      if (s.bay < activeBay) {
        const chunkIdx = Math.floor((s.bay - 1) / this.baysPerChunk);
        const list = chunkMap.get(chunkIdx);
        if (list) list.push(s);
        else chunkMap.set(chunkIdx, [s]);
      } else {
        activeBayStones.push(s);
      }
    }

    // Completed chunks: 44-tri beveled ashlar on desktop; 12-tri shader-chamfered box on mobile (§1.1)
    for (const stones of chunkMap.values()) {
      const geo = this.isMobile ? new THREE.BoxGeometry(1, 1, 1) : createBeveledAshlarGeometry();
      const jitter = new Float32Array(stones.length);
      const placed = new Float32Array(stones.length).fill(-1000);
      const course = new Float32Array(stones.length);
      geo.setAttribute("aJitter", new THREE.InstancedBufferAttribute(jitter, 1));
      geo.setAttribute("aPlacedAt", new THREE.InstancedBufferAttribute(placed, 1));
      geo.setAttribute("aCourseY", new THREE.InstancedBufferAttribute(course, 1));

      const mesh = new THREE.InstancedMesh(geo, this.stoneHandle.material, stones.length);
      mesh.castShadow = !this.isMobile;
      mesh.receiveShadow = !this.isMobile;
      mesh.frustumCulled = false;

      const ticks: number[] = new Array(stones.length);
      for (let i = 0; i < stones.length; i++) {
        const s = stones[i]!;
        ticks[i] = s.tick;
        jitter[i] = s.material.variant;
        course[i] = s.material.courseY;
        this.writeMatrix(mesh, i, s, 0);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.scene.add(mesh);
      this.completedChunks.push(mesh);
      this.completedChunkTicks.push(ticks);
    }

    // Active bay buffer: 44-tri beveled ashlar on BOTH desktop and mobile (§1.1)
    const capacity = Math.max(1024, activeBayStones.length + 256);
    if (this.activeMesh) {
      this.scene.remove(this.activeMesh);
      this.activeMesh.geometry.dispose();
    }
    const activeGeo = createBeveledAshlarGeometry();
    this.activeJitterAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.activePlacedAtAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(capacity).fill(-1000),
      1,
    );
    this.activeCourseYAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    activeGeo.setAttribute("aJitter", this.activeJitterAttr);
    activeGeo.setAttribute("aPlacedAt", this.activePlacedAtAttr);
    activeGeo.setAttribute("aCourseY", this.activeCourseYAttr);

    this.activeMesh = new THREE.InstancedMesh(activeGeo, this.stoneHandle.material, capacity);
    this.activeMesh.castShadow = !this.isMobile;
    this.activeMesh.receiveShadow = !this.isMobile;
    this.activeMesh.frustumCulled = false;
    this.activeCapacity = capacity;
    this.activeCount = activeBayStones.length;
    this.activeMesh.count = this.activeCount;
    this.activeTicks = new Array(activeBayStones.length);

    for (let i = 0; i < activeBayStones.length; i++) {
      const s = activeBayStones[i]!;
      this.activeTicks[i] = s.tick;
      this.activeJitterAttr.setX(i, s.material.variant);
      this.activeCourseYAttr.setX(i, s.material.courseY);
      const isNewest = i === activeBayStones.length - 1;

      if (isInitialLoad && isNewest && !this.reducedMotion && this.scrubTick === null) {
        // First arrival starts at t = 1.5s so t=4.0s captures mid-lowering & t=5.2s captures dust (§2.3)
        this.queueArrival(i, s, 1.5);
      } else {
        this.activePlacedAtAttr.setX(i, -1000);
        this.writeMatrix(this.activeMesh, i, s, 0);
      }
    }

    this.activeMesh.instanceMatrix.needsUpdate = true;
    this.activeJitterAttr.needsUpdate = true;
    this.activePlacedAtAttr.needsUpdate = true;
    this.activeCourseYAttr.needsUpdate = true;
    this.scene.add(this.activeMesh);

    this.updateSiteProps(world, isInitialLoad);
    if (this.scrubTick !== null) {
      this.applyScrubTick(this.scrubTick);
    }
  }

  private queueArrival(instanceIndex: number, stone: Stone, startLocalS: number): void {
    if (!this.activeMesh || !this.activePlacedAtAttr) return;
    // Enforce arrivals.length <= 1 on mobile so seatGuideMesh and dustMesh never overlap (>12 DCs)
    if (this.isMobile && this.arrivals.length > 0) {
      this.snapAllArrivals();
    }
    const serverPlaced = Date.parse(stone.placedAt) / 1000;
    const validServerPlaced = Number.isNaN(serverPlaced)
      ? this.getServerNowSeconds()
      : serverPlaced;

    this.writeMatrix(this.activeMesh, instanceIndex, stone, ARRIVAL_DROP_M);
    this.activePlacedAtAttr.setX(instanceIndex, 1e12);
    this.activePlacedAtAttr.needsUpdate = true;
    this.activeMesh.instanceMatrix.needsUpdate = true;

    this.arrivals.push({
      chunkIndex: -1,
      instanceIndex,
      stone,
      startLocalS,
      serverPlacedAtS: validServerPlaced,
      hoistAudioTriggered: false,
      dustTriggered: false,
    });
    this.craneTargetStone = stone;
    this.positionSeatGuideForStone(stone);
    if (this.isMobile) {
      this.dustMesh.visible = false;
    }
    this.seatGuide.mesh.visible = true;
    this.updateCraneForBeat(stone, computeCraneBeat(-1));
  }

  private positionSeatGuideForStone(stone: {
    position: readonly [number, number, number];
    size: readonly [number, number, number];
    rotation: readonly [number, number, number];
  }): void {
    this.seatGuide.mesh.position.set(
      stone.position[0],
      stone.position[1] - stone.size[1] * 0.5 + 0.0125,
      stone.position[2],
    );
    this.seatGuide.mesh.rotation.set(stone.rotation[0], stone.rotation[1], stone.rotation[2]);
    this.seatGuide.mesh.scale.set(stone.size[0], 1, stone.size[2]);
  }

  private updateIdleSeatGuide(): void {
    if (!this.world || this.scrubTick !== null || this.arrivals.length > 0) return;
    if (this.isMobile && this.dustMesh.visible) {
      this.seatGuide.mesh.visible = false;
      return;
    }
    const nextPlanned = planStoneAtTick(this.world.count + 1);
    this.positionSeatGuideForStone(nextPlanned);
    this.seatGuide.mesh.visible = true;
  }

  private updateCraneForBeat(stone: Stone, beat: CraneBeatState, idleTimeS = 0): void {
    this.craneAssembly.mesh.position.copy(this.craneMastPos);
    this.craneAssembly.mesh.visible =
      this.scrubTick === null || this.scrubTick >= (this.world?.seed.initialCount ?? 0);

    const dx = stone.position[0] - this.craneMastPos.x;
    const dz = stone.position[2] - this.craneMastPos.z;
    const reach = Math.max(0.6, Math.hypot(dx, dz));
    const targetYaw = Math.atan2(dx, dz);
    const swingSign = dz >= 0 ? -this.craneActiveSide : this.craneActiveSide;
    const boomYaw = targetYaw + swingSign * beat.swingOffsetRad;

    const scaleZ = reach / CRANE_REF_REACH;
    this.tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), boomYaw);
    this.tmpVec.set(0, 0, 0);
    this.tmpScale.set(1, 1, scaleZ);
    this.craneAssembly.partMatrices[0].compose(this.tmpVec, this.tmpQuat, this.tmpScale);

    const tipX = Math.sin(boomYaw) * reach;
    const tipZ = Math.cos(boomYaw) * reach;
    const tipWorldY = this.craneMastPos.y + CRANE_TIP_Y;

    const stoneTopWorldY = stone.position[1] + beat.yOffset + stone.size[1] * 0.5;
    const gripWorldY = stoneTopWorldY + 0.22 + beat.ropeRetractM;
    const ropeLen = Math.max(0.28, tipWorldY - gripWorldY);

    // Subtle compound breeze sway when idle
    const swayRad =
      beat.phase === "idle" && !this.reducedMotion && !this.proofLocked
        ? Math.sin(idleTimeS * ((Math.PI * 2) / 4.8)) * 0.013 +
          Math.sin(idleTimeS * ((Math.PI * 2) / 7.3) + 1.1) * 0.009
        : beat.swayRad;

    const swayEuler = new THREE.Euler(swayRad * 0.65, boomYaw, swayRad, "YXZ");
    const swayQuat = new THREE.Quaternion().setFromEuler(swayEuler);
    this.tmpVec.set(tipX, CRANE_TIP_Y, tipZ);
    this.tmpScale.set(1, ropeLen, 1);
    this.craneAssembly.partMatrices[1].compose(this.tmpVec, swayQuat, this.tmpScale);

    const gripLocal = new THREE.Vector3(0, -ropeLen, 0)
      .applyQuaternion(swayQuat)
      .add(this.tmpVec);

    // If swinging in Beat 1, return swung world coordinates for the suspended stone
    if (beat.followsBoomTip && this.activeMesh) {
      const worldX = this.craneMastPos.x + gripLocal.x;
      const worldY = this.craneMastPos.y + gripLocal.y - 0.22 - stone.size[1] * 0.5;
      const worldZ = this.craneMastPos.z + gripLocal.z;
      this.tmpObj.position.set(worldX, worldY, worldZ);
      this.tmpObj.rotation.set(swayRad * 0.5, boomYaw, swayRad * 0.6);
      this.tmpObj.scale.set(stone.size[0], stone.size[1], stone.size[2]);
      this.tmpObj.updateMatrix();
      const activeArr = this.arrivals.find((a) => a.stone.tick === stone.tick);
      if (activeArr) {
        this.activeMesh.setMatrixAt(activeArr.instanceIndex, this.tmpObj.matrix);
        this.activeMesh.instanceMatrix.needsUpdate = true;
      }
    }

    const clampHalfW = Math.min(0.42, stone.size[0] * 0.48);
    const tongYaw = beat.followsBoomTip ? boomYaw : stone.rotation[1];
    const baseTongQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), tongYaw);

    for (const [partIdx, sSign] of [
      [2, -1],
      [3, 1],
    ] as const) {
      const lateralOffset = new THREE.Vector3(sSign * clampHalfW, 0, 0).applyQuaternion(baseTongQuat);
      const jawOpenQuat = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        sSign * beat.tongOpenRad,
      );
      const finalTongQuat = baseTongQuat.clone().multiply(jawOpenQuat);
      this.tmpVec.copy(gripLocal).add(lateralOffset);
      this.tmpScale.set(1, 1, 1);
      this.craneAssembly.partMatrices[partIdx].compose(this.tmpVec, finalTongQuat, this.tmpScale);
    }
  }

  private writeMatrix(
    mesh: THREE.InstancedMesh,
    index: number,
    stone: Stone,
    yOffset: number,
  ): void {
    this.tmpObj.position.set(stone.position[0], stone.position[1] + yOffset, stone.position[2]);
    this.tmpObj.rotation.set(stone.rotation[0], stone.rotation[1], stone.rotation[2]);
    this.tmpObj.scale.set(stone.size[0], stone.size[1], stone.size[2]);
    this.tmpObj.updateMatrix();
    mesh.setMatrixAt(index, this.tmpObj.matrix);
  }

  private updateSiteProps(world: WorldState, isInitialLoad: boolean): void {
    const site = getConstructionSite(world, this.visibleStones);
    const activeZ = site.activeBayZ;
    const newest = site.newestStone;
    const activeSide = (newest.position[0] < 0 ? -1 : 1) as -1 | 1;
    this.craneActiveSide = activeSide;
    this.craneTargetStone = newest;

    // True 18° elevation vector from target to sun (§3)
    const sunTarget = new THREE.Vector3(activeSide * 2, 4.5, activeZ - 10);
    this.sunLight.target.position.copy(sunTarget);
    const elevRad = THREE.MathUtils.degToRad(18);
    const sunDist = 44;
    const horizDist = Math.cos(elevRad) * sunDist;
    const azimRad = THREE.MathUtils.degToRad(activeSide < 0 ? 35 : 145);
    this.sunLight.position.set(
      sunTarget.x + Math.cos(azimRad) * horizDist,
      sunTarget.y + Math.sin(elevRad) * sunDist,
      sunTarget.z + Math.sin(azimRad) * horizDist,
    );
    this.sunLight.target.updateMatrixWorld();

    // Soft warm rim light catching the 3D mason & timber scaffolding edges
    this.rimLight.position.set(activeSide * 10, 7, activeZ - 6);
    this.rimLight.target.position.set(activeSide * CATHEDRAL.NAVE_HALF_WIDTH, 2.5, activeZ);
    this.rimLight.target.updateMatrixWorld();

    // Mason's lantern anchored via 0.35m timber bracket + 0.18m iron drop chain off front inner scaffold pole
    const activeInnerX = activeSide * (CATHEDRAL.NAVE_HALF_WIDTH - 1.35);
    const lanternZ = activeZ + 1.1;
    const bracketY = Math.max(3.6, Math.min(site.lanternPosition[1] + 0.3, 6.2));
    const lanternPos = new THREE.Vector3(
      activeInnerX - activeSide * 0.35,
      bracketY - 0.3,
      lanternZ,
    );
    this.lanternLight.position.copy(lanternPos);
    this.lanternCore.position.copy(lanternPos);
    this.lanternCore.visible = true;
    this.floorMesh.position.z = activeZ - 14;

    // Crane mast pivot anchored on active scaffold's inner-front corner
    const scaffoldH = CATHEDRAL.PIER_SPRING_Y + 2.8;
    const pivotY = Math.min(scaffoldH - 0.6, Math.max(5.15, newest.position[1] + 1.35));
    this.craneMastPos.set(activeInnerX, pivotY, activeZ + 1.1);

    const propsKey = computeSitePropsKey(site.activeBay, activeSide, lanternPos);
    if (propsKey !== this.lastPropsKey || isInitialLoad) {
      this.rebuildMergedStaticProps(activeZ, activeSide, lanternPos);
      this.lastPropsKey = propsKey;
    }

    if (this.arrivals.length === 0) {
      this.updateCraneForBeat(newest, computeCraneBeat(ARRIVAL_TOTAL_S + 1), this.localElapsedS);
      this.updateIdleSeatGuide();
    }

    // Camera targets honoring active CameraViewMode (§3.2)
    const targets = computeCameraViewTargets(
      this.cameraViewMode,
      newest.position,
      activeZ,
      activeSide,
      this.isMobile,
    );
    this.camTargetPos.set(...targets.camTargetPos);
    this.lookAtTarget.set(...targets.lookAtTarget);

    if (!this.cameraInitialized) {
      this.cameraInitialized = true;
      if (this.reducedMotion) {
        this.camPos.copy(this.camTargetPos);
        this.lookAtPos.copy(this.lookAtTarget);
      } else {
        this.camPos.set(...targets.initCamPos);
        this.lookAtPos.set(...targets.initLookAtPos);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAtPos);
    } else if (
      this.reducedMotion &&
      (site.activeBay !== this.lastActiveBay || activeSide !== this.lastActiveSide)
    ) {
      this.camPos.copy(this.camTargetPos);
      this.lookAtPos.copy(this.lookAtTarget);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAtPos);
    }

    if (this.sunbeamMotesMesh) {
      this.updateSunbeamMotes(activeZ, this.localElapsedS);
    }

    this.lastActiveBay = site.activeBay;
    this.lastActiveSide = activeSide;
  }

  private updateSunbeamMotes(activeZ: number, elapsedS: number): void {
    if (!this.sunbeamMotesMesh) return;
    const bayCenter = activeZ - 3.6;
    for (let i = 0; i < this.sunbeamMotes.length; i++) {
      const m = this.sunbeamMotes[i]!;
      const t = elapsedS * m.speed + m.phase;
      const dx = Math.sin(t) * 0.28;
      const dy = Math.cos(t * 0.7) * 0.22;
      const dz = Math.sin(t * 0.85 + 1.2) * 0.26;
      this.tmpObj.position.set(m.base.x + dx, m.base.y + dy, bayCenter + m.base.z + dz);
      this.tmpObj.quaternion.copy(this.camera.quaternion);
      this.tmpObj.scale.set(m.scale, m.scale, m.scale);
      this.tmpObj.updateMatrix();
      this.sunbeamMotesMesh.setMatrixAt(i, this.tmpObj.matrix);
    }
    this.sunbeamMotesMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Merges static architectural boxes (pier mortar cores, North Aisle dado portal,
   * trestle dressing block, choir end wall), ALL static timber (scaffold poles/planks,
   * centering truss, oak door, Bay 05 trestle bench + mallet, static crane mast),
   * and ALL forged ironwork into 3 meshes so total DCs stay <= 12 mobile / <= 14 desktop.
   */
  private rebuildMergedStaticProps(
    activeZ: number,
    activeSide: -1 | 1,
    lanternPos: THREE.Vector3,
  ): void {
    for (const old of [this.staticBoxMesh, this.timberStaticMesh, this.ironMesh]) {
      if (old) {
        this.scene.remove(old);
        old.geometry.dispose();
        (old.material as THREE.Material).dispose();
      }
    }
    this.staticBoxMesh = null;
    this.timberStaticMesh = null;
    this.ironMesh = null;

    const stoneBoxes: Array<{
      pos: THREE.Vector3;
      scale: THREE.Vector3;
      rotX?: number;
      rotY?: number;
      rotZ?: number;
      color: number;
    }> = [];
    const timberGeos: THREE.BufferGeometry[] = [];
    const ironGeos: THREE.BufferGeometry[] = [];

    const pushColoredGeo = (
      list: THREE.BufferGeometry[],
      rawGeo: THREE.BufferGeometry,
      colorHex: number,
    ) => {
      const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
      if (geo !== rawGeo) rawGeo.dispose();
      geo.deleteAttribute("uv");
      if (!geo.getAttribute("normal")) geo.computeVertexNormals();
      const count = geo.getAttribute("position").count;
      const col = this.tmpColor.setHex(colorHex);
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = col.r;
        colors[i * 3 + 1] = col.g;
        colors[i * 3 + 2] = col.b;
      }
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      list.push(geo);
    };

    const pushTimberBox = (
      pos: THREE.Vector3,
      scale: THREE.Vector3,
      colorHex: number,
      rotX = 0,
      rotY = 0,
      rotZ = 0,
    ) => {
      const g = new THREE.BoxGeometry(1, 1, 1);
      this.tmpObj.position.copy(pos);
      this.tmpObj.rotation.set(rotX, rotY, rotZ);
      this.tmpObj.scale.copy(scale);
      this.tmpObj.updateMatrix();
      g.applyMatrix4(this.tmpObj.matrix);
      pushColoredGeo(timberGeos, g, colorHex);
    };

    const up = new THREE.Vector3(0, 1, 0);
    const pushTimberCyl = (
      p1: THREE.Vector3,
      p2: THREE.Vector3,
      r: number,
      colorHex: number,
      radialSegments = 7,
    ) => {
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      const g = new THREE.CylinderGeometry(r, r, len, radialSegments);
      const mid = new THREE.Vector3().copy(p1).addScaledVector(dir, 0.5);
      const quat = new THREE.Quaternion().setFromUnitVectors(up, dir.normalize());
      g.applyMatrix4(new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1)));
      pushColoredGeo(timberGeos, g, colorHex);
    };

    const pushIronBox = (
      pos: THREE.Vector3,
      scale: THREE.Vector3,
      colorHex: number,
      rotY = 0,
      rotZ = 0,
    ) => {
      const g = new THREE.BoxGeometry(1, 1, 1);
      this.tmpObj.position.copy(pos);
      this.tmpObj.rotation.set(0, rotY, rotZ);
      this.tmpObj.scale.copy(scale);
      this.tmpObj.updateMatrix();
      g.applyMatrix4(this.tmpObj.matrix);
      pushColoredGeo(ironGeos, g, colorHex);
    };

    // 1. Recessed #4A463E mortar cores inside piers
    const pierMaxY = new Map<string, { x: number; z: number; maxY: number }>();
    for (const s of this.visibleStones) {
      if (s.kind !== "pier" && s.kind !== "plinth") continue;
      if (!s.part.includes("Pier") && !s.part.startsWith("Plinth")) continue;
      const side = s.position[0] < 0 ? -1 : 1;
      const key = `${s.bay}:${side}`;
      const top = s.position[1] + s.size[1] * 0.4;
      const existing = pierMaxY.get(key);
      if (!existing || top > existing.maxY) {
        pierMaxY.set(key, {
          x: side * CATHEDRAL.NAVE_HALF_WIDTH,
          z: bayCenterZ(s.bay),
          maxY: top,
        });
      }
    }
    for (const info of pierMaxY.values()) {
      const h = Math.max(0.2, info.maxY - 0.12);
      stoneBoxes.push({
        pos: new THREE.Vector3(info.x, h * 0.5, info.z),
        scale: new THREE.Vector3(0.96, h, 0.96),
        color: 0x4a463e,
      });
    }

    // 2. Desaturated weathered oak/larch scaffolding, forged-iron couplers, rope lashings, & 4-plank catwalks
    const poleColor = 0x594b3c;
    const oakColor = 0x6e553e;
    const plankTones = [0x7c6852, 0x6b5a48, 0x857058, 0x5e4e3e];
    const ironColor = 0x58534c;
    const lashingColor = 0x382f27;
    const scaffoldH = CATHEDRAL.PIER_SPRING_Y + 2.8;
    const zOffs = [-1.1, 1.1];
    let plankIdx = 0;

    for (const side of [-1, 1] as const) {
      const innerX = side * (CATHEDRAL.NAVE_HALF_WIDTH - 1.35);
      const outerX = side * (CATHEDRAL.NAVE_HALF_WIDTH - 0.15);

      for (const dz of zOffs) {
        const isCraneMastCorner = side === activeSide && dz > 0;
        if (isCraneMastCorner) {
          // Heavy static crane mast (r = 0.095m, #6E553E, y = 0 .. scaffoldH + 1.6m, §2.1)
          pushTimberCyl(
            new THREE.Vector3(innerX, 0, activeZ + dz),
            new THREE.Vector3(innerX, scaffoldH + 1.6, activeZ + dz),
            0.095,
            oakColor,
            8,
          );
          // Forged-iron mast collar bands tying crane mast into scaffold
          for (const bandY of [1.35, 2.8, 5.6, 8.4]) {
            pushIronBox(
              new THREE.Vector3(innerX, bandY, activeZ + dz),
              new THREE.Vector3(0.24, 0.12, 0.24),
              0x2e323a,
            );
          }
        } else {
          pushTimberCyl(
            new THREE.Vector3(innerX, 0, activeZ + dz),
            new THREE.Vector3(innerX, scaffoldH, activeZ + dz),
            0.06,
            poleColor,
          );
        }
        pushTimberCyl(
          new THREE.Vector3(outerX, 0, activeZ + dz),
          new THREE.Vector3(outerX, scaffoldH, activeZ + dz),
          0.06,
          poleColor,
        );
      }

      if (side === activeSide) {
        const lowY = 1.35;
        pushTimberCyl(
          new THREE.Vector3(innerX, lowY, activeZ + zOffs[0]!),
          new THREE.Vector3(innerX, lowY, activeZ + zOffs[1]!),
          0.052,
          poleColor,
        );
        pushTimberCyl(
          new THREE.Vector3(innerX, lowY, activeZ + zOffs[0]!),
          new THREE.Vector3(outerX, lowY, activeZ + zOffs[0]!),
          0.05,
          poleColor,
        );
        pushTimberCyl(
          new THREE.Vector3(innerX, lowY, activeZ + zOffs[1]!),
          new THREE.Vector3(outerX, lowY, activeZ + zOffs[1]!),
          0.05,
          poleColor,
        );
        for (const lx of [innerX, outerX]) {
          for (const dz of zOffs) {
            pushIronBox(new THREE.Vector3(lx, lowY, activeZ + dz), new THREE.Vector3(0.18, 0.16, 0.18), ironColor);
            pushIronBox(new THREE.Vector3(lx, lowY, activeZ + dz), new THREE.Vector3(0.21, 0.045, 0.21), lashingColor, 0, 0.48);
          }
        }
        const deckCenterX = (innerX + outerX) * 0.5;
        const boardCount = 4;
        const boardW = 0.22;
        const boardGap = 0.04;
        const totalW = boardCount * boardW + (boardCount - 1) * boardGap;
        const startX = deckCenterX - totalW * 0.5 + boardW * 0.5;
        for (let b = 0; b < boardCount; b++) {
          const bx = startX + b * (boardW + boardGap);
          const staggerZ = b % 2 === 0 ? 0.12 : 0.22;
          pushTimberBox(
            new THREE.Vector3(bx, lowY + 0.068, activeZ + staggerZ),
            new THREE.Vector3(boardW, 0.055, 2.62),
            plankTones[plankIdx++ % plankTones.length]!,
          );
        }
      }

      for (let levelY = 2.8; levelY <= scaffoldH - 0.5; levelY += 2.8) {
        pushTimberCyl(
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[0]!),
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!),
          0.052,
          poleColor,
        );
        pushTimberCyl(
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[0]!),
          new THREE.Vector3(outerX, levelY, activeZ + zOffs[0]!),
          0.05,
          poleColor,
        );
        pushTimberCyl(
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!),
          new THREE.Vector3(outerX, levelY, activeZ + zOffs[1]!),
          0.05,
          poleColor,
        );
        pushTimberCyl(
          new THREE.Vector3(innerX, levelY - 2.8, activeZ + zOffs[0]!),
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!),
          0.044,
          poleColor,
        );

        for (const lx of [innerX, outerX]) {
          for (const dz of zOffs) {
            pushIronBox(new THREE.Vector3(lx, levelY, activeZ + dz), new THREE.Vector3(0.18, 0.16, 0.18), ironColor);
            pushIronBox(new THREE.Vector3(lx, levelY, activeZ + dz), new THREE.Vector3(0.21, 0.045, 0.21), lashingColor, 0, 0.48);
          }
        }

        const isHoistWell = side === activeSide && Math.abs(levelY - 5.6) < 0.2;
        if (!isHoistWell) {
          const deckCenterX = (innerX + outerX) * 0.5;
          const boardCount = 4;
          const boardW = 0.22;
          const boardGap = 0.04;
          const totalW = boardCount * boardW + (boardCount - 1) * boardGap;
          const startX = deckCenterX - totalW * 0.5 + boardW * 0.5;
          for (let b = 0; b < boardCount; b++) {
            const bx = startX + b * (boardW + boardGap);
            const staggerZ = b % 2 === 0 ? 0.1 : 0.22;
            pushTimberBox(
              new THREE.Vector3(bx, levelY + 0.068, activeZ + staggerZ),
              new THREE.Vector3(boardW, 0.055, 2.65),
              plankTones[plankIdx++ % plankTones.length]!,
            );
          }
          pushTimberBox(
            new THREE.Vector3(innerX, levelY + 0.125, activeZ),
            new THREE.Vector3(0.045, 0.14, 2.28),
            0x574839,
          );
          pushTimberCyl(
            new THREE.Vector3(innerX, levelY + 0.95, activeZ + zOffs[0]!),
            new THREE.Vector3(innerX, levelY + 0.95, activeZ + zOffs[1]!),
            0.042,
            poleColor,
          );
        }
      }

      pushTimberCyl(
        new THREE.Vector3(innerX, scaffoldH - 0.2, activeZ),
        new THREE.Vector3(side * (CATHEDRAL.NAVE_HALF_WIDTH + 0.6), scaffoldH - 0.2, activeZ),
        0.068,
        poleColor,
      );
    }

    // Centering truss framing transverse arch springline
    const springY = CATHEDRAL.PIER_SPRING_Y;
    const span = CATHEDRAL.NAVE_HALF_WIDTH - 0.65;
    const apex = new THREE.Vector3(0, springY + CATHEDRAL.TRANSVERSE_RISE - 0.55, activeZ);
    pushTimberCyl(new THREE.Vector3(-span, springY, activeZ), new THREE.Vector3(span, springY, activeZ), 0.066, poleColor);
    pushTimberCyl(new THREE.Vector3(0, springY, activeZ), apex, 0.06, poleColor);
    pushTimberCyl(new THREE.Vector3(-span, springY, activeZ), new THREE.Vector3(-span * 0.55, springY + 3.2, activeZ), 0.054, poleColor);
    pushTimberCyl(new THREE.Vector3(span, springY, activeZ), new THREE.Vector3(span * 0.55, springY + 3.2, activeZ), 0.054, poleColor);
    pushTimberCyl(new THREE.Vector3(-span * 0.55, springY + 3.2, activeZ), apex, 0.054, poleColor);
    pushTimberCyl(new THREE.Vector3(span * 0.55, springY + 3.2, activeZ), apex, 0.054, poleColor);

    // Anchored lantern: 0.35m horizontal timber bracket + 0.18m iron drop chain + forged-iron cage frame
    const activeInnerX = activeSide * (CATHEDRAL.NAVE_HALF_WIDTH - 1.35);
    const bracketY = lanternPos.y + 0.3;
    pushTimberCyl(
      new THREE.Vector3(activeInnerX, bracketY, lanternPos.z),
      new THREE.Vector3(lanternPos.x, bracketY, lanternPos.z),
      0.032,
      poleColor,
    );
    pushIronBox(new THREE.Vector3(lanternPos.x, bracketY - 0.09, lanternPos.z), new THREE.Vector3(0.024, 0.18, 0.024), ironColor);
    pushIronBox(new THREE.Vector3(lanternPos.x, lanternPos.y + 0.12, lanternPos.z), new THREE.Vector3(0.18, 0.032, 0.18), ironColor);
    pushIronBox(new THREE.Vector3(lanternPos.x, lanternPos.y - 0.12, lanternPos.z), new THREE.Vector3(0.18, 0.032, 0.18), ironColor);
    for (const [ox, oz] of [[-0.072, -0.072], [0.072, -0.072], [-0.072, 0.072], [0.072, 0.072]] as const) {
      pushIronBox(new THREE.Vector3(lanternPos.x + ox, lanternPos.y, lanternPos.z + oz), new THREE.Vector3(0.02, 0.22, 0.02), ironColor);
    }

    // 3. Integrated North Aisle 2.1m x 1.0m chamfered limestone portal flush on dado wall (-8.64m, Bay 04) (§1.4)
    const portalX = -(CATHEDRAL.BUTTRESS_X - 0.15) + 0.21; // -8.64m flush against North Aisle dado wall
    const portalZ = bayCenterZ(4) - 2.2;
    const portalYaw = Math.PI / 2; // local +Z -> +X facing across the nave
    const portalOrigin = new THREE.Vector3(portalX, 0, portalZ);
    const portalQuat = new THREE.Quaternion().setFromAxisAngle(up, portalYaw);
    const toPortalWorld = (lx: number, ly: number, lz: number) =>
      new THREE.Vector3(lx, ly, lz).applyQuaternion(portalQuat).add(portalOrigin);

    // Threshold sill
    stoneBoxes.push({
      pos: toPortalWorld(0, 0.06, 0.08),
      scale: new THREE.Vector3(1.58, 0.12, 0.42),
      rotY: portalYaw,
      color: 0xa89f8f,
    });
    // Chamfered jambs + lintel + hood moulding
    for (const jSign of [-1, 1] as const) {
      stoneBoxes.push({
        pos: toPortalWorld(jSign * 0.59, 1.15, 0.06),
        scale: new THREE.Vector3(0.18, 2.1, 0.34),
        rotY: portalYaw,
        color: 0xa89f8f,
      });
      stoneBoxes.push({
        pos: toPortalWorld(jSign * 0.53, 1.15, 0.21),
        scale: new THREE.Vector3(0.06, 2.1, 0.06),
        rotY: portalYaw + Math.PI / 4,
        color: 0xb0a798,
      });
    }
    stoneBoxes.push({
      pos: toPortalWorld(0, 2.31, 0.08),
      scale: new THREE.Vector3(1.52, 0.24, 0.38),
      rotY: portalYaw,
      color: 0xa89f8f,
    });
    stoneBoxes.push({
      pos: toPortalWorld(0, 2.47, 0.12),
      scale: new THREE.Vector3(1.72, 0.1, 0.44),
      rotY: portalYaw,
      color: 0x968e7f,
    });

    // Recessed #4A3A2B 4-plank oak door with #1E1813 grooves, strap hinges, & torus ring handle
    pushTimberBox(toPortalWorld(0, 1.15, 0.015), new THREE.Vector3(1.0, 2.1, 0.04), 0x1e1813, 0, portalYaw, 0);
    for (let dp = 0; dp < 4; dp++) {
      const dpx = -0.375 + dp * 0.25;
      pushTimberBox(
        toPortalWorld(dpx, 1.15, 0.045),
        new THREE.Vector3(0.228, 2.08, 0.05),
        dp % 2 === 0 ? 0x4a3a2b : 0x3f3124,
        0,
        portalYaw,
        0,
      );
    }
    for (const hingeY of [0.68, 1.66]) {
      pushIronBox(toPortalWorld(-0.07, hingeY, 0.082), new THREE.Vector3(0.76, 0.06, 0.025), 0x22252c, portalYaw);
    }
    const ringGeo = new THREE.TorusGeometry(0.062, 0.016, 8, 16);
    ringGeo.rotateY(portalYaw);
    const ringPos = toPortalWorld(0.16, 1.08, 0.1);
    ringGeo.translate(ringPos.x, ringPos.y, ringPos.z);
    pushColoredGeo(ironGeos, ringGeo, 0x1a1c22);

    // 4. Grounded 3D Sculpted Mason + Bay 05 Wooden Trestle Stone-Dressing Bench (§1.4)
    const masonX = activeSide * (CATHEDRAL.NAVE_HALF_WIDTH - 2.35);
    const masonZ = activeZ + 0.55;
    const masonPose = computeMasonPose(masonX, masonZ, activeSide, 0);
    this.masonMesh.position.set(...masonPose.position);
    this.masonMesh.rotation.set(0, masonPose.rotationY, 0);
    this.masonMesh.visible = true;

    // 2.0m graduated surveyor's rod steadied by mason
    const { rodX, rodZ } = masonPose;
    pushTimberCyl(new THREE.Vector3(rodX, 0, rodZ), new THREE.Vector3(rodX, 2.0, rodZ), 0.022, 0x1b1e24);
    for (const h of [0.5, 1.0, 1.5, 1.95]) {
      stoneBoxes.push({
        pos: new THREE.Vector3(rodX, h, rodZ),
        scale: new THREE.Vector3(0.06, 0.1, 0.06),
        color: 0xd6cebe,
      });
    }

    // Wooden trestle / stone-dressing bench (1.15m x 0.78m x 0.52m oak trestle #6E553E) beside mason
    const benchX = masonX - activeSide * 0.92; // inward beside mason
    const benchZ = masonZ - 0.35;
    const benchW = 1.15;
    const benchH = 0.78;
    const benchD = 0.52;
    // Tabletop planks
    pushTimberBox(
      new THREE.Vector3(benchX, benchH - 0.03, benchZ),
      new THREE.Vector3(benchW, 0.06, benchD),
      oakColor,
    );
    // Two A-frame trestle leg pairs + stretcher rail
    for (const lxOff of [-0.42, 0.42]) {
      const lx = benchX + lxOff;
      pushTimberCyl(
        new THREE.Vector3(lx, 0, benchZ - 0.24),
        new THREE.Vector3(lx, benchH - 0.05, benchZ - 0.12),
        0.036,
        oakColor,
        6,
      );
      pushTimberCyl(
        new THREE.Vector3(lx, 0, benchZ + 0.24),
        new THREE.Vector3(lx, benchH - 0.05, benchZ + 0.12),
        0.036,
        oakColor,
        6,
      );
      pushTimberCyl(
        new THREE.Vector3(lx, 0.26, benchZ - 0.2),
        new THREE.Vector3(lx, 0.26, benchZ + 0.2),
        0.026,
        poleColor,
        6,
      );
    }
    pushTimberCyl(
      new THREE.Vector3(benchX - 0.42, 0.26, benchZ),
      new THREE.Vector3(benchX + 0.42, 0.26, benchZ),
      0.03,
      poleColor,
      6,
    );
    // Half-dressed limestone block + wooden mallet on trestle top
    stoneBoxes.push({
      pos: new THREE.Vector3(benchX - 0.14, benchH + 0.13, benchZ),
      scale: new THREE.Vector3(0.54, 0.26, 0.3),
      color: 0xb0a798,
    });
    // Small wooden mallet beside block
    pushTimberCyl(
      new THREE.Vector3(benchX + 0.26, benchH + 0.03, benchZ + 0.08),
      new THREE.Vector3(benchX + 0.44, benchH + 0.03, benchZ - 0.04),
      0.018,
      0x7c6852,
      6,
    );
    pushTimberBox(
      new THREE.Vector3(benchX + 0.44, benchH + 0.045, benchZ - 0.04),
      new THREE.Vector3(0.08, 0.09, 0.12),
      oakColor,
      0,
      0.55,
      0,
    );

    // 5. Far-end Choir / West Wall closing Bay 1 (z = -0.8m)
    const endZ = -0.8;
    stoneBoxes.push({ pos: new THREE.Vector3(0, 2.1, endZ), scale: new THREE.Vector3(9.6, 4.2, 0.6), color: 0x9b9384 });
    for (const mx of [-3.2, -1.1, 1.1, 3.2]) {
      stoneBoxes.push({ pos: new THREE.Vector3(mx, 9.4, endZ), scale: new THREE.Vector3(0.55, 11.2, 0.55), color: 0x9b9384 });
    }

    // Static limestone boxes InstancedMesh
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const boxMat = createStaticStoneMaterial(this.isMobile);
    const boxMesh = new THREE.InstancedMesh(boxGeo, boxMat, stoneBoxes.length);
    boxMesh.castShadow = !this.isMobile;
    boxMesh.receiveShadow = !this.isMobile;
    stoneBoxes.forEach((b, i) => {
      this.tmpObj.position.copy(b.pos);
      this.tmpObj.rotation.set(b.rotX ?? 0, b.rotY ?? 0, b.rotZ ?? 0);
      this.tmpObj.scale.copy(b.scale);
      this.tmpObj.updateMatrix();
      boxMesh.setMatrixAt(i, this.tmpObj.matrix);
      boxMesh.setColorAt(i, this.tmpColor.setHex(b.color));
    });
    boxMesh.instanceMatrix.needsUpdate = true;
    if (boxMesh.instanceColor) boxMesh.instanceColor.needsUpdate = true;
    this.staticBoxMesh = boxMesh;
    this.scene.add(boxMesh);

    // Consolidated static timber Mesh (1 DC total, §4.2)
    const mergedTimberGeo = mergeGeometries(timberGeos, false);
    for (const g of timberGeos) g.dispose();
    if (!mergedTimberGeo) {
      throw new Error("Failed to merge static timber geometry");
    }
    const timberMesh = new THREE.Mesh(mergedTimberGeo, createTimberMaterial(0.95));
    timberMesh.castShadow = !this.isMobile;
    timberMesh.receiveShadow = !this.isMobile;
    this.timberStaticMesh = timberMesh;
    this.scene.add(timberMesh);

    // Consolidated forged-iron Mesh (1 DC total)
    const mergedIronGeo = mergeGeometries(ironGeos, false);
    for (const g of ironGeos) g.dispose();
    if (!mergedIronGeo) {
      throw new Error("Failed to merge forged-iron static prop geometry");
    }
    const ironMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.36,
      metalness: 0.58,
    });
    const ironMesh = new THREE.Mesh(mergedIronGeo, ironMat);
    ironMesh.castShadow = !this.isMobile;
    ironMesh.receiveShadow = !this.isMobile;
    this.ironMesh = ironMesh;
    this.scene.add(ironMesh);
  }

  private spawnMortarDust(stone: Stone, nowLocalS: number): void {
    if (this.reducedMotion) return;
    if (this.isMobile) {
      this.seatGuide.mesh.visible = false;
    }
    const [sx, sy, sz] = stone.position;
    const baseY = sy - stone.size[1] * 0.48;
    this.dustMesh.visible = true;

    // 36-mote two-stage mortar squeeze/dust burst (§2.3: 20 bed-joint puff + 16 settling silt)
    const puffCount = 20;
    for (let i = 0; i < puffCount; i++) {
      const p = this.dustParticles[this.dustCursor]!;
      this.dustCursor = (this.dustCursor + 1) % DUST_POOL_SIZE;
      const angle = (i / puffCount) * Math.PI * 2 + (i % 3) * 0.18;
      const speed = 0.72 + ((i * 7) % 5) * 0.06;
      p.active = true;
      p.startLocalS = nowLocalS;
      p.durationS = 2.4;
      p.drag = 2.1;
      p.gravityY = -0.22;
      p.isSilt = false;
      p.origin.set(
        sx + Math.cos(angle) * stone.size[0] * 0.6,
        baseY + 0.04,
        sz + Math.sin(angle) * stone.size[2] * 0.6,
      );
      p.velocity.set(Math.cos(angle) * speed, 0.22, Math.sin(angle) * speed);
      p.scale = 0.96 + (i % 4) * 0.12;
    }

    const siltCount = 16;
    for (let i = 0; i < siltCount; i++) {
      const p = this.dustParticles[this.dustCursor]!;
      this.dustCursor = (this.dustCursor + 1) % DUST_POOL_SIZE;
      const angle = (i / siltCount) * Math.PI * 2 + 0.25;
      const speed = 0.3 + ((i * 3) % 4) * 0.05;
      p.active = true;
      p.startLocalS = nowLocalS;
      p.durationS = 3.0;
      p.drag = 1.2;
      p.gravityY = -0.14;
      p.isSilt = true;
      p.origin.set(
        sx + Math.cos(angle) * stone.size[0] * 0.52,
        baseY + 0.08,
        sz + Math.sin(angle) * stone.size[2] * 0.52,
      );
      p.velocity.set(Math.cos(angle) * speed, 0.16 + (i % 3) * 0.04, Math.sin(angle) * speed);
      p.scale = 0.52 + (i % 3) * 0.08;
    }
  }

  private snapAllArrivals(): void {
    if (!this.activeMesh || !this.activePlacedAtAttr) return;
    for (const a of this.arrivals) {
      this.writeMatrix(this.activeMesh, a.instanceIndex, a.stone, 0);
      this.activePlacedAtAttr.setX(a.instanceIndex, -1000);
    }
    this.arrivals = [];
    this.dustMesh.visible = false;
    this.activeMesh.instanceMatrix.needsUpdate = true;
    this.activePlacedAtAttr.needsUpdate = true;

    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      this.dustParticles[i]!.active = false;
      this.tmpObj.scale.set(0, 0, 0);
      this.tmpObj.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.tmpObj.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    if (this.craneTargetStone) {
      this.updateCraneForBeat(this.craneTargetStone, computeCraneBeat(ARRIVAL_TOTAL_S + 1), this.localElapsedS);
    }
    this.updateIdleSeatGuide();
    this.markShadowDirty();
  }

  private markShadowDirty(): void {
    if (!this.isMobile) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private stepAnimations(dt: number): boolean {
    const nowLocalS = this.localElapsedS;
    const serverNowS = this.getServerNowSeconds();
    this.stoneHandle.setNow(serverNowS);

    // 1. 5-beat crane & stone arrival timeline (§2.3)
    if (this.arrivals.length > 0 && this.activeMesh && this.activePlacedAtAttr) {
      let dirty = false;
      let placedDirty = false;
      let latestArrival: { stone: Stone; beat: CraneBeatState } | null = null;

      for (let i = this.arrivals.length - 1; i >= 0; i--) {
        const a = this.arrivals[i]!;
        const t = nowLocalS - a.startLocalS;
        const beat = computeCraneBeat(t);
        latestArrival = { stone: a.stone, beat };

        if (t >= 0 && !a.hoistAudioTriggered) {
          a.hoistAudioTriggered = true;
          if (!this.proofLocked && !this.reducedMotion && this.scrubTick === null) {
            this.onAudioEventCb?.("hoist");
          }
        }

        if (t >= ARRIVAL_CONTACT_S && !a.dustTriggered) {
          a.dustTriggered = true;
          this.seatGuide.mesh.visible = false;
          this.spawnMortarDust(a.stone, nowLocalS);
          if (!this.reducedMotion) {
            this.microThudElapsed = 0;
          }
          const contactStart = Math.max(a.serverPlacedAtS, serverNowS);
          this.activePlacedAtAttr.setX(a.instanceIndex, contactStart);
          this.lastContactServerS = contactStart;
          placedDirty = true;
          this.markShadowDirty();
          if (!this.proofLocked && this.scrubTick === null) {
            this.onAudioEventCb?.("contact");
          }
        }

        if (!beat.followsBoomTip) {
          this.writeMatrix(this.activeMesh, a.instanceIndex, a.stone, beat.yOffset);
          dirty = true;
        }

        if (t >= ARRIVAL_TOTAL_S) {
          this.arrivals.splice(i, 1);
        }
      }

      if (latestArrival) {
        this.updateCraneForBeat(latestArrival.stone, latestArrival.beat, nowLocalS);
      }

      if (dirty) this.activeMesh.instanceMatrix.needsUpdate = true;
      if (placedDirty) this.activePlacedAtAttr.needsUpdate = true;
    } else if (this.craneTargetStone && this.scrubTick === null) {
      // Ambient crane breeze sway between 10-minute commits (§2.4)
      this.updateCraneForBeat(this.craneTargetStone, computeCraneBeat(ARRIVAL_TOTAL_S + 1), nowLocalS);
    }

    // 2. Two-stage 36-mote mortar dust burst (20 puff + 16 settling silt)
    let dustDirty = false;
    let anyDustActive = false;
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      const p = this.dustParticles[i]!;
      if (!p.active) continue;
      const age = nowLocalS - p.startLocalS;
      if (age >= p.durationS) {
        p.active = false;
        this.tmpObj.scale.set(0, 0, 0);
        this.tmpObj.updateMatrix();
        this.dustMesh.setMatrixAt(i, this.tmpObj.matrix);
        dustDirty = true;
        continue;
      }
      anyDustActive = true;
      const dragDist = (1 - Math.exp(-p.drag * age)) / p.drag;
      const easeIn = Math.min(1, age / 0.05);
      const outNorm = Math.max(0, (age - 0.05) / Math.max(0.1, p.durationS - 0.05));
      const fade = easeIn * Math.pow(1 - outNorm, p.isSilt ? 3 : 1.4);
      this.tmpObj.position.set(
        p.origin.x + p.velocity.x * dragDist,
        Math.max(0.08, p.origin.y + p.velocity.y * dragDist + 0.5 * p.gravityY * age * age),
        p.origin.z + p.velocity.z * dragDist,
      );
      this.tmpObj.quaternion.copy(this.camera.quaternion);
      const s = p.scale * (p.isSilt ? 0.85 + outNorm * 0.45 : 0.75 + outNorm * 1.15) * fade;
      this.tmpObj.scale.set(s, s, s);
      this.tmpObj.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.tmpObj.matrix);
      dustDirty = true;
    }
    this.dustMesh.visible = anyDustActive;
    if (dustDirty) this.dustMesh.instanceMatrix.needsUpdate = true;

    // Mobile draw-call mutual exclusion: never show seatGuideMesh while dustMesh is visible
    if (this.isMobile && this.dustMesh.visible) {
      this.seatGuide.mesh.visible = false;
    } else if (this.arrivals.length === 0 && !this.dustMesh.visible && this.scrubTick === null) {
      this.updateIdleSeatGuide();
    }

    // 3. Critically damped spring camera drift + -0.018m contact micro-thud (§2.3)
    let thudDip = 0;
    if (this.microThudElapsed >= 0 && !this.reducedMotion) {
      this.microThudElapsed += Math.min(dt, 0.05);
      if (this.microThudElapsed < 0.22) {
        thudDip =
          -0.018 *
          Math.exp(-14 * this.microThudElapsed) *
          Math.min(1, this.microThudElapsed / 0.02);
      } else {
        this.microThudElapsed = -1;
      }
    }

    if (
      this.cameraInitialized &&
      !this.reducedMotion &&
      (nowLocalS >= 5.21 || this.cameraOverrideTriggered)
    ) {
      const omega = this.cameraOverrideTriggered ? 1.4 : 0.85;
      const clampedDt = Math.min(dt, 0.05);

      const stepSpring = (
        current: THREE.Vector3,
        velocity: THREE.Vector3,
        target: THREE.Vector3,
      ) => {
        const exp = Math.exp(-omega * clampedDt);
        const diff = current.clone().sub(target);
        const temp = velocity.clone().addScaledVector(diff, omega).multiplyScalar(clampedDt);
        velocity.sub(temp.clone().multiplyScalar(omega)).multiplyScalar(exp);
        current.copy(target).add(diff.add(temp).multiplyScalar(exp));
      };

      stepSpring(this.camPos, this.camVel, this.camTargetPos);
      stepSpring(this.lookAtPos, this.lookAtVel, this.lookAtTarget);
    }

    if (this.cameraInitialized) {
      this.camera.position.set(this.camPos.x, this.camPos.y + thudDip, this.camPos.z);
      this.camera.lookAt(this.lookAtPos.x, this.lookAtPos.y + thudDip * 0.5, this.lookAtPos.z);
    }

    // 4. Desktop sunbeam dust motes drifting lazily between commits (§2.4)
    if (this.sunbeamMotesMesh && this.world && !this.reducedMotion && !this.proofLocked) {
      const activeZ = bayCenterZ(this.world.cursor.bay);
      this.updateSunbeamMotes(activeZ, nowLocalS);
    }

    // 5. Lantern ±6% warmth & seat-guide 3.6s pulse (static under reducedMotion / proofLocked)
    this.updateLanternWarmth(nowLocalS);
    const guideGlow =
      this.reducedMotion || this.proofLocked
        ? 0.22
        : 0.23 + 0.05 * Math.sin(nowLocalS * ((Math.PI * 2) / 3.6));
    this.seatGuide.setGlow(guideGlow);

    return shouldContinueAnimationLoop({
      reducedMotion: this.reducedMotion,
      proofLocked: this.proofLocked,
      isHidden: this.isHidden,
      scrubTick: this.scrubTick,
      cameraSettled: this.isCameraSettled(),
    });
  }

  private isCameraSettled(): boolean {
    return (
      !this.cameraInitialized ||
      (this.camPos.distanceTo(this.camTargetPos) <= 0.005 &&
        this.lookAtPos.distanceTo(this.lookAtTarget) <= 0.005)
    );
  }

  private updateLanternWarmth(elapsedS: number): void {
    const factor = computeLanternFlicker(elapsedS, this.reducedMotion, this.proofLocked);
    this.lanternLight.intensity = LANTERN_BASE_INTENSITY * factor;
    this.lanternCoreMat.color.copy(this.lanternBaseColor).multiplyScalar(factor);
  }

  private renderOnce(): void {
    if (this.isHidden) return;
    this.stoneHandle.setNow(this.getServerNowSeconds());
    this.renderer.render(this.scene, this.camera);
    document.documentElement.dataset.renderStats = JSON.stringify(this.getRenderStats());
  }

  private ensureLoopRunning(): void {
    if (this.proofLocked || this.isHidden || this.reducedMotion || this.rafId !== null) return;
    this.lastFrameMs = performance.now();

    const tick = (nowMs: number) => {
      if (this.proofLocked || this.isHidden || this.reducedMotion) {
        this.rafId = null;
        return;
      }

      // 24 fps ambient frame-gating when idle (§2.4): check BEFORE updating lastFrameMs
      const cameraSettled = this.isCameraSettled();
      const cool = Math.exp(-Math.max(0, this.getServerNowSeconds() - this.lastContactServerS) / 3.2);
      const isAmbientOnly =
        this.arrivals.length === 0 &&
        !this.dustMesh.visible &&
        this.microThudElapsed < 0 &&
        cameraSettled &&
        cool < 0.01 &&
        this.scrubTick === null;

      if (isAmbientOnly && nowMs - this.lastFrameMs < 41.6) {
        this.rafId = window.requestAnimationFrame(tick);
        return;
      }

      const dt = (nowMs - this.lastFrameMs) / 1000;
      this.lastFrameMs = nowMs;
      this.localElapsedS = (nowMs - this.startPerfMs) / 1000;

      const keepRunning = this.stepAnimations(dt);
      this.renderOnce();

      if (keepRunning) {
        this.rafId = window.requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public resize(): void {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    const aspect = w / h;
    this.camera.fov = this.computeVerticalFov(aspect);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.renderOnce();
  }

  public getRenderStats(): { drawCalls: number; triangles: number } {
    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }

  public dispose(): void {
    this.stopLoop();
    this.craneAssembly.dispose();
    this.seatGuide.dispose();
    window.removeEventListener("resize", this.handleResize);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    this.motionQuery.removeEventListener("change", this.handleMotionChange);
    this.renderer.domElement.removeEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.handleContextRestored);
    this.renderer.dispose();
  }
}
