/**
 * The renderer: G-buffer, cached sun shadow, third-resolution haze, light pass,
 * particles, then a film-print pass. Resolution adapts to what the machine can do.
 */
import * as THREE from "three";
import { blendDaylight, daylightAt, gravesAt, masonAt, type Season } from "../chronicle.js";
import { createFrontMap } from "./build-front.js";
import { buildCathedralSoup, type Footprint } from "./cathedral.js";
import { shotAt } from "./journey.js";
import { Rooks, ground, strayStone, woods } from "./land.js";
import { KIND, buildFront, mesh, wallMaterials } from "./parts.js";
import { FALL_FRAG, FALL_VERT, HAZE_FRAG, LIGHT_FRAG, PRINT_FRAG, QUAD_VERT } from "./shaders.js";
import { Workshop, type WorkshopSound } from "./workshop.js";

export interface SceneOptions {
  container: HTMLElement;
  /** Where the camera has got to, 0 to 1, whenever that changes. */
  onProgress: (progress: number) => void;
  onSound: (sound: WorkshopSound) => void;
  onContextLost: () => void;
  onContextRestored: () => void;
}

const GRAVE_X = 48;
const GRAVE_Z = 14;
const CHUNK = 64;
/** The day in the film gives way to the visitor's own hour over this last stretch. */
const HOME_FROM = 0.93;
const STAGED_SUN = daylightAt(9.5).sunDir;
/** The newest stone goes up as the camera draws back from the mason. */
const HOIST_AT = 0.615;

/** Where the walls run out and the mason works, metres down the nave. */
export const workAt = (front: number) => -Math.min(370, Math.max(16, front * 0.72));
/** Pieces that have at least their first course laid. */
export const begun = (piece: Float32Array, front: number) => {
  for (let i = 0; i < piece.length; i += 3) {
    if (Math.max(-piece[i + 2]!, 0) + piece[i + 1]! * 3.6 < front + 6) return true;
  }
  return false;
};

const FALLING: Record<Season, { snow: number; count: number; speed: number; size: number; tone: number; alpha: number }> = {
  winter: { snow: 1, count: 4000, speed: 1, size: 0.05, tone: 1.2, alpha: 0.55 },
  spring: { snow: 0.3, count: 350, speed: 0.6, size: 0.07, tone: 1.4, alpha: 0.8 },
  summer: { snow: 0, count: 900, speed: 0.06, size: 0.025, tone: 1.3, alpha: 0.4 },
  autumn: { snow: 0, count: 500, speed: 1.3, size: 0.11, tone: 0.03, alpha: 0.85 },
};

