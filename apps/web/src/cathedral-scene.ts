import {
  bayCenterZ,
  CATHEDRAL,
  getConstructionSite,
  type Stone,
  type WorldState,
} from "@cantenary/engine";
import * as THREE from "three";
import { createProceduralStoneMaterial, createSkyDome, type StoneMaterialHandle } from "./stone-material.js";

interface ArrivalAnimation {
  index: number;
  stone: Stone;
  startTime: number;
  dustTriggered: boolean;
}

interface DustParticle {
  active: boolean;
  startTime: number;
  origin: THREE.Vector3;
  velocity: THREE.Vector3;
  scale: number;
}

const ARRIVAL_DROP_M = 1.8;
const ARRIVAL_EASE_S = 1.4;
const ARRIVAL_HOVER_S = 0.15;
const ARRIVAL_SEAT_S = 0.25;
const ARRIVAL_TOTAL_S = ARRIVAL_EASE_S + ARRIVAL_HOVER_S + ARRIVAL_SEAT_S; // 1.80s
const DUST_DURATION_S = 2.5;
const DUST_POOL_SIZE = 72;

/** Approximates cubic-bezier(0.22, 1, 0.36, 1) for deliberate heavy ease-out. */
function easeOutQuintic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3.6);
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

export class CathedralScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly stoneHandle: StoneMaterialHandle;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly lanternLight: THREE.PointLight;
  private readonly lanternHousing: THREE.Mesh;
  private readonly floorMesh: THREE.Mesh;

  private stoneMesh: THREE.InstancedMesh | null = null;
  private mortarCoreGroup = new THREE.Group();
  private scaffoldGroup = new THREE.Group();
  private scaleCueGroup = new THREE.Group();
  private dustMesh: THREE.InstancedMesh;
  private dustParticles: DustParticle[] = [];
  private dustCursor = 0;

  private world: WorldState | null = null;
  private knownStoneCount = 0;
  private stoneCapacity = 0;
  private jitterAttr: THREE.InstancedBufferAttribute | null = null;
  private placedAtAttr: THREE.InstancedBufferAttribute | null = null;
  private courseYAttr: THREE.InstancedBufferAttribute | null = null;

  private arrivals: ArrivalAnimation[] = [];
  private reducedMotion: boolean;
  private rafId: number | null = null;
  private startPerfMs = performance.now();
  private lastFrameMs = performance.now();
  private elapsedS = 0;

  // Critically damped spring camera state
  private camPos = new THREE.Vector3(0, 1.65, 6);
  private camVel = new THREE.Vector3();
  private camTargetPos = new THREE.Vector3(0, 1.65, 13.8);
  private lookAtPos = new THREE.Vector3(0, 4.2, 21.6);
  private lookAtVel = new THREE.Vector3();
  private lookAtTarget = new THREE.Vector3(0, 4.2, 21.6);
  private cameraInitialized = false;
  private lastActiveBay = -1;

  private readonly tmpObj = new THREE.Object3D();
  private readonly onContextLostCallback: () => void;
  private readonly motionQuery: MediaQueryList;
  private readonly handleMotionChange: (e: MediaQueryListEvent) => void;
  private readonly handleResize: () => void;
  private readonly handleContextLost: (e: Event) => void;

  constructor(container: HTMLElement, onContextLost: () => void) {
    this.container = container;
    this.onContextLostCallback = onContextLost;
    this.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.reducedMotion = this.motionQuery.matches;

    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", {
      antialias: true,
      powerPreference: "high-performance",
      alpha: false,
    });
    if (!gl) {
      throw new Error("WebGL2 unavailable");
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0e14);
    this.scene.fog = new THREE.FogExp2(0x141820, 0.022);
    this.scene.add(createSkyDome());

    const aspect = Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1);
    const fov = aspect < 1 ? 50 : 40;
    this.camera = new THREE.PerspectiveCamera(fov, aspect, 0.15, 180);

    // Lighting per art direction §3.1
    const hemi = new THREE.HemisphereLight(0x4a5b78, 0x2a2722, 0.65);
    this.scene.add(hemi);

    // Low-angle 18° sunbeam slashing across clerestory & piers
    this.sunLight = new THREE.DirectionalLight(0xe8c48e, 2.2);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 90;
    const shadowBound = 26;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Mason's lantern anchored at active scaffold platform
    this.lanternLight = new THREE.PointLight(0xe89b48, 1.8, 14, 2);
    this.scene.add(this.lanternLight);

    this.lanternHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.1, 0.24, 6),
      new THREE.MeshBasicMaterial({ color: 0xe89b48 }),
    );
    this.scene.add(this.lanternHousing);

    // Dressed stone nave floor
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x2a2722,
      roughness: 0.94,
      metalness: 0.02,
    });
    this.floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(160, 260), floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.receiveShadow = true;
    this.scene.add(this.floorMesh);

    this.stoneHandle = createProceduralStoneMaterial();

    this.scene.add(this.mortarCoreGroup);
    this.scene.add(this.scaffoldGroup);
    this.scene.add(this.scaleCueGroup);

    // Mortar dust instanced billboard pool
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
        startTime: -100,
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
      }
    };
    this.motionQuery.addEventListener("change", this.handleMotionChange);

    this.handleResize = () => this.resize();
    window.addEventListener("resize", this.handleResize);

    this.handleContextLost = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
      this.onContextLostCallback();
    };
    this.renderer.domElement.addEventListener("webglcontextlost", this.handleContextLost);

    this.resize();
    this.startLoop();
  }

  public setWorld(nextWorld: WorldState): void {
    const prevCount = this.knownStoneCount;
    const isInitialLoad = this.world === null;
    this.world = nextWorld;

    this.ensureStoneCapacity(nextWorld.stones.length);
    const mesh = this.stoneMesh!;
    const jitter = this.jitterAttr!;
    const placedAt = this.placedAtAttr!;
    const courseY = this.courseYAttr!;

    const nowS = this.elapsedS;
    const startIdx = isInitialLoad ? 0 : prevCount;

    for (let i = startIdx; i < nextWorld.stones.length; i++) {
      const stone = nextWorld.stones[i]!;
      const isNewestOnInit = isInitialLoad && i === nextWorld.stones.length - 1;
      const isNewlyArrived = !isInitialLoad && i >= prevCount;

      jitter.setX(i, stone.material.variant);
      courseY.setX(i, stone.material.courseY);

      if ((isNewestOnInit || isNewlyArrived) && !this.reducedMotion) {
        // Trigger fresh-stone cooling right as it seats
        const stagger = isNewlyArrived ? (i - prevCount) * 0.45 : 0.35;
        const arrivalStart = nowS + stagger;
        placedAt.setX(i, arrivalStart + ARRIVAL_EASE_S + ARRIVAL_HOVER_S);
        this.writeStoneMatrix(i, stone, ARRIVAL_DROP_M);
        this.arrivals.push({
          index: i,
          stone,
          startTime: arrivalStart,
          dustTriggered: false,
        });
      } else {
        // Already cooled stone
        placedAt.setX(i, -100);
        this.writeStoneMatrix(i, stone, 0);
      }
    }

    mesh.count = nextWorld.stones.length;
    mesh.instanceMatrix.needsUpdate = true;
    jitter.needsUpdate = true;
    placedAt.needsUpdate = true;
    courseY.needsUpdate = true;
    this.knownStoneCount = nextWorld.stones.length;

    this.updateSiteProps(nextWorld, isInitialLoad);
  }

  private ensureStoneCapacity(required: number): void {
    if (this.stoneMesh && this.stoneCapacity >= required) return;

    const newCapacity = Math.max(4096, required + 512);
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const jitterArr = new Float32Array(newCapacity);
    const placedArr = new Float32Array(newCapacity).fill(-100);
    const courseArr = new Float32Array(newCapacity);

    this.jitterAttr = new THREE.InstancedBufferAttribute(jitterArr, 1);
    this.placedAtAttr = new THREE.InstancedBufferAttribute(placedArr, 1);
    this.courseYAttr = new THREE.InstancedBufferAttribute(courseArr, 1);
    geo.setAttribute("aJitter", this.jitterAttr);
    geo.setAttribute("aPlacedAt", this.placedAtAttr);
    geo.setAttribute("aCourseY", this.courseYAttr);

    if (this.stoneMesh) {
      this.scene.remove(this.stoneMesh);
      this.stoneMesh.geometry.dispose();
    }

    this.stoneMesh = new THREE.InstancedMesh(geo, this.stoneHandle.material, newCapacity);
    this.stoneMesh.castShadow = true;
    this.stoneMesh.receiveShadow = true;
    this.stoneMesh.frustumCulled = false;
    this.stoneMesh.count = 0;
    this.stoneCapacity = newCapacity;
    this.knownStoneCount = 0;
    this.scene.add(this.stoneMesh);
  }

  private writeStoneMatrix(index: number, stone: Stone, yOffset: number): void {
    if (!this.stoneMesh) return;
    this.tmpObj.position.set(
      stone.position[0],
      stone.position[1] + yOffset,
      stone.position[2],
    );
    this.tmpObj.rotation.set(stone.rotation[0], stone.rotation[1], stone.rotation[2]);
    this.tmpObj.scale.set(stone.size[0], stone.size[1], stone.size[2]);
    this.tmpObj.updateMatrix();
    this.stoneMesh.setMatrixAt(index, this.tmpObj.matrix);
  }

  private updateSiteProps(world: WorldState, isInitialLoad: boolean): void {
    const site = getConstructionSite(world);
    const activeZ = site.activeBayZ;

    // Position sunbeam at 18° elevation casting diagonal shadows through clerestory
    const elevRad = THREE.MathUtils.degToRad(18);
    const sunDist = 42;
    this.sunLight.position.set(
      24,
      Math.sin(elevRad) * sunDist,
      activeZ - 14,
    );
    this.sunLight.target.position.set(0, 6, activeZ - 4);
    this.sunLight.target.updateMatrixWorld();

    // Anchor mason's lantern at active scaffold platform
    this.lanternLight.position.set(
      site.lanternPosition[0],
      site.lanternPosition[1],
      site.lanternPosition[2],
    );
    this.lanternHousing.position.copy(this.lanternLight.position);
    this.floorMesh.position.z = activeZ;

    // Rebuild recessed mortar cores, timber scaffolding, and human scale cue when bay changes
    if (site.activeBay !== this.lastActiveBay || isInitialLoad) {
      this.rebuildMortarCores(world);
      this.rebuildScaffolding(site.activeBayZ);
      this.rebuildScaleCue(Math.max(1, site.activeBay - 1));
    }

    // Camera target: human eye-level (1.65m), 7.8m behind active bay, pitched +17° up
    const standoffZ = activeZ - 7.8;
    const newest = site.newestStone;
    const focusX = newest ? newest.position[0] * 0.22 : 0;
    const focusY = newest ? Math.max(3.8, Math.min(11.5, newest.position[1] * 0.62)) : 5.4;
    const focusZ = activeZ + 0.8;

    this.camTargetPos.set(0, 1.65, standoffZ);
    this.lookAtTarget.set(focusX, focusY, focusZ);

    if (!this.cameraInitialized) {
      this.cameraInitialized = true;
      if (this.reducedMotion) {
        this.camPos.copy(this.camTargetPos);
        this.lookAtPos.copy(this.lookAtTarget);
      } else {
        // Opening 10s drift: begin inside the previous completed bay and glide toward active edge
        this.camPos.set(0, 1.65, standoffZ - 5.4);
        this.lookAtPos.set(0, 4.1, focusZ - 2.0);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAtPos);
    } else if (this.reducedMotion && site.activeBay !== this.lastActiveBay) {
      // Discrete update on bay change under reduced-motion
      this.camPos.copy(this.camTargetPos);
      this.lookAtPos.copy(this.lookAtTarget);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.lookAtPos);
    }

    this.lastActiveBay = site.activeBay;
  }

  /**
   * Recessed #4A463E mortar cores inside each pier column so the 0.015m ashlar
   * bed/head joints show dark recessed mortar instead of background sky leaks.
   */
  private rebuildMortarCores(world: WorldState): void {
    this.clearGroup(this.mortarCoreGroup);
    const pierMaxY = new Map<string, { x: number; z: number; maxY: number }>();

    for (const s of world.stones) {
      if (s.kind !== "pier" && s.kind !== "plinth") continue;
      if (!s.part.includes("Pier") && !s.part.startsWith("Plinth")) continue;
      const side = s.position[0] < 0 ? -1 : 1;
      const key = `${s.bay}:${side}`;
      const existing = pierMaxY.get(key);
      const top = s.position[1] + s.size[1] * 0.4;
      if (!existing || top > existing.maxY) {
        pierMaxY.set(key, {
          x: side * CATHEDRAL.NAVE_HALF_WIDTH,
          z: bayCenterZ(s.bay),
          maxY: top,
        });
      }
    }

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x4a463e,
      roughness: 0.96,
      metalness: 0,
    });
    const coreGeo = new THREE.BoxGeometry(1, 1, 1);
    for (const info of pierMaxY.values()) {
      const h = Math.max(0.2, info.maxY - 0.12);
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.set(info.x, h * 0.5, info.z);
      core.scale.set(0.96, h, 0.96);
      this.mortarCoreGroup.add(core);
    }
  }

  /**
   * Timber centering & scaffolding framing the active bay: 0.12m larch/oak poles
   * (#5C4A38), diagonal braces, plank catwalks, and arch centering ribs.
   */
  private rebuildScaffolding(activeZ: number): void {
    this.clearGroup(this.scaffoldGroup);

    const timberMat = new THREE.MeshStandardMaterial({
      color: 0x5c4a38,
      roughness: 0.9,
      metalness: 0.0,
    });
    const lashingMat = new THREE.MeshStandardMaterial({
      color: 0x2a2722,
      roughness: 0.95,
    });

    const poleGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 7);
    const plankGeo = new THREE.BoxGeometry(1, 1, 1);

    const addPole = (p1: THREE.Vector3, p2: THREE.Vector3, radiusScale = 1) => {
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      if (len < 0.05) return;
      const m = new THREE.Mesh(poleGeo, timberMat);
      m.position.copy(p1).addScaledVector(dir, 0.5);
      m.scale.set(radiusScale, len, radiusScale);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      m.castShadow = true;
      m.receiveShadow = true;
      this.scaffoldGroup.add(m);
    };

    const scaffoldH = CATHEDRAL.PIER_SPRING_Y + 2.8;
    const zOffs = [-1.1, 1.1];

    for (const side of [-1, 1] as const) {
      const innerX = side * (CATHEDRAL.NAVE_HALF_WIDTH - 1.35);
      const outerX = side * (CATHEDRAL.NAVE_HALF_WIDTH - 0.15);

      // Vertical standards (0.12m diameter)
      for (const dz of zOffs) {
        addPole(new THREE.Vector3(innerX, 0, activeZ + dz), new THREE.Vector3(innerX, scaffoldH, activeZ + dz));
        addPole(new THREE.Vector3(outerX, 0, activeZ + dz), new THREE.Vector3(outerX, scaffoldH, activeZ + dz));
      }

      // Horizontal ledgers, plank catwalks, and diagonal cross-braces every 2.8m
      for (let levelY = 2.8; levelY <= scaffoldH - 0.5; levelY += 2.8) {
        addPole(
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[0]!),
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!),
          0.85,
        );
        addPole(
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[0]!),
          new THREE.Vector3(outerX, levelY, activeZ + zOffs[0]!),
          0.85,
        );
        addPole(
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!),
          new THREE.Vector3(outerX, levelY, activeZ + zOffs[1]!),
          0.85,
        );

        // Diagonal brace
        addPole(
          new THREE.Vector3(innerX, levelY - 2.8, activeZ + zOffs[0]!),
          new THREE.Vector3(innerX, levelY, activeZ + zOffs[1]!),
          0.72,
        );

        // Rope lashing ring at joint
        const lashing = new THREE.Mesh(
          new THREE.CylinderGeometry(0.085, 0.085, 0.12, 7),
          lashingMat,
        );
        lashing.position.set(innerX, levelY, activeZ + zOffs[0]!);
        this.scaffoldGroup.add(lashing);

        // Plank catwalk
        const catwalk = new THREE.Mesh(plankGeo, timberMat);
        catwalk.position.set((innerX + outerX) * 0.5, levelY + 0.06, activeZ);
        catwalk.scale.set(Math.abs(outerX - innerX) + 0.1, 0.055, 2.5);
        catwalk.castShadow = true;
        catwalk.receiveShadow = true;
        this.scaffoldGroup.add(catwalk);
      }
    }

    // Timber centering truss framing the active transverse pointed arch springline
    const springY = CATHEDRAL.PIER_SPRING_Y;
    const span = CATHEDRAL.NAVE_HALF_WIDTH - 0.65;
    addPole(
      new THREE.Vector3(-span, springY, activeZ),
      new THREE.Vector3(span, springY, activeZ),
      1.15,
    );
    // King post + diagonal centering struts supporting the pointed arch haunches
    const apex = new THREE.Vector3(0, springY + CATHEDRAL.TRANSVERSE_RISE - 0.55, activeZ);
    addPole(new THREE.Vector3(0, springY, activeZ), apex, 1.0);
    addPole(new THREE.Vector3(-span * 0.72, springY, activeZ), new THREE.Vector3(-span * 0.38, springY + 3.4, activeZ), 0.85);
    addPole(new THREE.Vector3(span * 0.72, springY, activeZ), new THREE.Vector3(span * 0.38, springY + 3.4, activeZ), 0.85);
    addPole(new THREE.Vector3(-span, springY, activeZ), new THREE.Vector3(-span * 0.55, springY + 3.2, activeZ), 0.9);
    addPole(new THREE.Vector3(span, springY, activeZ), new THREE.Vector3(span * 0.55, springY + 3.2, activeZ), 0.9);
    addPole(new THREE.Vector3(-span * 0.55, springY + 3.2, activeZ), apex, 0.9);
    addPole(new THREE.Vector3(span * 0.55, springY + 3.2, activeZ), apex, 0.9);
  }

  /**
   * Mandatory human scale cue (§2): 1.75m dark-inked mason's silhouette and
   * 2.0m graduated surveyor's rod (#1B1E24) beside a completed pier base.
   */
  private rebuildScaleCue(completedBay: number): void {
    this.clearGroup(this.scaleCueGroup);

    const z = bayCenterZ(completedBay) + 0.95;
    const x = -CATHEDRAL.NAVE_HALF_WIDTH + 1.45;
    const inkMat = new THREE.MeshStandardMaterial({
      color: 0x1b1e24,
      roughness: 0.95,
      metalness: 0.0,
    });
    const tickMat = new THREE.MeshStandardMaterial({
      color: 0xb8b0a0,
      roughness: 0.8,
    });

    // Mason silhouette (1.75m total height)
    const cloak = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 1.44, 10), inkMat);
    cloak.position.set(x, 0.72, z);
    cloak.castShadow = true;
    this.scaleCueGroup.add(cloak);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), inkMat);
    head.position.set(x, 1.62, z);
    head.castShadow = true;
    this.scaleCueGroup.add(head);

    // 2.0m graduated surveyor's rod beside the mason
    const rodX = x + 0.42;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 2.0, 6), inkMat);
    rod.position.set(rodX, 1.0, z);
    rod.castShadow = true;
    this.scaleCueGroup.add(rod);

    // 0.5m graduation bands on the surveyor's rod
    for (const h of [0.5, 1.0, 1.5, 1.96]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.06, 6), tickMat);
      band.position.set(rodX, h, z);
      this.scaleCueGroup.add(band);
    }
  }

  private spawnMortarDust(stone: Stone, nowS: number): void {
    if (this.reducedMotion) return;
    const count = 28;
    const [sx, sy, sz] = stone.position;
    const baseY = sy - stone.size[1] * 0.48;

    for (let i = 0; i < count; i++) {
      const p = this.dustParticles[this.dustCursor]!;
      this.dustCursor = (this.dustCursor + 1) % DUST_POOL_SIZE;
      const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.2;
      const speed = 0.22 + (i % 5) * 0.055; // ~0.35m/s outward/downward drift
      p.active = true;
      p.startTime = nowS;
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
    if (!this.stoneMesh || !this.placedAtAttr) return;
    for (const a of this.arrivals) {
      this.writeStoneMatrix(a.index, a.stone, 0);
      this.placedAtAttr.setX(a.index, -100);
    }
    this.arrivals = [];
    this.stoneMesh.instanceMatrix.needsUpdate = true;
    this.placedAtAttr.needsUpdate = true;

    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      this.dustParticles[i]!.active = false;
      this.tmpObj.scale.set(0, 0, 0);
      this.tmpObj.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.tmpObj.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  private stepAnimations(dt: number): void {
    const nowS = this.elapsedS;
    this.stoneHandle.setNow(nowS);

    // 1. Stone arrival animations (1.40s ease-out + 0.15s hover + 0.25s heavy damped seat)
    if (this.arrivals.length > 0 && this.stoneMesh) {
      let dirty = false;
      for (let i = this.arrivals.length - 1; i >= 0; i--) {
        const a = this.arrivals[i]!;
        const localT = nowS - a.startTime;
        if (localT < 0) continue;

        let yOffset = 0;
        if (localT < ARRIVAL_EASE_S) {
          const p = easeOutQuintic(localT / ARRIVAL_EASE_S);
          yOffset = ARRIVAL_DROP_M - (ARRIVAL_DROP_M - 0.04) * p;
        } else if (localT < ARRIVAL_EASE_S + ARRIVAL_HOVER_S) {
          yOffset = 0.04;
        } else if (localT < ARRIVAL_TOTAL_S) {
          if (!a.dustTriggered) {
            a.dustTriggered = true;
            this.spawnMortarDust(a.stone, nowS);
          }
          const seatT = (localT - ARRIVAL_EASE_S - ARRIVAL_HOVER_S) / ARRIVAL_SEAT_S;
          yOffset = 0.04 * Math.exp(-8 * seatT);
        } else {
          if (!a.dustTriggered) {
            a.dustTriggered = true;
            this.spawnMortarDust(a.stone, nowS);
          }
          yOffset = 0;
          this.arrivals.splice(i, 1);
        }

        this.writeStoneMatrix(a.index, a.stone, yOffset);
        dirty = true;
      }
      if (dirty) {
        this.stoneMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 2. Mortar dust motes (2.50s dissolve)
    let dustDirty = false;
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      const p = this.dustParticles[i]!;
      if (!p.active) continue;
      const age = nowS - p.startTime;
      if (age >= DUST_DURATION_S) {
        p.active = false;
        this.tmpObj.scale.set(0, 0, 0);
        this.tmpObj.updateMatrix();
        this.dustMesh.setMatrixAt(i, this.tmpObj.matrix);
        dustDirty = true;
        continue;
      }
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
    if (dustDirty) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Critically damped spring camera drift (~6.0s settle)
    if (this.cameraInitialized && !this.reducedMotion) {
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
    }
  }

  private startLoop(): void {
    const tick = (nowMs: number) => {
      this.rafId = window.requestAnimationFrame(tick);
      const dt = (nowMs - this.lastFrameMs) / 1000;
      this.lastFrameMs = nowMs;
      this.elapsedS = (nowMs - this.startPerfMs) / 1000;

      this.stepAnimations(dt);
      this.renderer.render(this.scene, this.camera);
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
    this.camera.fov = aspect < 1 ? 50 : 40;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children.pop()!;
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }
  }

  public dispose(): void {
    this.stopLoop();
    window.removeEventListener("resize", this.handleResize);
    this.motionQuery.removeEventListener("change", this.handleMotionChange);
    this.renderer.domElement.removeEventListener("webglcontextlost", this.handleContextLost);
    this.clearGroup(this.mortarCoreGroup);
    this.clearGroup(this.scaffoldGroup);
    this.clearGroup(this.scaleCueGroup);
    this.renderer.dispose();
  }
}
