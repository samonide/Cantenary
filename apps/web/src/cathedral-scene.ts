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
import {
  createProceduralStoneMaterial,
  createSkyDome,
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
  private readonly lanternHousing: THREE.Mesh;
  private readonly floorMesh: THREE.Mesh;
  private readonly hoistRope: THREE.Mesh;

  // 8-bay completed InstancedMesh chunks + 1 active construction buffer (§3.2)
  private completedChunks: THREE.InstancedMesh[] = [];
  private activeMesh: THREE.InstancedMesh | null = null;
  private activeCapacity = 0;
  private activeCount = 0;
  private activeJitterAttr: THREE.InstancedBufferAttribute | null = null;
  private activePlacedAtAttr: THREE.InstancedBufferAttribute | null = null;
  private activeCourseYAttr: THREE.InstancedBufferAttribute | null = null;

  private mortarCoreMesh: THREE.InstancedMesh | null = null;
  private scaffoldPoleMesh: THREE.InstancedMesh | null = null;
  private scaffoldPlankMesh: THREE.InstancedMesh | null = null;
  private scaleCueGroup = new THREE.Group();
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
  private camPos = new THREE.Vector3(0, 1.65, 16);
  private camVel = new THREE.Vector3();
  private camTargetPos = new THREE.Vector3(0, 1.65, 21.3);
  private lookAtPos = new THREE.Vector3(0, 3.6, 28.8);
  private lookAtVel = new THREE.Vector3();
  private lookAtTarget = new THREE.Vector3(0, 3.6, 28.8);
  private cameraInitialized = false;
  private lastActiveBay = -1;

  private readonly tmpObj = new THREE.Object3D();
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

    // Physical lighting (§3.1) + cool twilight nave bounce so stone masses & central aisle read cleanly
    const hemi = new THREE.HemisphereLight(0x526582, 0x35312b, 1.0);
    this.scene.add(hemi);

    const twilightBounce = new THREE.AmbientLight(0x526582, 0.72);
    this.scene.add(twilightBounce);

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

    this.lanternHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.1, 0.24, 6),
      new THREE.MeshBasicMaterial({ color: 0xe89b48 }),
    );
    this.scene.add(this.lanternHousing);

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

    // Dressed stone flagstone nave floor
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x3b3731,
      roughness: 0.92,
      metalness: 0.02,
    });
    this.floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(160, 260), floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.receiveShadow = !this.isMobile;
    this.scene.add(this.floorMesh);

    this.stoneHandle = createProceduralStoneMaterial(this.isMobile);
    this.scene.add(this.scaleCueGroup);

    // Mortar dust instanced billboard pool (24–36 motes per seat)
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
        // Snap to committed state on return (§4.2)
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
    // Anchor initial replay arrivals at exact t = 2.0s regardless of async fetch latency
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
    // Clear existing completed chunks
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
        // Guaranteed first placement (§2): replay newest stone arrival starting at t = 2.0s
        this.queueArrival(i, s, this.localElapsedS + 2.0);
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

    // Hold stone at +1.80m on the hoist rope until startLocalS
    this.writeMatrix(this.activeMesh, instanceIndex, stone, ARRIVAL_DROP_M);
    this.activePlacedAtAttr.setX(instanceIndex, 1e12); // stays fresh until contact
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

    // 18° low-angle sunbeam shining diagonally from South/front onto North piers & vaulted nave
    const elevRad = THREE.MathUtils.degToRad(18);
    const sunDist = 42;
    this.sunLight.position.set(-activeSide * 22, Math.sin(elevRad) * sunDist, activeZ + 12);
    this.sunLight.target.position.set(activeSide * 2, 4.5, activeZ - 10);
    this.sunLight.target.updateMatrixWorld();

    // Warm rim light catching the 1.75m figure & timber scaffolding edges
    this.rimLight.position.set(activeSide * 10, 7, activeZ - 6);
    this.rimLight.target.position.set(activeSide * CATHEDRAL.NAVE_HALF_WIDTH, 2.5, activeZ);
    this.rimLight.target.updateMatrixWorld();

    // Mason's lantern anchored at active scaffold platform (facing the nave interior)
    this.lanternLight.position.set(
      site.lanternPosition[0],
      site.lanternPosition[1],
      activeZ + 0.55,
    );
    this.lanternHousing.position.copy(this.lanternLight.position);
    this.floorMesh.position.z = activeZ - 14;

    if (site.activeBay !== this.lastActiveBay || isInitialLoad) {
      this.rebuildMortarCores();
      this.rebuildScaffolding(activeZ, activeSide);
      this.rebuildScaleCues(Math.max(1, site.activeBay - 1), activeSide);
    }

    // Height-driven camera preset (§2): stand on the nave floor at activeZ + standoff
    // looking through the active Bay 05 scaffold & descending stone INTO the 4 completed
    // vaulted bays (Bays 4 -> 3 -> 2 -> 1), filling the entire frame with gothic architecture.
    const preset = getCameraPreset(newest.position[1], this.isMobile);
    const camZ = activeZ + preset.standoff;
    const focusX = newest.position[0] * (this.isMobile ? 0.42 : 0.28);

    this.camTargetPos.set(-activeSide * (this.isMobile ? 0.35 : 0.65), preset.eyeY, camZ);
    this.lookAtTarget.set(focusX, Math.max(4.4, preset.targetY + 0.4), activeZ - 6.5);

    if (!this.cameraInitialized) {
      this.cameraInitialized = true;
      if (this.reducedMotion) {
        this.camPos.copy(this.camTargetPos);
        this.lookAtPos.copy(this.lookAtTarget);
      } else {
        // 0.0s-2.0s opening frame: slightly further back framing full nave perspective + all 4 scale cues
        this.camPos.set(-activeSide * 0.95, preset.eyeY, camZ + 2.4);
        this.lookAtPos.set(focusX * 0.75, Math.max(4.1, preset.targetY + 0.1), activeZ - 5.5);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAtPos);
    } else if (this.reducedMotion && site.activeBay !== this.lastActiveBay) {
      this.camPos.copy(this.camTargetPos);
      this.lookAtPos.copy(this.lookAtTarget);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAtPos);
    }

    this.lastActiveBay = site.activeBay;
  }

  /** Single InstancedMesh for recessed #4A463E mortar cores inside all piers. */
  private rebuildMortarCores(): void {
    if (this.mortarCoreMesh) {
      this.scene.remove(this.mortarCoreMesh);
      this.mortarCoreMesh.geometry.dispose();
      (this.mortarCoreMesh.material as THREE.Material).dispose();
      this.mortarCoreMesh = null;
    }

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

    const entries = Array.from(pierMaxY.values());
    if (entries.length === 0) return;

    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4a463e, roughness: 0.96, metalness: 0 });
    const mesh = new THREE.InstancedMesh(geo, mat, entries.length);
    entries.forEach((info, i) => {
      const h = Math.max(0.2, info.maxY - 0.12);
      this.tmpObj.position.set(info.x, h * 0.5, info.z);
      this.tmpObj.rotation.set(0, 0, 0);
      this.tmpObj.scale.set(0.96, h, 0.96);
      this.tmpObj.updateMatrix();
      mesh.setMatrixAt(i, this.tmpObj.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    this.mortarCoreMesh = mesh;
    this.scene.add(mesh);
  }

  /**
   * Instanced timber centering & scaffolding (#8A6A4F lightened larch/oak so edges
   * read against #141820 mist) keeping draw calls to 2 (1 poles, 1 planks).
   */
  private rebuildScaffolding(activeZ: number, activeSide: number): void {
    if (this.scaffoldPoleMesh) {
      this.scene.remove(this.scaffoldPoleMesh);
      this.scaffoldPoleMesh.geometry.dispose();
      (this.scaffoldPoleMesh.material as THREE.Material).dispose();
      this.scaffoldPoleMesh = null;
    }
    if (this.scaffoldPlankMesh) {
      this.scene.remove(this.scaffoldPlankMesh);
      this.scaffoldPlankMesh.geometry.dispose();
      (this.scaffoldPlankMesh.material as THREE.Material).dispose();
      this.scaffoldPlankMesh = null;
    }

    const poles: Array<{ p1: THREE.Vector3; p2: THREE.Vector3; r: number }> = [];
    const planks: Array<{ pos: THREE.Vector3; scale: THREE.Vector3 }> = [];

    const scaffoldH = CATHEDRAL.PIER_SPRING_Y + 2.8;
    const zOffs = [-1.1, 1.1];

    for (const side of [-1, 1] as const) {
      const innerX = side * (CATHEDRAL.NAVE_HALF_WIDTH - 1.35);
      const outerX = side * (CATHEDRAL.NAVE_HALF_WIDTH - 0.15);

      for (const dz of zOffs) {
        poles.push({ p1: new THREE.Vector3(innerX, 0, activeZ + dz), p2: new THREE.Vector3(innerX, scaffoldH, activeZ + dz), r: 1 });
        poles.push({ p1: new THREE.Vector3(outerX, 0, activeZ + dz), p2: new THREE.Vector3(outerX, scaffoldH, activeZ + dz), r: 1 });
      }

      for (let levelY = 2.8; levelY <= scaffoldH - 0.5; levelY += 2.8) {
        poles.push({ p1: new THREE.Vector3(innerX, levelY, activeZ + zOffs[0]!), p2: new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!), r: 0.85 });
        poles.push({ p1: new THREE.Vector3(innerX, levelY, activeZ + zOffs[0]!), p2: new THREE.Vector3(outerX, levelY, activeZ + zOffs[0]!), r: 0.85 });
        poles.push({ p1: new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!), p2: new THREE.Vector3(outerX, levelY, activeZ + zOffs[1]!), r: 0.85 });
        poles.push({ p1: new THREE.Vector3(innerX, levelY - 2.8, activeZ + zOffs[0]!), p2: new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!), r: 0.72 });

        // Leave an open hoist well at mid-level (5.6m) on the active pier side so the
        // descending stone and taut hoist rope remain completely unobstructed
        const isHoistWell = side === activeSide && Math.abs(levelY - 5.6) < 0.2;
        if (!isHoistWell) {
          planks.push({
            pos: new THREE.Vector3((innerX + outerX) * 0.5, levelY + 0.06, activeZ),
            scale: new THREE.Vector3(Math.abs(outerX - innerX) + 0.1, 0.06, 2.5),
          });
        }
      }

      // Hoist beam projecting over the active pier course
      poles.push({
        p1: new THREE.Vector3(innerX, scaffoldH - 0.2, activeZ),
        p2: new THREE.Vector3(side * (CATHEDRAL.NAVE_HALF_WIDTH + 0.6), scaffoldH - 0.2, activeZ),
        r: 1.15,
      });
    }

    // Centering truss framing the transverse arch springline
    const springY = CATHEDRAL.PIER_SPRING_Y;
    const span = CATHEDRAL.NAVE_HALF_WIDTH - 0.65;
    const apex = new THREE.Vector3(0, springY + CATHEDRAL.TRANSVERSE_RISE - 0.55, activeZ);
    poles.push({ p1: new THREE.Vector3(-span, springY, activeZ), p2: new THREE.Vector3(span, springY, activeZ), r: 1.1 });
    poles.push({ p1: new THREE.Vector3(0, springY, activeZ), p2: apex, r: 1.0 });
    poles.push({ p1: new THREE.Vector3(-span, springY, activeZ), p2: new THREE.Vector3(-span * 0.55, springY + 3.2, activeZ), r: 0.9 });
    poles.push({ p1: new THREE.Vector3(span, springY, activeZ), p2: new THREE.Vector3(span * 0.55, springY + 3.2, activeZ), r: 0.9 });
    poles.push({ p1: new THREE.Vector3(-span * 0.55, springY + 3.2, activeZ), p2: apex, r: 0.9 });
    poles.push({ p1: new THREE.Vector3(span * 0.55, springY + 3.2, activeZ), p2: apex, r: 0.9 });

    const timberMat = new THREE.MeshStandardMaterial({
      color: 0x8a6a4f, // #8A6A4F lightened larch/oak (§2)
      roughness: 0.88,
      metalness: 0.0,
    });

    const poleGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 7);
    const poleMesh = new THREE.InstancedMesh(poleGeo, timberMat, poles.length);
    poleMesh.castShadow = !this.isMobile;
    poleMesh.receiveShadow = !this.isMobile;
    const up = new THREE.Vector3(0, 1, 0);
    poles.forEach((seg, i) => {
      const dir = new THREE.Vector3().subVectors(seg.p2, seg.p1);
      const len = dir.length();
      this.tmpObj.position.copy(seg.p1).addScaledVector(dir, 0.5);
      this.tmpObj.scale.set(seg.r, len, seg.r);
      this.tmpObj.quaternion.setFromUnitVectors(up, dir.normalize());
      this.tmpObj.updateMatrix();
      poleMesh.setMatrixAt(i, this.tmpObj.matrix);
    });
    poleMesh.instanceMatrix.needsUpdate = true;
    this.scaffoldPoleMesh = poleMesh;
    this.scene.add(poleMesh);

    const plankGeo = new THREE.BoxGeometry(1, 1, 1);
    const plankMesh = new THREE.InstancedMesh(plankGeo, timberMat.clone(), planks.length);
    plankMesh.castShadow = !this.isMobile;
    plankMesh.receiveShadow = !this.isMobile;
    planks.forEach((pl, i) => {
      this.tmpObj.position.copy(pl.pos);
      this.tmpObj.rotation.set(0, 0, 0);
      this.tmpObj.scale.copy(pl.scale);
      this.tmpObj.updateMatrix();
      plankMesh.setMatrixAt(i, this.tmpObj.matrix);
    });
    plankMesh.instanceMatrix.needsUpdate = true;
    this.scaffoldPlankMesh = plankMesh;
    this.scene.add(plankMesh);
  }

  /**
   * Mandatory scale cues (§2):
   * 1. 1.75m dark-inked mason silhouette (#1B1E24) + 2.0m graduated surveyor's rod
   *    positioned directly in front of the lit #B8B0A0 ashlar pier.
   * 2. 2.1m x 1.0m architectural lancet/chamfered doorway beside the main pier.
   */
  private rebuildScaleCues(completedBay: number, activeSide: number): void {
    while (this.scaleCueGroup.children.length > 0) {
      const child = this.scaleCueGroup.children.pop()!;
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }

    const pierZ = bayCenterZ(completedBay);
    const pierX = activeSide * CATHEDRAL.NAVE_HALF_WIDTH;
    const inward = -activeSide;

    // 1. 1.75m dark-inked mason silhouette (#1B1E24) with warm #E8C48E rim + 2.0m graduated rod
    // positioned in front of the sunlit Bay 04 North Pier so it reads cleanly on both 1280x800 and 375x812
    const figX = pierX + inward * 1.45;
    const figZ = pierZ + 2.15;
    const inkMat = new THREE.MeshStandardMaterial({
      color: 0x1b1e24,
      emissive: 0x261d14, // subtle warm rim bounce so silhouette reads against lit limestone
      roughness: 0.85,
      metalness: 0.05,
    });
    const rodMat = new THREE.MeshStandardMaterial({
      color: 0x2a2722,
      roughness: 0.8,
    });
    const rodTickMat = new THREE.MeshStandardMaterial({
      color: 0xede8de,
      emissive: 0x5c5244,
      roughness: 0.6,
    });

    // Articulated human silhouette (1.75m total height)
    const cloak = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.27, 1.38, 10), inkMat);
    cloak.position.set(figX, 0.69, figZ);
    cloak.castShadow = !this.isMobile;
    this.scaleCueGroup.add(cloak);

    const shoulders = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.16, 0.24), inkMat);
    shoulders.position.set(figX, 1.38, figZ);
    this.scaleCueGroup.add(shoulders);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), inkMat);
    head.position.set(figX, 1.62, figZ); // top at 1.75m
    head.castShadow = !this.isMobile;
    this.scaleCueGroup.add(head);

    const rodX = figX + inward * 0.45;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 2.0, 6), rodMat);
    rod.position.set(rodX, 1.0, figZ);
    this.scaleCueGroup.add(rod);

    for (const h of [0.5, 1.0, 1.5, 1.95]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.11, 6), rodTickMat);
      band.position.set(rodX, h, figZ);
      this.scaleCueGroup.add(band);
    }

    // 2. 2.1m x 1.0m chamfered architectural doorway beside the Bay 04 pier
    const doorX = pierX + inward * 1.1;
    const doorZ = pierZ + 3.45;
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xb8b0a0, roughness: 0.86 });
    const voidMat = new THREE.MeshBasicMaterial({ color: 0x0b0e14 });

    const jambLeft = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.15, 0.28), frameMat);
    jambLeft.position.set(doorX, 1.075, doorZ - 0.64);
    this.scaleCueGroup.add(jambLeft);

    const jambRight = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.15, 0.28), frameMat);
    jambRight.position.set(doorX, 1.075, doorZ + 0.64);
    this.scaleCueGroup.add(jambRight);

    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.36, 1.56), frameMat);
    lintel.position.set(doorX, 2.28, doorZ);
    this.scaleCueGroup.add(lintel);

    const opening = new THREE.Mesh(new THREE.BoxGeometry(0.36, 2.1, 1.0), voidMat);
    opening.position.set(doorX, 1.05, doorZ);
    this.scaleCueGroup.add(opening);

    // 3. Far-end Choir / West Wall closing Bay 1 (z = -0.8m) with three lancet mullions
    // so the central nave ends in real limestone masonry & dusk twilight glass instead of black void
    const endWallMat = new THREE.MeshStandardMaterial({ color: 0x8e8677, roughness: 0.92 });
    const lancetGlowMat = new THREE.MeshBasicMaterial({ color: 0x263347 });
    const endZ = -0.8;

    const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(9.6, 4.2, 0.6), endWallMat);
    lowerWall.position.set(0, 2.1, endZ);
    this.scaleCueGroup.add(lowerWall);

    const lancetBack = new THREE.Mesh(new THREE.PlaneGeometry(8.8, 10.5), lancetGlowMat);
    lancetBack.position.set(0, 9.2, endZ - 0.25);
    this.scaleCueGroup.add(lancetBack);

    for (const mx of [-3.2, -1.1, 1.1, 3.2]) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.55, 11.2, 0.55), endWallMat);
      mullion.position.set(mx, 9.4, endZ);
      this.scaleCueGroup.add(mullion);
    }
  }

  private spawnMortarDust(stone: Stone, nowLocalS: number): void {
    if (this.reducedMotion) return;
    const count = 28;
    const [sx, sy, sz] = stone.position;
    const baseY = sy - stone.size[1] * 0.48;

    for (let i = 0; i < count; i++) {
      const p = this.dustParticles[this.dustCursor]!;
      this.dustCursor = (this.dustCursor + 1) % DUST_POOL_SIZE;
      const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.2;
      const speed = 0.25 + (i % 5) * 0.04; // ~0.35m/s outward/downward drift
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

  /** Returns true if any motion/cooling/camera spring still needs continuous frames. */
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
          // 3.00s ease-in-out lower on hoist rope
          const p = easeInOutCubic(t / ARRIVAL_LOWER_S);
          yOffset = ARRIVAL_DROP_M - (ARRIVAL_DROP_M - ARRIVAL_HOVER_Y) * p;
          latestRopeStone = { stone: a.stone, yOffset };
        } else if (t < ARRIVAL_LOWER_S + ARRIVAL_PAUSE_S) {
          // 0.12s pause at +0.05m
          yOffset = ARRIVAL_HOVER_Y;
          latestRopeStone = { stone: a.stone, yOffset };
        } else if (t < ARRIVAL_CONTACT_S) {
          // 0.09s gravity drop 0.04m -> bed contact
          const gt = (t - ARRIVAL_LOWER_S - ARRIVAL_PAUSE_S) / ARRIVAL_GRAVITY_S;
          yOffset = ARRIVAL_HOVER_Y * (1 - gt * gt);
        } else if (t < ARRIVAL_TOTAL_S) {
          if (!a.dustTriggered) {
            a.dustTriggered = true;
            this.spawnMortarDust(a.stone, nowLocalS);
            // Fresh-stone cooling starts at max(serverPlacedAt, localContact) (§6)
            const contactStart = Math.max(a.serverPlacedAtS, serverNowS);
            this.activePlacedAtAttr.setX(a.instanceIndex, contactStart);
            this.lastContactServerS = contactStart;
            placedDirty = true;
            this.markShadowDirty();
          }
          // Critically damped micro-seat with exact terminal rest clamp at +0.25s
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
    if (dustDirty) this.dustMesh.instanceMatrix.needsUpdate = true;

    // 3. Critically damped spring camera drift (~6.0s settle)
    // Per §2: hold camera steady during 0.0s-5.21s hoist descent so stone motion is unmistakable,
    // then glide smoothly onto the active construction edge from t = 5.21s onward.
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

    // 4. Cooling curve active while exp(-t / 3.2) >= 0.01 (t <= ~14.8s)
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
  }

  private ensureLoopRunning(): void {
    if (this.proofLocked || this.isHidden || this.rafId !== null) return;
    this.lastFrameMs = performance.now();

    const tick = (nowMs: number) => {
      if (this.isHidden) {
        this.rafId = null;
        return;
      }
      const dt = (nowMs - this.lastFrameMs) / 1000;
      this.lastFrameMs = nowMs;
      this.localElapsedS = (nowMs - this.startPerfMs) / 1000;

      const keepRunning = this.stepAnimations(dt);
      this.renderer.render(this.scene, this.camera);

      // Render-on-demand when idle (§3.3)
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
