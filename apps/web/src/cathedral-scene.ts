import {
  bayCenterZ,
  CATHEDRAL,
  getCameraPreset,
  getConstructionSite,
  materializeVisibleStones,
  type Stone,
  type WorldState,
} from "@cantenary/engine";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createArticulatedMasonGeometry } from "./mason-geometry.js";
import {
  createMasonSilhouetteMaterial,
  createProceduralStoneMaterial,
  createSkyDome,
  createStaticStoneMaterial,
  createTimberMaterial,
  type StoneMaterialHandle,
} from "./stone-material.js";

interface ArrivalAnimation {
  chunkIndex: number; // -1 means active buffer
  instanceIndex: number;
  stone: Stone;
  startLocalS: number;
  serverPlacedAtS: number;
  dustTriggered: boolean;
}

interface DustParticle {
  active: boolean;
  startLocalS: number;
  origin: THREE.Vector3;
  velocity: THREE.Vector3;
  scale: number;
}

// Motion timeline (§2 & §6):
// Lower +1.80m -> +0.05m over 3.00s ease-in-out
// Pause 0.12s at +0.05m
// Drop 0.04m under gravity over 0.09s to contact (t = 3.21s) -> dust + cooling
// Critically damped seat with terminal rest clamp at +0.25s (t = 3.46s)
const ARRIVAL_DROP_M = 1.8;
const ARRIVAL_HOVER_Y = 0.05;
const ARRIVAL_LOWER_S = 3.0;
const ARRIVAL_PAUSE_S = 0.12;
const ARRIVAL_GRAVITY_S = 0.09;
const ARRIVAL_CONTACT_S = ARRIVAL_LOWER_S + ARRIVAL_PAUSE_S + ARRIVAL_GRAVITY_S; // 3.21s
const ARRIVAL_SEAT_S = 0.25;
const ARRIVAL_TOTAL_S = ARRIVAL_CONTACT_S + ARRIVAL_SEAT_S; // 3.46s
const DUST_DURATION_S = 2.5;
const DUST_POOL_SIZE = 72;
const BAYS_PER_CHUNK = 8;

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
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

export interface CathedralSceneOptions {
  container: HTMLElement;
  getServerNowSeconds: () => number;
  onContextLost: () => void;
  onContextRestored: () => void;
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

  private readonly isMobile: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly stoneHandle: StoneMaterialHandle;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly lanternLight: THREE.PointLight;
  private readonly figureFillLight: THREE.PointLight;
  private readonly lanternCore: THREE.Mesh;
  private readonly floorMesh: THREE.Mesh;
  private readonly hoistRope: THREE.Mesh;
  private readonly masonMesh: THREE.Mesh;

  // 8-bay completed InstancedMesh chunks + 1 active construction buffer (§3.2)
  private completedChunks: THREE.InstancedMesh[] = [];
  private activeMesh: THREE.InstancedMesh | null = null;
  private activeCapacity = 0;
  private activeCount = 0;
  private activeJitterAttr: THREE.InstancedBufferAttribute | null = null;
  private activePlacedAtAttr: THREE.InstancedBufferAttribute | null = null;
  private activeCourseYAttr: THREE.InstancedBufferAttribute | null = null;

  // Merged static instanced props keeping total visible draw calls <= 11 (budget <=12 mobile, <=25 desktop)
  private staticBoxMesh: THREE.InstancedMesh | null = null;
  private timberBoxMesh: THREE.InstancedMesh | null = null;
  private timberCylMesh: THREE.InstancedMesh | null = null;
  private ironMesh: THREE.Mesh | null = null;

  private dustMesh: THREE.InstancedMesh;
  private dustParticles: DustParticle[] = [];
  private dustCursor = 0;

  private world: WorldState | null = null;
  private visibleStones: Stone[] = [];
  private arrivals: ArrivalAnimation[] = [];
  private reducedMotion: boolean;
  private lastContactServerS = -1000;

  // Render-on-demand / visibility state (§3.3)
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
  private lookAtPos = new THREE.Vector3(-1.2, 4.4, 22.3);
  private lookAtVel = new THREE.Vector3();
  private lookAtTarget = new THREE.Vector3(-1.2, 4.4, 22.3);
  private cameraInitialized = false;
  private lastActiveBay = -1;
  private lastActiveSide: -1 | 1 = -1;
  private lastPropsKey = "";

  private readonly tmpObj = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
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

