/**
 * The renderer: G-buffer, cached sun shadow, third-resolution haze, light pass,
 * particles, then a film-print pass. Resolution adapts to what the machine can do.
 */
import * as THREE from "three";
import { gravesAt, masonAt, type Daylight, type Mason as Person, type Season } from "../chronicle.js";
import { createFrontMap } from "./build-front.js";
import { buildCathedralSoup } from "./cathedral.js";
import { KIND, block, buildFront, material, mesh } from "./parts.js";
import { FALL_FRAG, FALL_VERT, HAZE_FRAG, LIGHT_FRAG, PRINT_FRAG, QUAD_VERT } from "./shaders.js";
import { Workshop, type WorkshopSound } from "./workshop.js";

export type View = "walk" | "field" | "mason" | "graves";

export interface SceneOptions {
  container: HTMLElement;
  onSound: (sound: WorkshopSound) => void;
  onContextLost: () => void;
  onContextRestored: () => void;
}

const EYE = 1.75;
const GRAVE_X = 48;
const GRAVE_Z = 14;
const CHUNK = 64;

const FALLING: Record<Season, { snow: number; count: number; speed: number; size: number; tone: number; alpha: number }> = {
  winter: { snow: 1, count: 4000, speed: 1, size: 0.05, tone: 1.2, alpha: 0.55 },
  spring: { snow: 0.3, count: 350, speed: 0.6, size: 0.07, tone: 1.4, alpha: 0.8 },
  summer: { snow: 0, count: 900, speed: 0.06, size: 0.025, tone: 1.3, alpha: 0.4 },
  autumn: { snow: 0, count: 500, speed: 1.3, size: 0.11, tone: 0.03, alpha: 0.85 },
};