export class Film {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.PerspectiveCamera(56, 1, 0.25, 3200);
  private readonly sunCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1400);
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly world = new THREE.Scene();
  private readonly overlay = new THREE.Scene();
  private readonly lightScene: THREE.Scene;
  private readonly hazeScene: THREE.Scene;
  private readonly printScene: THREE.Scene;
  private readonly gBuffer: THREE.WebGLRenderTarget;
  private readonly shadowMap: THREE.WebGLRenderTarget;
  private readonly haze: THREE.WebGLRenderTarget;
  private readonly lit: THREE.WebGLRenderTarget;
  private readonly light: THREE.ShaderMaterial;
  private readonly print: THREE.ShaderMaterial;
  private readonly falling: THREE.ShaderMaterial;
  private readonly fallingPoints: THREE.Points;
  private readonly workshop = new Workshop();
  private readonly graves = new THREE.Group();
  private readonly frontFor: (fraction: number) => number;
  private readonly observer: ResizeObserver;
  private readonly still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  private readonly touch = window.matchMedia("(pointer: coarse)").matches;
  private readonly sun = new THREE.Vector3(0.66, 0.56, -0.5).normalize();
  private readonly rooks = new Rooks();
  private readonly pieces: Float32Array[];
  private readonly footprints: Footprint[];
  private readonly walls = new THREE.Group();
  private readonly glance = new THREE.Vector2();
  private readonly glanceTo = new THREE.Vector2();

  private wanted = 0;
  private progress = 0;
  private homeHour = 12;
  private shadowKey = "";
  private lastFrame = 0;
  private time = 20;
  private detail = 1;
  private ceiling = 1;
  private slowSum = 0;
  private slowCount = 0;

  constructor(private readonly options: SceneOptions) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.autoClear = false;
    const canvas = this.renderer.domElement;
    canvas.setAttribute("aria-hidden", "true");
    options.container.appendChild(canvas);

    const soup = buildCathedralSoup();
    this.pieces = soup.solid;
    this.footprints = soup.footprints;
    this.frontFor = createFrontMap(this.pieces);
    this.workshop.onSound = (sound) => {
      if (this.camera.position.distanceTo(this.workshop.root.position) < 34) options.onSound(sound);
    };
    this.world.add(ground(), woods(), this.walls, this.workshop.root, this.graves, this.rooks.root);

    const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.gBuffer = new THREE.WebGLRenderTarget(4, 4, nearest);
    this.gBuffer.depthTexture = new THREE.DepthTexture(4, 4, THREE.FloatType);
    const shadowSize = Math.min(this.touch ? 2048 : 3072, this.renderer.capabilities.maxTextureSize);
    this.shadowMap = new THREE.WebGLRenderTarget(shadowSize, shadowSize, nearest);
    this.shadowMap.depthTexture = new THREE.DepthTexture(shadowSize, shadowSize, THREE.FloatType);
    this.haze = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.lit = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });

    const uniforms = {
      tF: { value: this.haze.texture },
      tG: { value: this.gBuffer.texture },
      tD: { value: this.gBuffer.depthTexture },
      tS: { value: this.shadowMap.depthTexture },
      inv: { value: new THREE.Matrix4() },
      vp: { value: new THREE.Matrix4() },
      svp: { value: new THREE.Matrix4() },
      cam: { value: new THREE.Vector3() },
      sun: { value: this.sun },
      lamp: { value: new THREE.Vector3() },
      uMan: { value: new THREE.Vector3() },
      uTrail: { value: new THREE.Vector2(0, 190) },
      uAfar: { value: 0 },
      uT: { value: 0 },
      uFront: buildFront,
      uSunI: { value: 1.75 },
      uAmb: { value: 1.25 },
      uSky: { value: 1 },
      uLanI: { value: 1 },
      uSnow: { value: 1 },
      uNight: { value: 0 },
    };
    const pass = (fragmentShader: string, u: Record<string, THREE.IUniform>, depthWrite: boolean) =>
      new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: QUAD_VERT,
        fragmentShader,
        depthTest: depthWrite,
        depthWrite,
        depthFunc: THREE.AlwaysDepth,
      });
    this.light = pass(LIGHT_FRAG, uniforms, true);
    this.print = pass(PRINT_FRAG, { tH: { value: this.lit.texture }, uT: uniforms.uT, px: { value: new THREE.Vector2() } }, false);
    const quad = new THREE.PlaneGeometry(2, 2);
    const scene = (m: THREE.Material) => new THREE.Scene().add(new THREE.Mesh(quad, m)) as THREE.Scene;
    this.lightScene = scene(this.light);
    this.hazeScene = scene(pass(HAZE_FRAG, uniforms, false));
    this.printScene = scene(this.print);

    this.falling = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uT: uniforms.uT, uC: { value: new THREE.Vector3() }, uH: { value: 600 },
        uSpeed: { value: 1 }, uSize: { value: 0.05 }, uTone: { value: 1.2 }, uAlpha: { value: 0.55 },
      },
      vertexShader: FALL_VERT,
      fragmentShader: FALL_FRAG,
    });
    const flakes = Float32Array.from({ length: FALLING.winter.count * 3 }, () => Math.random());
    this.fallingPoints = new THREE.Points(
      new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(flakes, 3)),
      this.falling,
    );
    this.fallingPoints.frustumCulled = false;
    this.overlay.add(this.fallingPoints, this.workshop.particles);

    this.bindInput(canvas);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(options.container);
    this.resize();
    this.setStones(1, 6_000_000, 2026);
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  setStones(count: number, target: number, year: number): void {
    const front = this.frontFor(count / target);
    if (Math.floor(front) !== Math.floor(buildFront.value) || !this.walls.children.length) this.raise(front);
    buildFront.value = front;
    const z = workAt(front);
    this.workshop.root.position.z = z;
    (this.light.uniforms.uTrail!.value as THREE.Vector2).x = z + 7;
    this.workshop.setCount(count);
    const person = masonAt(year);
    this.workshop.mason.setPerson(person.age, person.beard);
    this.buildGraves(gravesAt(year).length);
    this.shadowKey = "";
  }

  hoist(): void {
    this.workshop.hoist();
  }

  get phase(): string {
    return this.workshop.phase;
  }

  /** How far through the shot the visitor has scrolled, 0 to 1. The camera follows after. */
  scrollTo(progress: number): void {
    this.wanted = progress;
  }

  /** The visitor's own hour and season: the season throughout, the hour at the end. */
  setHome(hour: number, season: Season): void {
    this.homeHour = hour;
    const fall = FALLING[season];
    this.light.uniforms.uSnow!.value = fall.snow;
    this.fallingPoints.geometry.setDrawRange(0, fall.count);
    this.falling.uniforms.uSpeed!.value = fall.speed;
    this.falling.uniforms.uSize!.value = fall.size;
    this.falling.uniforms.uTone!.value = fall.tone;
    this.falling.uniforms.uAlpha!.value = fall.alpha;
    this.shadowKey = "";
  }

  private setLight(hour: number): void {
    const home = THREE.MathUtils.smoothstep(this.progress, HOME_FROM, 0.985);
    // The staged day changes its light but not its shadows, which are costly to redraw;
    // the turn to the visitor's own hour moves them in a few steps.
    const staged = { ...daylightAt(hour), sunDir: STAGED_SUN };
    const light = blendDaylight(staged, daylightAt(this.homeHour), Math.round(home * 12) / 12);
    const u = this.light.uniforms;
    this.sun.set(...light.sunDir);
    u.uSunI!.value = light.sun;
    u.uAmb!.value = light.ambient;
    u.uSky!.value = light.sky;
    u.uLanI!.value = light.lantern;
    u.uNight!.value = light.night;
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** Builds what has been begun, in z-bands so off-screen parts are culled. */
  private raise(front: number): void {
    this.walls.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.walls.clear();
    const bands = new Map<number, number[]>();
    this.pieces.forEach((piece, i) => {
      if (!begun(piece, front)) return;
      const band = Math.floor(piece[2]! / CHUNK);
      const list = bands.get(band);
      if (list) list.push(i);
      else bands.set(band, [i]);
    });
    let triangles = 0;
    for (const band of bands.values()) {
      const vertices = band.reduce((n, i) => n + this.pieces[i]!.length / 3, 0);
      const position = new Float32Array(vertices * 3);
      const plan = new Float32Array(vertices * 4);
      const turn = new Float32Array(vertices * 3);
      let v = 0;
      for (const i of band) {
        const piece = this.pieces[i]!;
        const foot = this.footprints[i]!;
        position.set(piece, v * 3);
        for (const end = v + piece.length / 3; v < end; v++) {
          plan.set(foot.slice(0, 4), v * 4);
          turn.set(foot.slice(4), v * 3);
        }
      }
      triangles += vertices / 3;
      const geometry = new THREE.BufferGeometry()
        .setAttribute("position", new THREE.BufferAttribute(position, 3))
        .setAttribute("aPlan", new THREE.BufferAttribute(plan, 4))
        .setAttribute("aTurn", new THREE.BufferAttribute(turn, 3));
      geometry.computeVertexNormals();
      wallMaterials.forEach((m, order) => {
        const part = new THREE.Mesh(geometry, m);
        part.renderOrder = order * 2 - 1;
        this.walls.add(part);
      });
    }
    this.walls.add(strayStone(front));
    this.options.container.dataset.triangles = String(triangles);
  }

  private buildGraves(dead: number): void {
    if (this.graves.children.length && this.graves.userData.count === dead) return;
    this.graves.userData.count = dead;
    for (const child of this.graves.children) (child as THREE.Mesh).geometry.dispose();
    this.graves.clear();
    for (let i = 0; i < dead; i++) {
      const z = GRAVE_Z - i * 2.6;
      const lean = ((i % 3) - 1) * 0.06;
      const stone = mesh(this.graves, headstone(i), KIND.STONE, [GRAVE_X, -0.12, z], [lean, Math.PI / 2, 0]);
      stone.rotation.z = lean * 0.5;
      const mound = mesh(this.graves, new THREE.SphereGeometry(1, 24, 12), KIND.GROUND, [GRAVE_X + 1.35, -0.06, z]);
      mound.scale.set(1.15, 0.24, 0.55);
    }
    // one plot is already marked out
    const open = GRAVE_Z - dead * 2.6;
    for (const [dx, dz] of [[0.2, -0.5], [0.2, 0.5], [2.3, -0.5], [2.3, 0.5]] as const) {
      mesh(this.graves, new THREE.CylinderGeometry(0.03, 0.04, 0.6, 6), KIND.WOOD, [GRAVE_X + dx, 0.25, open + dz]);
    }
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    window.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "touch") this.glanceTo.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
    });
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.options.onContextLost();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.shadowKey = "";
      this.options.onContextRestored();
    });
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.options.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    const ratio = this.renderer.getPixelRatio();
    const budget = this.touch ? 1.1e6 : 2.2e6;
    const scale = Math.min(ratio * 1.3, Math.sqrt(budget / (w * h))) * this.detail;
    const width = Math.floor(w * scale);
    const height = Math.floor(h * scale);
    this.gBuffer.setSize(width, height);
    this.lit.setSize(width, height);
    this.haze.setSize(Math.ceil(width / 3), Math.ceil(height / 3));
    (this.print.uniforms.px!.value as THREE.Vector2).set(1 / (w * ratio), 1 / (h * ratio));
    this.falling.uniforms.uH!.value = height;
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 74 : 56;
    this.camera.updateProjectionMatrix();
  }

  private adapt(interval: number, target: number): void {
    this.slowSum += Math.min(interval, 100);
    if (++this.slowCount < 18) return;
    const average = this.slowSum / this.slowCount;
    this.slowSum = this.slowCount = 0;
    let next = this.detail;
    if (average > target * 1.3) {
      next = Math.max(0.55, this.detail * 0.85);
      this.ceiling = next * 1.08;
    } else if (average < target * 1.08) {
      next = Math.min(1, this.ceiling, this.detail * 1.06);
    }
    if (Math.abs(next - this.detail) > 0.02) {
      this.detail = next;
      this.resize();
    }
  }

  private advance(dt: number): void {
    const before = this.progress;
    const gap = this.wanted - before;
    this.progress = this.still || Math.abs(gap) < 1e-5 ? this.wanted : before + gap * (1 - Math.exp(-dt * 3.4));
    if (before < HOIST_AT && this.progress >= HOIST_AT) this.workshop.hoist();
    if (this.progress !== before) this.options.onProgress(this.progress);
    this.glance.lerp(this.glanceTo, 1 - Math.exp(-dt * 2.5));
  }

  private placeCamera(): void {
    const c = this.camera;
    const { eye, at, hour } = shotAt(this.progress, this.workshop.root.position.z);
    c.position.copy(eye);
    c.lookAt(at);
    if (!this.still) {
      // hand-held, and turning a little towards the pointer
      c.rotateY(-this.glance.x * 0.07 + Math.sin(this.time * 0.23) * 0.004);
      c.rotateX(-this.glance.y * 0.04 + Math.sin(this.time * 0.31) * 0.003);
    }
    c.updateMatrixWorld();
    this.setLight(hour);
  }

  private renderShadow(): void {
    const eye = this.camera.position;
    const wide = eye.y > 20 || eye.z > 95;
    const half = wide ? 230 : 120;
    const ahead = this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(wide ? 90 : 55).add(eye);
    const snap = (v: number) => Math.round(v / 16) * 16;
    const centre = wide ? new THREE.Vector3(0, 30, -20) : new THREE.Vector3(snap(ahead.x), 30, snap(ahead.z));
    const key = `${wide}:${centre.x}:${centre.z}:${buildFront.value}:${this.sun.toArray().map((v) => v.toFixed(4))}`;
    if (key === this.shadowKey) return;
    this.shadowKey = key;
    Object.assign(this.sunCamera, { left: -half, right: half, top: half, bottom: -half });
    this.sunCamera.updateProjectionMatrix();
    this.sunCamera.position.copy(centre).addScaledVector(this.sun, 700);
    this.sunCamera.lookAt(centre);
    this.sunCamera.updateMatrixWorld();
    (this.light.uniforms.svp!.value as THREE.Matrix4).multiplyMatrices(
      this.sunCamera.projectionMatrix,
      this.sunCamera.matrixWorldInverse,
    );
    const moving = [...this.workshop.moving, this.rooks.root];
    const shown = moving.map((o) => o.visible);
    moving.forEach((o) => (o.visible = false));
    this.renderer.setRenderTarget(this.shadowMap);
    this.renderer.clear();
    this.renderer.render(this.world, this.sunCamera);
    moving.forEach((o, i) => (o.visible = shown[i]!));
  }

  private frame(now: number): void {
    // Full rate only while the camera is travelling; otherwise 30 fps is plenty.
    const active = Math.abs(this.wanted - this.progress) > 1e-4;
    const target = active ? 1000 / 60 : this.still ? 1000 / 12 : 1000 / 30;
    const interval = this.lastFrame ? now - this.lastFrame : target;
    if (interval < target - 4) return;
    this.lastFrame = now;
    const dt = Math.max(0, Math.min(0.1, interval / 1000));
    if (!this.still) this.time += dt;
    this.adapt(interval, target);

    this.advance(Math.min(0.5, interval / 1000));
    this.rooks.update(this.time);
    this.workshop.update(dt);
    this.placeCamera();
    this.renderShadow();

    const u = this.light.uniforms;
    const origin = this.workshop.root.position;
    (u.lamp!.value as THREE.Vector3).copy(this.workshop.lantern).add(origin);
    (u.uMan!.value as THREE.Vector3).copy(this.workshop.mason.root.position).add(origin);
    (u.cam!.value as THREE.Vector3).copy(this.camera.position);
    (u.inv!.value as THREE.Matrix4).multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse);
    (u.vp!.value as THREE.Matrix4).multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const off = Math.hypot(this.camera.position.x, this.camera.position.y, Math.max(this.camera.position.z, 0));
    u.uAfar!.value = THREE.MathUtils.smoothstep(off, 60, 190);
    u.uT!.value = this.time;
    (this.falling.uniforms.uC!.value as THREE.Vector3).copy(this.camera.position).y += 8;

    const r = this.renderer;
    r.setRenderTarget(this.gBuffer);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.world, this.camera);
    r.setRenderTarget(this.haze);
    r.render(this.hazeScene, this.quadCamera);
    r.setRenderTarget(this.lit);
    r.clear();
    r.render(this.lightScene, this.quadCamera);
    r.render(this.overlay, this.camera);
    r.setRenderTarget(null);
    r.render(this.printScene, this.quadCamera);
    this.options.container.dataset.ready = "true";
  }
}

/** Three plain shapes of headstone, cut from the same quarry. */
function headstone(i: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const w = 0.36;
  const h = 0.95 - (i % 3) * 0.12;
  shape.moveTo(-w, 0);
  shape.lineTo(w, 0);
  shape.lineTo(w, h);
  if (i % 3 === 0) {
    shape.quadraticCurveTo(w * 0.95, h + 0.3, 0, h + 0.52);
    shape.quadraticCurveTo(-w * 0.95, h + 0.3, -w, h);
  } else if (i % 3 === 1) {
    shape.absarc(0, h, w, 0, Math.PI, false);
  } else {
    shape.lineTo(w * 0.55, h + 0.02);
    shape.absarc(0, h + 0.02, w * 0.55, 0, Math.PI, false);
    shape.lineTo(-w, h);
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 }).translate(0, 0, -0.06);
}