    this.isMobile = window.innerWidth < 768;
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
    // One cached 2048 directional shadow map, redrawn ONLY on commit; disabled on mobile (§3.1)
    this.renderer.shadowMap.enabled = !this.isMobile;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0e14);
    this.scene.fog = new THREE.FogExp2(0x141820, 0.022);
    this.scene.add(createSkyDome());

    const aspect = Math.max(this.container.clientWidth, 1) / Math.max(this.container.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(this.computeVerticalFov(aspect), aspect, 0.15, 180);

    // Exact spec lighting pins (§3.1) — no extra AmbientLight
    const hemi = new THREE.HemisphereLight(0x4a5b78, 0x2a2722, 0.85);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xe8c48e, 3.2);
    this.sunLight.castShadow = !this.isMobile;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 95;
    const shadowBound = 28;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Warm rim catching the 1.75m figure and #8A6A4F timber edges (§3.1)
    this.rimLight = new THREE.DirectionalLight(0xe8c48e, 1.15);
    this.rimLight.castShadow = false;
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    // Mason's lantern: 28 candela, decay 2, distance 14m, castShadow = false (§3.1)
    this.lanternLight = new THREE.PointLight(0xe89b48, 28.0, 14, 2);
    this.lanternLight.castShadow = false;
    this.scene.add(this.lanternLight);

    // Marin's allowed low-range grazing warm fill (#E8C48E, intensity 0.9, distance 4.5m)
    // raking the recessed oak door planks/iron hinges and grazing the 1.75m mason's rim
    this.figureFillLight = new THREE.PointLight(0xe8c48e, 0.9, 4.5, 0);
    this.figureFillLight.castShadow = false;
    this.scene.add(this.figureFillLight);

    // Emissive #E89B48 lantern core seated inside the iron cage on the scaffold bracket
    this.lanternCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.062, 0.19, 8),
      new THREE.MeshBasicMaterial({ color: 0xe89b48 }),
    );
    this.lanternCore.visible = false;
    this.scene.add(this.lanternCore);

    // Visible taut hoist rope above active stone (§2 & §6)
    this.hoistRope = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 1, 6),
      new THREE.MeshStandardMaterial({
        color: 0xede8de,
        emissive: 0x4a4236,
        roughness: 0.75,
      }),
    );
    this.hoistRope.visible = false;
    this.scene.add(this.hoistRope);

    // Dressed stone flagstone nave floor (warm limestone-slate bounce)
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x4e4941,
      roughness: 0.9,
      metalness: 0.02,
    });
    this.floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(160, 260), floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.receiveShadow = !this.isMobile;
    this.scene.add(this.floorMesh);

    // Articulated 1.75m human mason silhouette (1 merged draw call + warm #E8C48E Fresnel rim)
    this.masonMesh = new THREE.Mesh(
      createArticulatedMasonGeometry(),
      createMasonSilhouetteMaterial(),
    );
    this.masonMesh.castShadow = !this.isMobile;
    this.masonMesh.visible = false;
    this.scene.add(this.masonMesh);

    this.stoneHandle = createProceduralStoneMaterial(this.isMobile);

    // Mortar dust instanced billboard pool (hidden when inactive so 0 idle draw calls)
    const dustGeo = new THREE.PlaneGeometry(0.42, 0.42);
    const dustMat = new THREE.MeshBasicMaterial({
      map: createSoftDustTexture(),
      color: 0xd6cebe,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, DUST_POOL_SIZE);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.visible = false;
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      this.dustParticles.push({
        active: false,
        startLocalS: -100,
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

    this.handleMotionChange = (e: MediaQueryListEvent) => {
      this.reducedMotion = e.matches;
      if (this.reducedMotion) {
        this.snapAllArrivals();
        this.renderOnce();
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
      // Sync time base on first world load so a slow initial fetch (>2s) still holds
      // the latest stone at +1.80m for a full 2.0s before hoist descent begins.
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
   * exact Milestone 0 frames (t=0s hoist hold, t=4s mid-descent) without wall-clock drift.
   */
  public seekProofTime(targetSeconds: number): void {
    this.proofLocked = true;
    this.stopLoop();
    for (const a of this.arrivals) {
      a.startLocalS = 2.0;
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

  public appendLiveStone(stone: Stone, updatedWorld: WorldState): void {
    this.world = updatedWorld;
    this.visibleStones.push(stone);

    const activeBay = updatedWorld.cursor.bay;
    if (stone.bay !== this.lastActiveBay) {
      this.rebuildAllGeometry(updatedWorld, false);
    } else if (this.activeMesh && this.activeCount < this.activeCapacity) {
      const idx = this.activeCount;
      this.activeCount += 1;
      this.activeMesh.count = this.activeCount;
      this.activeJitterAttr!.setX(idx, stone.material.variant);
      this.activeCourseYAttr!.setX(idx, stone.material.courseY);
      this.activeJitterAttr!.needsUpdate = true;
      this.activeCourseYAttr!.needsUpdate = true;

      if (this.reducedMotion) {
        this.writeMatrix(this.activeMesh, idx, stone, 0);
        this.activePlacedAtAttr!.setX(idx, -1000);
        this.activePlacedAtAttr!.needsUpdate = true;
        this.activeMesh.instanceMatrix.needsUpdate = true;
      } else {
        this.queueArrival(idx, stone, this.localElapsedS);
      }
      this.updateSiteProps(updatedWorld, false);
    } else {
      this.rebuildAllGeometry(updatedWorld, false);
    }

    if (activeBay !== this.lastActiveBay) {
      this.lastActiveBay = activeBay;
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
    this.arrivals = [];

    const activeBay = world.cursor.bay;
    const chunkMap = new Map<number, Stone[]>();
    const activeBayStones: Stone[] = [];

    for (const s of this.visibleStones) {
      if (s.bay < activeBay) {
        const chunkIdx = Math.floor((s.bay - 1) / BAYS_PER_CHUNK);
        const list = chunkMap.get(chunkIdx);
        if (list) list.push(s);
        else chunkMap.set(chunkIdx, [s]);
      } else {
        activeBayStones.push(s);
      }
    }

    // Build 8-bay completed chunks
    for (const stones of chunkMap.values()) {
      const geo = new THREE.BoxGeometry(1, 1, 1);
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

      for (let i = 0; i < stones.length; i++) {
        const s = stones[i]!;
        jitter[i] = s.material.variant;
        course[i] = s.material.courseY;
        this.writeMatrix(mesh, i, s, 0);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.scene.add(mesh);
      this.completedChunks.push(mesh);
    }

    // Build active construction buffer
    const capacity = Math.max(1024, activeBayStones.length + 256);
    if (this.activeMesh) {
      this.scene.remove(this.activeMesh);
      this.activeMesh.geometry.dispose();
    }
    const activeGeo = new THREE.BoxGeometry(1, 1, 1);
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

    for (let i = 0; i < activeBayStones.length; i++) {
      const s = activeBayStones[i]!;
      this.activeJitterAttr.setX(i, s.material.variant);
      this.activeCourseYAttr.setX(i, s.material.courseY);
      const isNewest = i === activeBayStones.length - 1;

      if (isInitialLoad && isNewest && !this.reducedMotion) {
        // Guaranteed first placement (§2): hold +1.80m for 2.0s after world load, then lower
        this.queueArrival(i, s, 2.0);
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
  }

  private queueArrival(instanceIndex: number, stone: Stone, startLocalS: number): void {
    if (!this.activeMesh || !this.activePlacedAtAttr) return;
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
      dustTriggered: false,
    });
    this.updateHoistRope(stone, ARRIVAL_DROP_M);
  }

  private updateHoistRope(stone: Stone, yOffset: number): void {
    const beamY = CATHEDRAL.PIER_SPRING_Y + 2.6;
    const stoneTopY = stone.position[1] + yOffset + stone.size[1] * 0.5;
    const ropeLen = Math.max(0.2, beamY - stoneTopY);
    this.hoistRope.position.set(stone.position[0], stoneTopY + ropeLen * 0.5, stone.position[2]);
    this.hoistRope.scale.set(1, ropeLen, 1);
    this.hoistRope.visible = true;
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
    const activeSide = newest.position[0] < 0 ? -1 : 1;

    // True 18° elevation vector from target to sun (§3.1)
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

    // Warm rim light catching the 1.75m figure & timber scaffolding edges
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

    const propsKey = computeSitePropsKey(site.activeBay, activeSide, lanternPos);
    if (propsKey !== this.lastPropsKey || isInitialLoad) {
      this.rebuildMergedStaticProps(activeZ, Math.max(1, site.activeBay - 1), activeSide, lanternPos);
      this.lastPropsKey = propsKey;
    }

    // Height-driven camera preset (§2)
    const preset = getCameraPreset(newest.position[1], this.isMobile);
    const camZ = activeZ + preset.standoff;
    const focusX = newest.position[0] * (this.isMobile ? 0.42 : 0.28);
    // Keep desktop floor-band pitch gentle enough that the Bay 04 doorway & mason stay above the 240px bottom scrim
    const targetLookY =
      !this.isMobile && preset.band === "floor" ? 3.55 : Math.max(4.4, preset.targetY + 0.4);
    const initLookY =
      !this.isMobile && preset.band === "floor" ? 3.45 : Math.max(4.1, preset.targetY + 0.1);

    this.camTargetPos.set(-activeSide * (this.isMobile ? 0.35 : 0.65), preset.eyeY, camZ);
    this.lookAtTarget.set(focusX, targetLookY, activeZ - 6.5);

    if (!this.cameraInitialized) {
      this.cameraInitialized = true;
      if (this.reducedMotion) {
        this.camPos.copy(this.camTargetPos);
        this.lookAtPos.copy(this.lookAtTarget);
      } else {
        this.camPos.set(-activeSide * 0.95, preset.eyeY, camZ + 2.4);
        this.lookAtPos.set(focusX * 0.75, initLookY, activeZ - 5.5);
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

    this.lastActiveBay = site.activeBay;
    this.lastActiveSide = activeSide;
  }

  /**
   * Merges static architectural boxes (mortar cores, camera-facing 2.1m x 1.0m doorway wall,
   * choir end wall/mullions, rod ticks), rough brown timber plank strips, and rough brown
   * timber poles/lashings/rod/lantern into 3 InstancedMeshes so total visible draw calls stay
   * at 10 (well within <=12 mobile and <=25 desktop budgets).
   */
  private rebuildMergedStaticProps(
    activeZ: number,
    completedBay: number,
    activeSide: number,
    lanternPos: THREE.Vector3,
  ): void {
    for (const old of [this.staticBoxMesh, this.timberBoxMesh, this.timberCylMesh, this.ironMesh]) {
      if (old) {
        this.scene.remove(old);
        old.geometry.dispose();
        (old.material as THREE.Material).dispose();
      }
    }
    this.staticBoxMesh = null;
    this.timberBoxMesh = null;
    this.timberCylMesh = null;
    this.ironMesh = null;

    const stoneBoxes: Array<{
      pos: THREE.Vector3;
      scale: THREE.Vector3;
      rotX?: number;
      rotY?: number;
      rotZ?: number;
      color: number;
    }> = [];
    const timberPlanks: Array<{ pos: THREE.Vector3; scale: THREE.Vector3; color: number }> = [];
    const timberCyls: Array<{ p1: THREE.Vector3; p2: THREE.Vector3; r: number; color: number }> = [];
    const ironGeos: THREE.BufferGeometry[] = [];
    const pushIronGeo = (rawGeo: THREE.BufferGeometry, colorHex: number) => {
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
      ironGeos.push(geo);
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
      pushIronGeo(g, colorHex);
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
        timberCyls.push({ p1: new THREE.Vector3(innerX, 0, activeZ + dz), p2: new THREE.Vector3(innerX, scaffoldH, activeZ + dz), r: 0.06, color: poleColor });
        timberCyls.push({ p1: new THREE.Vector3(outerX, 0, activeZ + dz), p2: new THREE.Vector3(outerX, scaffoldH, activeZ + dz), r: 0.06, color: poleColor });
      }

      // Low foreground mason's work deck at y=1.35m on active side so the camera looks down
      // onto the 4 spaced oak planks, board gaps, wood grain, and iron couplers
      if (side === activeSide) {
        const lowY = 1.35;
        timberCyls.push({ p1: new THREE.Vector3(innerX, lowY, activeZ + zOffs[0]!), p2: new THREE.Vector3(innerX, lowY, activeZ + zOffs[1]!), r: 0.052, color: poleColor });
        timberCyls.push({ p1: new THREE.Vector3(innerX, lowY, activeZ + zOffs[0]!), p2: new THREE.Vector3(outerX, lowY, activeZ + zOffs[0]!), r: 0.05, color: poleColor });
        timberCyls.push({ p1: new THREE.Vector3(innerX, lowY, activeZ + zOffs[1]!), p2: new THREE.Vector3(outerX, lowY, activeZ + zOffs[1]!), r: 0.05, color: poleColor });
        for (const lx of [innerX, outerX]) {
          for (const dz of zOffs) {
            pushIronBox(
              new THREE.Vector3(lx, lowY, activeZ + dz),
              new THREE.Vector3(0.18, 0.16, 0.18),
              ironColor,
            );
            pushIronBox(
              new THREE.Vector3(lx, lowY, activeZ + dz),
              new THREE.Vector3(0.21, 0.045, 0.21),
              lashingColor,
              0,
              0.48,
            );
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
          timberPlanks.push({
            pos: new THREE.Vector3(bx, lowY + 0.068, activeZ + staggerZ),
            scale: new THREE.Vector3(boardW, 0.055, 2.62),
            color: plankTones[plankIdx++ % plankTones.length]!,
          });
        }
      }

      for (let levelY = 2.8; levelY <= scaffoldH - 0.5; levelY += 2.8) {
        timberCyls.push({ p1: new THREE.Vector3(innerX, levelY, activeZ + zOffs[0]!), p2: new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!), r: 0.052, color: poleColor });
        timberCyls.push({ p1: new THREE.Vector3(innerX, levelY, activeZ + zOffs[0]!), p2: new THREE.Vector3(outerX, levelY, activeZ + zOffs[0]!), r: 0.05, color: poleColor });
        timberCyls.push({ p1: new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!), p2: new THREE.Vector3(outerX, levelY, activeZ + zOffs[1]!), r: 0.05, color: poleColor });
        timberCyls.push({ p1: new THREE.Vector3(innerX, levelY - 2.8, activeZ + zOffs[0]!), p2: new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!), r: 0.044, color: poleColor });

        // Forged-iron couplers + crossed hemp lashings at every ledger-to-pole intersection
        for (const lx of [innerX, outerX]) {
          for (const dz of zOffs) {
            pushIronBox(
              new THREE.Vector3(lx, levelY, activeZ + dz),
              new THREE.Vector3(0.18, 0.16, 0.18),
              ironColor,
            );
            pushIronBox(
              new THREE.Vector3(lx, levelY, activeZ + dz),
              new THREE.Vector3(0.21, 0.045, 0.21),
              lashingColor,
              0,
              0.48,
            );
          }
        }

        // 4 spaced catwalk planks (0.22m wide, 0.04m gap, 0.055m high) + 0.14m toe-board + +0.95m guardrail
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
            timberPlanks.push({
              pos: new THREE.Vector3(bx, levelY + 0.068, activeZ + staggerZ),
              scale: new THREE.Vector3(boardW, 0.055, 2.65),
              color: plankTones[plankIdx++ % plankTones.length]!,
            });
          }
          // 0.14m timber toe-board along inner edge
          timberPlanks.push({
            pos: new THREE.Vector3(innerX, levelY + 0.125, activeZ),
            scale: new THREE.Vector3(0.045, 0.14, 2.28),
            color: 0x574839,
          });
          // Horizontal guardrail pole at levelY + 0.95m along inner edge
          timberCyls.push({
            p1: new THREE.Vector3(innerX, levelY + 0.95, activeZ + zOffs[0]!),
            p2: new THREE.Vector3(innerX, levelY + 0.95, activeZ + zOffs[1]!),
            r: 0.042,
            color: poleColor,
          });
        }
      }

      timberCyls.push({
        p1: new THREE.Vector3(innerX, scaffoldH - 0.2, activeZ),
        p2: new THREE.Vector3(side * (CATHEDRAL.NAVE_HALF_WIDTH + 0.6), scaffoldH - 0.2, activeZ),
        r: 0.068,
        color: poleColor,
      });
    }

    // Centering truss framing transverse arch springline
    const springY = CATHEDRAL.PIER_SPRING_Y;
    const span = CATHEDRAL.NAVE_HALF_WIDTH - 0.65;
    const apex = new THREE.Vector3(0, springY + CATHEDRAL.TRANSVERSE_RISE - 0.55, activeZ);
    timberCyls.push({ p1: new THREE.Vector3(-span, springY, activeZ), p2: new THREE.Vector3(span, springY, activeZ), r: 0.066, color: poleColor });
    timberCyls.push({ p1: new THREE.Vector3(0, springY, activeZ), p2: apex, r: 0.06, color: poleColor });
    timberCyls.push({ p1: new THREE.Vector3(-span, springY, activeZ), p2: new THREE.Vector3(-span * 0.55, springY + 3.2, activeZ), r: 0.054, color: poleColor });
    timberCyls.push({ p1: new THREE.Vector3(span, springY, activeZ), p2: new THREE.Vector3(span * 0.55, springY + 3.2, activeZ), r: 0.054, color: poleColor });
    timberCyls.push({ p1: new THREE.Vector3(-span * 0.55, springY + 3.2, activeZ), p2: apex, r: 0.054, color: poleColor });
    timberCyls.push({ p1: new THREE.Vector3(span * 0.55, springY + 3.2, activeZ), p2: apex, r: 0.054, color: poleColor });

    // Anchored lantern: 0.35m horizontal timber bracket + 0.18m iron drop chain + forged-iron cage frame
    const activeInnerX = activeSide * (CATHEDRAL.NAVE_HALF_WIDTH - 1.35);
    const bracketY = lanternPos.y + 0.3;
    timberCyls.push({
      p1: new THREE.Vector3(activeInnerX, bracketY, lanternPos.z),
      p2: new THREE.Vector3(lanternPos.x, bracketY, lanternPos.z),
      r: 0.032,
      color: poleColor,
    });
    // Iron drop chain (0.18m)
    pushIronBox(
      new THREE.Vector3(lanternPos.x, bracketY - 0.09, lanternPos.z),
      new THREE.Vector3(0.024, 0.18, 0.024),
      ironColor,
    );
    // Dark forged-iron cage top & bottom caps + 4 corner bars surrounding the emissive #E89B48 core
    pushIronBox(
      new THREE.Vector3(lanternPos.x, lanternPos.y + 0.12, lanternPos.z),
      new THREE.Vector3(0.18, 0.032, 0.18),
      ironColor,
    );
    pushIronBox(
      new THREE.Vector3(lanternPos.x, lanternPos.y - 0.12, lanternPos.z),
      new THREE.Vector3(0.18, 0.032, 0.18),
      ironColor,
    );
    for (const [ox, oz] of [[-0.072, -0.072], [0.072, -0.072], [-0.072, 0.072], [0.072, 0.072]] as const) {
      pushIronBox(
        new THREE.Vector3(lanternPos.x + ox, lanternPos.y, lanternPos.z + oz),
        new THREE.Vector3(0.02, 0.22, 0.02),
        ironColor,
      );
    }

    // 3. Camera-facing 2.1m x 1.0m doorway + sunlit #B8B0A0 ashlar pier backdrop at Bay 04
    // Elevated on a 3-step dressed stone aisle dais (baseY = 0.66m) so the doorway & mason
    // stand cleanly above the 240px bottom HUD gradient scrim on desktop (1280x800).
    const wallZ = bayCenterZ(completedBay) + 0.6;
    const wallSide = activeSide; // -1 (North pier side)
    const inward = -wallSide;    // +1 (toward nave center)
    const pierEdgeX = wallSide * (CATHEDRAL.NAVE_HALF_WIDTH - 0.55); // -4.25
    const doorCenterX = pierEdgeX + inward * 0.8;  // -3.45
    const wallRightX = doorCenterX + inward * 2.08; // -1.37
    const baseY = 0.66;
    const doorMidY = baseY + 1.17;

    // 3-step stone aisle terrace/dais under doorway & mason landing
    const terraceLeft = Math.min(doorCenterX - inward * 1.0, wallRightX);
    const terraceRight = Math.max(doorCenterX - inward * 1.0, wallRightX);
    const terraceW = terraceRight - terraceLeft;
    const terraceCenterX = (terraceLeft + terraceRight) * 0.5;
    for (let st = 0; st < 3; st++) {
      stoneBoxes.push({
        pos: new THREE.Vector3(terraceCenterX, st * 0.22 + 0.11, wallZ + 0.18),
        scale: new THREE.Vector3(terraceW, 0.22, 0.94),
        color: st === 2 ? 0xd6cebe : 0xc2baaa,
      });
    }
    // Two broad stone entrance steps leading up to the doorway & mason landing
    stoneBoxes.push({
      pos: new THREE.Vector3(terraceCenterX, 0.11, wallZ + 0.72),
      scale: new THREE.Vector3(terraceW - 0.12, 0.22, 0.34),
      color: 0xc8c0b0,
    });
    stoneBoxes.push({
      pos: new THREE.Vector3(terraceCenterX, 0.33, wallZ + 0.6),
      scale: new THREE.Vector3(terraceW - 0.24, 0.22, 0.24),
      color: 0xd0c8b8,
    });

    // Stepped & chamfered stone threshold sill (baseY .. baseY + 0.12m) with projecting nosing
    stoneBoxes.push({
      pos: new THREE.Vector3(doorCenterX, baseY + 0.06, wallZ + 0.08),
      scale: new THREE.Vector3(1.74, 0.12, 0.6),
      color: 0xd6cebe,
    });
    stoneBoxes.push({
      pos: new THREE.Vector3(doorCenterX, baseY + 0.105, wallZ + 0.11),
      scale: new THREE.Vector3(1.82, 0.055, 0.66),
      color: 0xede8de,
    });

    // 3-order stepped & chamfered limestone jambs (clear 1.11m width x 2.10m height -> ~0.476 ratio)
    for (const jSign of [-1, 1] as const) {
      // Inner recessed doorstop reveal
      stoneBoxes.push({
        pos: new THREE.Vector3(doorCenterX + jSign * 0.6, doorMidY, wallZ - 0.02),
        scale: new THREE.Vector3(0.09, 2.1, 0.3),
        color: 0xbdb5a5,
      });
      // Middle carved order shaft + 45-degree chamfered arris + carved base plinth & capital
      stoneBoxes.push({
        pos: new THREE.Vector3(doorCenterX + jSign * 0.69, doorMidY - 0.01, wallZ + 0.02),
        scale: new THREE.Vector3(0.11, 1.76, 0.4),
        color: 0xc8c0b0,
      });
      stoneBoxes.push({
        pos: new THREE.Vector3(doorCenterX + jSign * 0.635, doorMidY - 0.01, wallZ + 0.215),
        scale: new THREE.Vector3(0.065, 1.76, 0.065),
        rotY: Math.PI / 4,
        color: 0xd6cebe,
      });
      stoneBoxes.push({
        pos: new THREE.Vector3(doorCenterX + jSign * 0.69, baseY + 0.21, wallZ + 0.03),
        scale: new THREE.Vector3(0.15, 0.18, 0.44),
        color: 0xd6cebe,
      });
      stoneBoxes.push({
        pos: new THREE.Vector3(doorCenterX + jSign * 0.69, baseY + 2.14, wallZ + 0.04),
        scale: new THREE.Vector3(0.17, 0.16, 0.46),
        color: 0xd6cebe,
      });
      // Outer jamb pier
      stoneBoxes.push({
        pos: new THREE.Vector3(doorCenterX + jSign * 0.79, doorMidY, wallZ + 0.03),
        scale: new THREE.Vector3(0.16, 2.1, 0.48),
        color: 0xc2baaa,
      });
    }

    // Carved lintel: recessed soffit architrave + dressed lintel + projecting keystone + chamfered dripstone cornice + corbels
    stoneBoxes.push({
      pos: new THREE.Vector3(doorCenterX, baseY + 2.275, wallZ - 0.01),
      scale: new THREE.Vector3(1.44, 0.11, 0.36),
      color: 0xb8b0a0,
    });
    stoneBoxes.push({
      pos: new THREE.Vector3(doorCenterX, baseY + 2.41, wallZ + 0.03),
      scale: new THREE.Vector3(1.76, 0.25, 0.48),
      color: 0xc8c0b0,
    });
    stoneBoxes.push({
      pos: new THREE.Vector3(doorCenterX, baseY + 2.42, wallZ + 0.055),
      scale: new THREE.Vector3(0.24, 0.31, 0.54),
      color: 0xd6cebe,
    });
    stoneBoxes.push({
      pos: new THREE.Vector3(doorCenterX, baseY + 2.58, wallZ + 0.075),
      scale: new THREE.Vector3(2.02, 0.11, 0.58),
      color: 0x9e9687,
    });
    stoneBoxes.push({
      pos: new THREE.Vector3(doorCenterX, baseY + 2.63, wallZ + 0.33),
      scale: new THREE.Vector3(1.98, 0.08, 0.08),
      rotX: Math.PI / 4,
      color: 0xb5ad9d,
    });
    for (const cSign of [-1, 1] as const) {
      stoneBoxes.push({
        pos: new THREE.Vector3(doorCenterX + cSign * 0.94, baseY + 2.48, wallZ + 0.065),
        scale: new THREE.Vector3(0.13, 0.18, 0.56),
        color: 0x999182,
      });
    }

    // Recessed (-0.18m from jamb front face) 4-plank weathered oak door (#5E4A37 / #4E3C2C) with #1E1813 grooves
    timberPlanks.push({
      pos: new THREE.Vector3(doorCenterX, doorMidY, wallZ + 0.015),
      scale: new THREE.Vector3(1.11, 2.1, 0.04),
      color: 0x1e1813,
    });
    const doorPlankCount = 4;
    const doorGroove = 0.022;
    const doorPlankW = (1.11 - doorGroove * (doorPlankCount + 1)) / doorPlankCount;
    const doorPlankTones = [0x5e4a37, 0x4e3c2c, 0x584432, 0x4b392a];
    for (let dp = 0; dp < doorPlankCount; dp++) {
      const dpx = doorCenterX - 0.555 + doorGroove + doorPlankW * 0.5 + dp * (doorPlankW + doorGroove);
      timberPlanks.push({
        pos: new THREE.Vector3(dpx, doorMidY, wallZ + 0.045),
        scale: new THREE.Vector3(doorPlankW, 2.08, 0.055),
        color: doorPlankTones[dp % doorPlankTones.length]!,
      });
    }

    // 2 dark forged-iron arrow-ended strap hinges + dark forged-iron torus ring handle on escutcheon plate
    for (const hingeOffset of [0.68, 1.66]) {
      const hingeY = baseY + hingeOffset;
      pushIronBox(
        new THREE.Vector3(doorCenterX - 0.07, hingeY, wallZ + 0.088),
        new THREE.Vector3(0.84, 0.065, 0.028),
        0x22252c,
      );
      pushIronBox(
        new THREE.Vector3(doorCenterX + 0.35, hingeY, wallZ + 0.09),
        new THREE.Vector3(0.08, 0.11, 0.03),
        0x262931,
        0,
        Math.PI / 4,
      );
    }
    // Dark forged-iron escutcheon plate + forged staple boss + true TorusGeometry ring handle
    const handleX = doorCenterX + 0.15;
    const handleY = baseY + 1.08;
    pushIronBox(
      new THREE.Vector3(handleX, handleY, wallZ + 0.084),
      new THREE.Vector3(0.078, 0.21, 0.018),
      0x1c1e24,
    );
    const stapleGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.036, 8);
    stapleGeo.rotateX(Math.PI / 2);
    stapleGeo.translate(handleX, handleY + 0.055, wallZ + 0.102);
    pushIronGeo(stapleGeo, 0x181a20);
    const ringGeo = new THREE.TorusGeometry(0.068, 0.017, 10, 20);
    ringGeo.translate(handleX, handleY - 0.008, wallZ + 0.114);
    pushIronGeo(ringGeo, 0x14161a);

    // Sunlit dressed ashlar pier backdrop panel right beside doorway, directly behind the 1.75m mason + 2.0m rod
    const backdropLeftX = doorCenterX + inward * 0.87; // flush with outer jamb pier edge
    const backdropW = Math.abs(wallRightX - backdropLeftX);
    const backdropCenterX = (backdropLeftX + wallRightX) * 0.5;
    const ashlarTones = [0xffffff, 0xfbf7ef, 0xffffff, 0xf5efe4];
    for (let c = 0; c < 10; c++) {
      const cy = baseY + c * CATHEDRAL.COURSE_STEP + CATHEDRAL.ASHLAR_H * 0.5;
      const colA = ashlarTones[c % ashlarTones.length]!;
      if (cy < baseY + 2.66) {
        stoneBoxes.push({
          pos: new THREE.Vector3(backdropCenterX, cy, wallZ),
          scale: new THREE.Vector3(backdropW, CATHEDRAL.ASHLAR_H, 0.45),
          color: colA,
        });
      } else {
        const spanLeft = doorCenterX - inward * 0.86;
        const spanW = Math.abs(wallRightX - spanLeft);
        const midX = (wallRightX + spanLeft) * 0.5;
        stoneBoxes.push({
          pos: new THREE.Vector3(midX, cy, wallZ),
          scale: new THREE.Vector3(spanW, CATHEDRAL.ASHLAR_H, 0.48),
          color: colA,
        });
      }
    }

    // Articulated 1.75m mason silhouette standing on the stone dais in front of the sunlit ashlar backdrop
    const figX = backdropCenterX - inward * 0.16; // -2.18 on North, +2.18 on South
    const figZ = wallZ + 0.5;                     // squarely on the dais landing
    const masonPose = computeMasonPose(figX, figZ, wallSide as -1 | 1, baseY);
    this.masonMesh.position.set(...masonPose.position);
    this.masonMesh.rotation.set(0, masonPose.rotationY, 0);
    this.masonMesh.visible = true;

    // Position Marin's allowed grazing warm fill light (#E8C48E, intensity 0.9, distance 4.5m)
    // slightly behind the mason's plane so it back-lights the Bay 04 ashlar panel, grazes his
    // shoulder/head rim without washing out his dark front silhouette, and rakes the oak door/hinges
    this.figureFillLight.position.set(doorCenterX + inward * 0.95, baseY + 1.38, wallZ + 0.34);

    // 2.0m graduated surveyor's rod held by mason's extended arm on both North and South sides
    const { rodX, rodZ } = masonPose;
    timberCyls.push({
      p1: new THREE.Vector3(rodX, baseY, rodZ),
      p2: new THREE.Vector3(rodX, baseY + 2.0, rodZ),
      r: 0.022,
      color: 0x1b1e24,
    });
    for (const h of [0.5, 1.0, 1.5, 1.95]) {
      stoneBoxes.push({
        pos: new THREE.Vector3(rodX, baseY + h, rodZ),
        scale: new THREE.Vector3(0.06, 0.1, 0.06),
        color: 0xede8de,
      });
    }

    // 4. Far-end Choir / West Wall closing Bay 1 (z = -0.8m) — twilight sky dome shows through lancets
    const endZ = -0.8;
    stoneBoxes.push({ pos: new THREE.Vector3(0, 2.1, endZ), scale: new THREE.Vector3(9.6, 4.2, 0.6), color: 0x9b9384 });
    for (const mx of [-3.2, -1.1, 1.1, 3.2]) {
      stoneBoxes.push({ pos: new THREE.Vector3(mx, 9.4, endZ), scale: new THREE.Vector3(0.55, 11.2, 0.55), color: 0x9b9384 });
    }

    // Build merged InstancedMesh for static architectural limestone boxes with procedural chisel/grain shader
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

    // Build merged InstancedMesh for rough weathered brown timber plank decks & 4-plank oak door
    const plankGeo = new THREE.BoxGeometry(1, 1, 1);
    const plankMat = createTimberMaterial(0.94);
    const plankMesh = new THREE.InstancedMesh(plankGeo, plankMat, timberPlanks.length);
    plankMesh.castShadow = !this.isMobile;
    plankMesh.receiveShadow = !this.isMobile;
    timberPlanks.forEach((p, i) => {
      this.tmpObj.position.copy(p.pos);
      this.tmpObj.rotation.set(0, 0, 0);
      this.tmpObj.scale.copy(p.scale);
      this.tmpObj.updateMatrix();
      plankMesh.setMatrixAt(i, this.tmpObj.matrix);
      plankMesh.setColorAt(i, this.tmpColor.setHex(p.color));
    });
    plankMesh.instanceMatrix.needsUpdate = true;
    if (plankMesh.instanceColor) plankMesh.instanceColor.needsUpdate = true;
    this.timberBoxMesh = plankMesh;
    this.scene.add(plankMesh);

    // Build merged InstancedMesh for rough weathered brown timber poles & rod
    const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 7);
    const cylMat = createTimberMaterial(0.95);
    const cylMesh = new THREE.InstancedMesh(cylGeo, cylMat, timberCyls.length);
    cylMesh.castShadow = !this.isMobile;
    cylMesh.receiveShadow = !this.isMobile;
    const up = new THREE.Vector3(0, 1, 0);
    timberCyls.forEach((c, i) => {
      const dir = new THREE.Vector3().subVectors(c.p2, c.p1);
      const len = dir.length();
      this.tmpObj.position.copy(c.p1).addScaledVector(dir, 0.5);
      this.tmpObj.scale.set(c.r, len, c.r);
      this.tmpObj.quaternion.setFromUnitVectors(up, dir.normalize());
      this.tmpObj.updateMatrix();
      cylMesh.setMatrixAt(i, this.tmpObj.matrix);
      cylMesh.setColorAt(i, this.tmpColor.setHex(c.color));
    });
    cylMesh.instanceMatrix.needsUpdate = true;
    if (cylMesh.instanceColor) cylMesh.instanceColor.needsUpdate = true;
    this.timberCylMesh = cylMesh;
    this.scene.add(cylMesh);

    // Build merged Mesh for forged-iron hinges, torus ring handle, scaffold couplers, lashings, & lantern cage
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
    const count = 28;
    const [sx, sy, sz] = stone.position;
    const baseY = sy - stone.size[1] * 0.48;
    this.dustMesh.visible = true;

    for (let i = 0; i < count; i++) {
      const p = this.dustParticles[this.dustCursor]!;
      this.dustCursor = (this.dustCursor + 1) % DUST_POOL_SIZE;
      const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.2;
      const speed = 0.25 + (i % 5) * 0.04;
      p.active = true;
      p.startLocalS = nowLocalS;
      p.origin.set(
        sx + Math.cos(angle) * stone.size[0] * 0.42,
        baseY,
        sz + Math.sin(angle) * stone.size[2] * 0.42,
      );
      p.velocity.set(Math.cos(angle) * speed, -0.14 - (i % 4) * 0.04, Math.sin(angle) * speed);
      p.scale = 0.45 + (i % 4) * 0.18;
    }
  }

  private snapAllArrivals(): void {
    if (!this.activeMesh || !this.activePlacedAtAttr) return;
    for (const a of this.arrivals) {
      this.writeMatrix(this.activeMesh, a.instanceIndex, a.stone, 0);
      this.activePlacedAtAttr.setX(a.instanceIndex, -1000);
    }
    this.arrivals = [];
    this.hoistRope.visible = false;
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

    let activeMotion = false;

    // 1. Stone arrival timeline (§6)
    if (this.arrivals.length > 0 && this.activeMesh && this.activePlacedAtAttr) {
      activeMotion = true;
      let dirty = false;
      let placedDirty = false;
      let latestRopeStone: { stone: Stone; yOffset: number } | null = null;

      for (let i = this.arrivals.length - 1; i >= 0; i--) {
        const a = this.arrivals[i]!;
        const t = nowLocalS - a.startLocalS;

        if (t < 0) {
          latestRopeStone = { stone: a.stone, yOffset: ARRIVAL_DROP_M };
          continue;
        }

        let yOffset = 0;
        if (t < ARRIVAL_LOWER_S) {
          const p = easeInOutCubic(t / ARRIVAL_LOWER_S);
          yOffset = ARRIVAL_DROP_M - (ARRIVAL_DROP_M - ARRIVAL_HOVER_Y) * p;
          latestRopeStone = { stone: a.stone, yOffset };
        } else if (t < ARRIVAL_LOWER_S + ARRIVAL_PAUSE_S) {
          yOffset = ARRIVAL_HOVER_Y;
          latestRopeStone = { stone: a.stone, yOffset };
        } else if (t < ARRIVAL_CONTACT_S) {
          const gt = (t - ARRIVAL_LOWER_S - ARRIVAL_PAUSE_S) / ARRIVAL_GRAVITY_S;
          yOffset = ARRIVAL_HOVER_Y * (1 - gt * gt);
        } else if (t < ARRIVAL_TOTAL_S) {
          if (!a.dustTriggered) {
            a.dustTriggered = true;
            this.spawnMortarDust(a.stone, nowLocalS);
            const contactStart = Math.max(a.serverPlacedAtS, serverNowS);
            this.activePlacedAtAttr.setX(a.instanceIndex, contactStart);
            this.lastContactServerS = contactStart;
            placedDirty = true;
            this.markShadowDirty();
          }
          const st = (t - ARRIVAL_CONTACT_S) / ARRIVAL_SEAT_S;
          yOffset = 0.012 * (1 - st) * Math.exp(-6 * st);
        } else {
          if (!a.dustTriggered) {
            a.dustTriggered = true;
            this.spawnMortarDust(a.stone, nowLocalS);
            const contactStart = Math.max(a.serverPlacedAtS, serverNowS);
            this.activePlacedAtAttr.setX(a.instanceIndex, contactStart);
            this.lastContactServerS = contactStart;
            placedDirty = true;
            this.markShadowDirty();
          }
          yOffset = 0;
          this.arrivals.splice(i, 1);
        }

        this.writeMatrix(this.activeMesh, a.instanceIndex, a.stone, yOffset);
        dirty = true;
      }

      if (latestRopeStone) {
        this.updateHoistRope(latestRopeStone.stone, latestRopeStone.yOffset);
      } else {
        this.hoistRope.visible = false;
      }

      if (dirty) this.activeMesh.instanceMatrix.needsUpdate = true;
      if (placedDirty) this.activePlacedAtAttr.needsUpdate = true;
    }

    // 2. Mortar dust motes (2.50s dissolve)
    let dustDirty = false;
    let anyDustActive = false;
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      const p = this.dustParticles[i]!;
      if (!p.active) continue;
      const age = nowLocalS - p.startLocalS;
      if (age >= DUST_DURATION_S) {
        p.active = false;
        this.tmpObj.scale.set(0, 0, 0);
        this.tmpObj.updateMatrix();
        this.dustMesh.setMatrixAt(i, this.tmpObj.matrix);
        dustDirty = true;
        continue;
      }
      anyDustActive = true;
      activeMotion = true;
      const norm = age / DUST_DURATION_S;
      const fade = 1 - norm;
      this.tmpObj.position.set(
        p.origin.x + p.velocity.x * age,
        Math.max(0.08, p.origin.y + p.velocity.y * age),
        p.origin.z + p.velocity.z * age,
      );
      this.tmpObj.quaternion.copy(this.camera.quaternion);
      const s = p.scale * (0.7 + norm * 1.1) * fade;
      this.tmpObj.scale.set(s, s, s);
      this.tmpObj.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.tmpObj.matrix);
      dustDirty = true;
    }
    this.dustMesh.visible = anyDustActive;
    if (dustDirty) this.dustMesh.instanceMatrix.needsUpdate = true;

    // 3. Critically damped spring camera drift (§2: holds steady 0-5.21s, settles 5.21s-10s)
    if (this.cameraInitialized && !this.reducedMotion && nowLocalS >= 5.21) {
      const omega = 0.85;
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

      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAtPos);

      if (
        this.camPos.distanceTo(this.camTargetPos) > 0.005 ||
        this.lookAtPos.distanceTo(this.lookAtTarget) > 0.005
      ) {
        activeMotion = true;
      }
    }

    // 4. Cooling curve active while exp(-t / 3.2) >= 0.01
    const cool = Math.exp(-Math.max(0, serverNowS - this.lastContactServerS) / 3.2);
    if (cool >= 0.01) {
      activeMotion = true;
    }

    return activeMotion;
  }

  private renderOnce(): void {
    if (this.isHidden) return;
    this.stoneHandle.setNow(this.getServerNowSeconds());
    this.renderer.render(this.scene, this.camera);
    // Expose render budget telemetry for scripts/render-proof.mjs assertions
    document.documentElement.dataset.renderStats = JSON.stringify(this.getRenderStats());
  }

  private ensureLoopRunning(): void {
    if (this.proofLocked || this.isHidden || this.rafId !== null) return;
    this.lastFrameMs = performance.now();

    const tick = (nowMs: number) => {
      if (this.proofLocked || this.isHidden) {
        this.rafId = null;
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
    window.removeEventListener("resize", this.handleResize);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    this.motionQuery.removeEventListener("change", this.handleMotionChange);
    this.renderer.domElement.removeEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.handleContextRestored);
    this.renderer.dispose();
  }
}