export class WinterScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.PerspectiveCamera(66, 1, 0.4, 2500);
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
  private readonly keys = new Set<string>();
  private readonly walker = new THREE.Vector3(2.5, EYE, 38);

  private view: View = "walk";
  private yaw = -0.03;
  private pitch = 0.2;
  private orbit = 0;
  private drifting = true;
  private stepping = false;
  private drag: { x: number; y: number } | null = null;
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
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "The unfinished cathedral. Drag to look, W A S D to walk.");
    options.container.appendChild(canvas);

    const soup = this.buildCathedral();
    this.frontFor = createFrontMap(soup);
    options.container.dataset.triangles = String(soup.reduce((n, piece) => n + piece.length / 9, 0));
    this.workshop.onSound = (sound) => {
      if (this.view === "mason" || sound === "set") options.onSound(sound);
    };
    this.world.add(this.workshop.root, this.graves);

    const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.gBuffer = new THREE.WebGLRenderTarget(4, 4, nearest);
    this.gBuffer.depthTexture = new THREE.DepthTexture(4, 4, THREE.FloatType);
    const shadowSize = Math.min(this.touch ? 2048 : 4096, this.renderer.capabilities.maxTextureSize);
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
    buildFront.value = this.frontFor(count / target);
    // The mason works where the walls are currently rising.
    const z = -Math.min(370, Math.max(16, buildFront.value * 0.7));
    this.workshop.root.position.z = z;
    this.workshop.setCount(count);
    const person = masonAt(year);
    this.workshop.mason.setPerson(person.age, person.beard);
    this.buildGraves(gravesAt(year));
    this.shadowKey = "";
  }

  hoist(): void {
    this.workshop.hoist();
  }

  get phase(): string {
    return this.workshop.phase;
  }

  get metresIn(): number {
    return Math.max(0, Math.round(-this.walker.z));
  }

  setView(view: View): void {
    this.view = view;
    this.orbit = 0;
    if (view === "walk") this.drifting = true;
    this.renderer.domElement.focus({ preventScroll: true });
  }

  setStepping(stepping: boolean): void {
    this.stepping = stepping;
    this.drifting = false;
  }

  setSky(light: Daylight, season: Season): void {
    const u = this.light.uniforms;
    this.sun.set(...light.sunDir);
    u.uSunI!.value = light.sun;
    u.uAmb!.value = light.ambient;
    u.uSky!.value = light.sky;
    u.uLanI!.value = light.lantern;
    u.uNight!.value = light.night;
    const fall = FALLING[season];
    u.uSnow!.value = fall.snow;
    this.fallingPoints.geometry.setDrawRange(0, fall.count);
    this.falling.uniforms.uSpeed!.value = fall.speed;
    this.falling.uniforms.uSize!.value = fall.size;
    this.falling.uniforms.uTone!.value = fall.tone * (1 - 0.6 * light.night);
    this.falling.uniforms.uAlpha!.value = fall.alpha;
    this.shadowKey = "";
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** Builds the cathedral in z-bands so off-screen parts are culled. */
  private buildCathedral(): Float32Array[] {
    const { solid } = buildCathedralSoup();
    const bands = new Map<number, Float32Array[]>();
    for (const piece of solid) {
      const band = Math.floor(piece[2]! / CHUNK);
      const list = bands.get(band);
      if (list) list.push(piece);
      else bands.set(band, [piece]);
    }
    for (const pieces of bands.values()) {
      const merged = new Float32Array(pieces.reduce((n, p) => n + p.length, 0));
      let offset = 0;
      for (const p of pieces) {
        merged.set(p, offset);
        offset += p.length;
      }
      const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(merged, 3));
      geometry.computeVertexNormals();
      this.world.add(new THREE.Mesh(geometry, material(KIND.CATHEDRAL)));
    }
    this.world.add(new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), material(KIND.GROUND)));
    return solid;
  }

  private buildGraves(dead: readonly Person[]): void {
    if (this.graves.children.length && this.graves.userData.count === dead.length) return;
    this.graves.userData.count = dead.length;
    for (const child of this.graves.children) (child as THREE.Mesh).geometry.dispose();
    this.graves.clear();
    dead.forEach((_, i) => {
      const z = GRAVE_Z - i * 2.4;
      const lean = ((i % 3) - 1) * 0.07;
      mesh(this.graves, block(0.2, 1.15, 0.8, 0.07), KIND.STONE, [GRAVE_X, 0.52, z], [lean, 0, lean * 0.6]);
      mesh(this.graves, new THREE.SphereGeometry(1, 16, 8), KIND.STONE, [GRAVE_X + 1.1, 0, z]).scale.set(0.95, 0.2, 0.45);
    });
    // one plot is already marked out
    const open = GRAVE_Z - dead.length * 2.4;
    for (const [dx, dz] of [[0.2, -0.45], [0.2, 0.45], [2, -0.45], [2, 0.45]] as const) {
      mesh(this.graves, new THREE.CylinderGeometry(0.035, 0.045, 0.45, 6), KIND.WOOD, [GRAVE_X + dx, 0.22, open + dz]);
    }
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    canvas.addEventListener("pointerdown", (e) => {
      this.drag = { x: e.clientX, y: e.clientY };
      this.drifting = false;
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      this.drag = { x: e.clientX, y: e.clientY };
      if (this.view === "walk") {
        this.yaw += dx * 0.0035;
        this.pitch = Math.max(-0.6, Math.min(1.4, this.pitch + dy * 0.0035));
      } else {
        this.orbit -= dx * 0.004;
      }
    });
    const release = () => (this.drag = null);
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    window.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (["w", "a", "s", "d", "shift"].includes(key) || key.startsWith("arrow")) {
        this.keys.add(key);
        this.drifting = false;
        if (key.startsWith("arrow")) e.preventDefault();
      }
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => this.keys.clear());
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
    const budget = this.touch ? 1.8e6 : 3.6e6;
    const scale = Math.min(ratio * 1.6, Math.sqrt(budget / (w * h))) * this.detail;
    const width = Math.floor(w * scale);
    const height = Math.floor(h * scale);
    this.gBuffer.setSize(width, height);
    this.lit.setSize(width, height);
    this.haze.setSize(Math.ceil(width / 3), Math.ceil(height / 3));
    (this.print.uniforms.px!.value as THREE.Vector2).set(1 / (w * ratio), 1 / (h * ratio));
    this.falling.uniforms.uH!.value = height;
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 80 : 66;
    this.camera.updateProjectionMatrix();
  }

  private adapt(interval: number, target: number): void {
    this.slowSum += Math.min(interval, 100);
    if (++this.slowCount < 40) return;
    const average = this.slowSum / this.slowCount;
    this.slowSum = this.slowCount = 0;
    let next = this.detail;
    if (average > target * 1.3) {
      next = Math.max(0.5, this.detail * 0.85);
      this.ceiling = next * 1.08;
    } else if (average < target * 1.08) {
      next = Math.min(1, this.ceiling, this.detail * 1.06);
    }
    if (Math.abs(next - this.detail) > 0.02) {
      this.detail = next;
      this.resize();
    }
  }

  private moveWalker(dt: number): void {
    const k = this.keys;
    let forward = 0;
    let side = 0;
    if (k.has("w") || k.has("arrowup") || this.stepping) forward += 1;
    if (k.has("s") || k.has("arrowdown")) forward -= 1;
    if (k.has("a")) side -= 1;
    if (k.has("d")) side += 1;
    if (k.has("arrowleft")) this.yaw += dt * 1.4;
    if (k.has("arrowright")) this.yaw -= dt * 1.4;
    const speed = (k.has("shift") ? 24 : 6) * dt;
    if (this.drifting && !this.still && this.walker.z > this.workshop.root.position.z + 11) this.walker.z -= 1.3 * dt;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    this.walker.x = Math.max(-90, Math.min(90, this.walker.x + (fx * forward - fz * side) * speed));
    this.walker.z = Math.max(-450, Math.min(90, this.walker.z + (fz * forward + fx * side) * speed));
  }

  private placeCamera(): void {
    const c = this.camera;
    const z = this.workshop.root.position.z;
    const drift = this.still ? 0 : Math.sin(this.time * 0.05);
    const narrow = c.aspect < 1;
    if (this.view === "walk") {
      c.position.copy(this.walker);
      c.position.y = EYE + (this.still ? 0 : Math.sin(this.walker.z * 3.4) * 0.03);
      c.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    } else if (this.view === "field") {
      const a = 0.55 + this.orbit + drift * 0.05;
      const r = narrow ? 230 : 150;
      c.position.set(Math.sin(a) * r, 8, -25 + Math.cos(a) * r);
      c.lookAt(0, 24, -35);
    } else if (this.view === "mason") {
      // close on the work; draw back and look up as the mason crosses to the crane
      const mx = this.workshop.mason.root.position.x;
      const away = THREE.MathUtils.smoothstep(mx, -5, 2.5);
      const a = 0.16 + this.orbit + drift * 0.08;
      const r = THREE.MathUtils.lerp(narrow ? 6 : 3.9, narrow ? 10 : 7, away);
      const x = THREE.MathUtils.lerp(mx + 0.55, -0.4, away);
      c.position.set(x + Math.sin(a) * r, 1.7, z + 0.4 + Math.cos(a) * r);
      c.lookAt(x, THREE.MathUtils.lerp(1.2, 2.2, away), z + 0.2);
    } else {
      const row = GRAVE_Z - Math.min(3, Number(this.graves.userData.count ?? 0)) * 1.2;
      const a = this.orbit * 0.4 + drift * 0.03;
      const r = narrow ? 15 : 10;
      c.position.set(GRAVE_X + Math.cos(a) * r, 1.8, row + Math.sin(a) * r + 4);
      c.lookAt(GRAVE_X - 4, 2.4, row - 2);
    }
    c.updateMatrixWorld();
  }

  private renderShadow(): void {
    const afar = this.view === "field";
    const z = this.workshop.root.position.z;
    const cz = afar ? -100 : this.view === "walk" ? Math.round((this.walker.z - 70) / 12) * 12 : Math.round(z / 12) * 12;
    const half = afar ? 260 : 150;
    const key = `${this.view}:${cz}:${buildFront.value}`;
    if (key === this.shadowKey) return;
    this.shadowKey = key;
    const centre = new THREE.Vector3(this.view === "graves" ? GRAVE_X : 0, 50, cz);
    Object.assign(this.sunCamera, { left: -half, right: half, top: half, bottom: -half });
    this.sunCamera.updateProjectionMatrix();
    this.sunCamera.position.copy(centre).addScaledVector(this.sun, 700);
    this.sunCamera.lookAt(centre);
    this.sunCamera.updateMatrixWorld();
    (this.light.uniforms.svp!.value as THREE.Matrix4).multiplyMatrices(
      this.sunCamera.projectionMatrix,
      this.sunCamera.matrixWorldInverse,
    );
    const shown = this.workshop.moving.map((o) => o.visible);
    this.workshop.moving.forEach((o) => (o.visible = false));
    this.renderer.setRenderTarget(this.shadowMap);
    this.renderer.clear();
    this.renderer.render(this.world, this.sunCamera);
    this.workshop.moving.forEach((o, i) => (o.visible = shown[i]!));
  }

  private frame(now: number): void {
    // Full rate only while the visitor is moving; otherwise 30 fps is plenty.
    const active = this.drag !== null || this.keys.size > 0 || this.stepping;
    const target = active ? 1000 / 60 : this.still ? 1000 / 12 : 1000 / 30;
    const interval = this.lastFrame ? now - this.lastFrame : target;
    if (interval < target - 4) return;
    this.lastFrame = now;
    const dt = Math.max(0, Math.min(0.1, interval / 1000));
    if (!this.still) this.time += dt;
    this.adapt(interval, target);

    this.moveWalker(dt);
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
    u.uAfar!.value = this.view === "field" ? 1 : 0;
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
