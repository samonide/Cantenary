/**
 * The renderer: G-buffer, cached sun shadow, third-resolution haze, light pass,
 * particles, then a film-print pass. Resolution adapts to what the machine can do.
 */
import * as THREE from "three";
import { blendDaylight, daylightAt, gravesAt, masonAt, type Season } from "../chronicle.js";
import { createFrontMap, layOrder } from "./build-front.js";
import { buildCathedralSoup, type Footprint } from "./cathedral.js";
import { shotAt } from "./journey.js";
import { Rooks, ground, strayStone, woods } from "./land.js";
import { KIND, buildFront, mesh, wallMaterials } from "./parts.js";
import { FALL_FRAG, FALL_VERT, HAZE_FRAG, LIGHT_FRAG, PRINT_FRAG, QUAD_VERT, RESOLVE_FRAG } from "./shaders.js";
import { BAY, type Site } from "./site.js";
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

/** Where the walls run out and work goes on, metres down the nave. */
export const workAt = (front: number) => -Math.min(370, Math.max(16, front * 0.72));
/** Points of the turn to the wall, as the light pass wants them. */
const WAY_POINTS = 18;
const ORNAMENT = 3.2;
/** Pieces with their first course laid. Small carved ones and thin bars are set whole, or not at all. */
export const begun = (piece: Float32Array, front: number): boolean => {
  let low = Infinity, high = -Infinity, x = 0, z = 0;
  let [west, east, north, south] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < piece.length; i += 3) {
    x += piece[i]! / (piece.length / 3);
    z += piece[i + 2]! / (piece.length / 3);
    west = Math.min(west, piece[i]!);
    east = Math.max(east, piece[i]!);
    north = Math.min(north, piece[i + 2]!);
    south = Math.max(south, piece[i + 2]!);
    low = Math.min(low, piece[i + 1]!);
    high = Math.max(high, piece[i + 1]!);
  }
  const bar = Math.max(east - west, south - north) < 0.9;
  if (bar || (low > 2 && high - low < ORNAMENT)) return layOrder(x, high + 1.4, z) * 1.22 < front;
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
  private readonly resolved: THREE.WebGLRenderTarget[];
  private readonly resolveScene: THREE.Scene;
  private readonly resolve: THREE.ShaderMaterial;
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

  /** Where the shot is centred. It glides over when a new stone goes somewhere else. */
  private readonly centre: Site = { side: 1, x: 15, z: -40, rise: 0 };
  private count = 0;
  private wanted = 0;
  private progress = 0;
  private homeHour = 12;
  private frames = 0;
  private portrait = false;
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
      if (this.camera.position.distanceTo(this.workshop.mason.root.position) < 34) options.onSound(sound);
    };
    this.world.add(ground(), woods(), this.walls, this.workshop.root, this.graves, this.rooks.root);

    const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.gBuffer = new THREE.WebGLRenderTarget(4, 4, nearest);
    this.gBuffer.depthTexture = new THREE.DepthTexture(4, 4, THREE.FloatType);
    const shadowSize = Math.min(this.touch ? 2048 : 3072, this.renderer.capabilities.maxTextureSize);
    this.shadowMap = new THREE.WebGLRenderTarget(shadowSize, shadowSize, nearest);
    this.shadowMap.depthTexture = new THREE.DepthTexture(shadowSize, shadowSize, THREE.FloatType);
    this.haze = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.lit = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.resolved = [0, 1].map(
      () =>
        new THREE.WebGLRenderTarget(4, 4, {
          type: THREE.HalfFloatType,
          depthBuffer: false,
          generateMipmaps: true,
          minFilter: THREE.LinearMipmapLinearFilter,
        }),
    );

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
      uSeed: { value: new THREE.Vector2() },
      uLoad: { value: new THREE.Vector3() },
      uTrail: { value: new THREE.Vector2(0, 190) },
      uWay: { value: Array.from({ length: WAY_POINTS }, () => new THREE.Vector3()) },
      uReach: { value: 0 },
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
    this.print = pass(PRINT_FRAG, { tH: { value: null }, uT: uniforms.uT, px: { value: new THREE.Vector2() } }, false);
    this.resolve = pass(
      RESOLVE_FRAG,
      {
        tNew: { value: this.lit.texture },
        tOld: { value: null },
        tG: uniforms.tG,
        tD: uniforms.tD,
        inv: uniforms.inv,
        uWas: { value: new THREE.Matrix4() },
        uTexel: { value: new THREE.Vector2() },
        uJitter: { value: new THREE.Vector2() },
        uFresh: { value: 1 },
      },
      false,
    );
    const quad = new THREE.PlaneGeometry(2, 2);
    const scene = (m: THREE.Material) => new THREE.Scene().add(new THREE.Mesh(quad, m)) as THREE.Scene;
    this.lightScene = scene(this.light);
    this.hazeScene = scene(pass(HAZE_FRAG, uniforms, false));
    this.printScene = scene(this.print);
    this.resolveScene = scene(this.resolve);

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
    this.overlay.add(this.fallingPoints);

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
    if (count !== this.count) {
      this.count = count;
      this.workshop.setDay(count, workAt(front));
      const turn = this.workshop.way.points.slice(-WAY_POINTS);
      (this.light.uniforms.uWay!.value as THREE.Vector3[]).forEach((p, i) => p.copy(turn[i]!));
    }
    const person = masonAt(year);
    this.workshop.mason.setPerson(person.age, person.beard);
    this.buildGraves(gravesAt(year).length);
    this.shadowKey = "";
  }

  /** The visitor tapped on the picture. */
  call(): void {
    this.workshop.call();
    this.rooks.startle();
  }

  /** Which side of the nave today's stone is on: -1 left, 1 right. */
  get side(): number {
    return this.workshop.site.side;
  }

  /** Whether a ramp or the next column takes up the foot of the picture. */
  get crowded(): boolean {
    const { z, rise } = this.workshop.site;
    return rise > 0 || z + (Math.floor(-z / BAY) + 0.5) * BAY > 1;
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
    this.workshop.setWinter(season === "winter");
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
      const rise = new Float32Array(vertices * 2);
      let v = 0;
      for (const i of band) {
        const piece = this.pieces[i]!;
        const foot = this.footprints[i]!;
        position.set(piece, v * 3);
        let low = Infinity;
        let high = -Infinity;
        for (let y = 1; y < piece.length; y += 3) {
          low = Math.min(low, piece[y]!);
          high = Math.max(high, piece[y]!);
        }
        for (const end = v + piece.length / 3; v < end; v++) {
          plan.set(foot.slice(0, 4), v * 4);
          turn.set(foot.slice(4), v * 3);
          rise.set([low, high], v * 2);
        }
      }
      triangles += vertices / 3;
      const geometry = new THREE.BufferGeometry()
        .setAttribute("position", new THREE.BufferAttribute(position, 3))
        .setAttribute("aPlan", new THREE.BufferAttribute(plan, 4))
        .setAttribute("aTurn", new THREE.BufferAttribute(turn, 3))
        .setAttribute("aRise", new THREE.BufferAttribute(rise, 2));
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
    this.resolved.forEach((target) => target.setSize(Math.floor(w * ratio), Math.floor(h * ratio)));
    (this.resolve.uniforms.uTexel!.value as THREE.Vector2).set(1 / width, 1 / height);
    (this.print.uniforms.px!.value as THREE.Vector2).set(1 / (w * ratio), 1 / (h * ratio));
    this.falling.uniforms.uH!.value = height;
    this.camera.aspect = w / h;
    this.portrait = w < h;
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
    const near = this.progress > 0.44 && this.progress < 0.86;
    const glide = near ? 1 - Math.exp(-dt * 0.8) : 1;
    for (const key of ["side", "x", "z", "rise"] as const) {
      this.centre[key] += (this.workshop.site[key] - this.centre[key]) * glide;
    }
    this.workshop.visitor.copy(this.camera.position);
    this.workshop.follow(this.progress);
    if (this.progress !== before) this.options.onProgress(this.progress);
    this.glance.lerp(this.glanceTo, 1 - Math.exp(-dt * 2.5));
  }

  private placeCamera(): void {
    const c = this.camera;
    const { eye, at, hour, fov } = shotAt(this.progress, this.centre);
    c.position.copy(eye);
    c.lookAt(at);
    if (!this.still) {
      // hand-held, and turning a little towards the pointer
      c.rotateY(-this.glance.x * 0.07 + Math.sin(this.time * 0.23) * 0.004);
      c.rotateX(-this.glance.y * 0.04 + Math.sin(this.time * 0.31) * 0.003);
    }
    c.fov = this.portrait ? fov + 20 : fov;
    c.updateProjectionMatrix();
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
    const { lantern, mason, sledge, way, reached } = this.workshop;
    (u.lamp!.value as THREE.Vector3).copy(lantern);
    (u.uMan!.value as THREE.Vector3).copy(mason.root.position);
    (u.uLoad!.value as THREE.Vector3).set(sledge.position.x, sledge.rotation.y, sledge.position.z);
    // tracks: down the trodden line as far as the sledge has come, then round to the wall
    (u.uTrail!.value as THREE.Vector2).x = way.at(Math.min(reached, way.turnsAt)).z;
    u.uReach!.value = reached;
    (u.cam!.value as THREE.Vector3).copy(this.camera.position);
    const straight = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    // each frame looks through a slightly different part of every pixel
    this.frames++;
    const jx = (halton(this.frames % 16, 2) - 0.5) / this.lit.width;
    const jy = (halton(this.frames % 16, 3) - 0.5) / this.lit.height;
    this.camera.projectionMatrix.elements[8]! -= jx * 2;
    this.camera.projectionMatrix.elements[9]! -= jy * 2;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    (u.uSeed!.value as THREE.Vector2).set((this.frames % 16) * 17, (this.frames % 16) * 31);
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
    const [old, fresh] = this.frames % 2 ? this.resolved : [...this.resolved].reverse();
    const v = this.resolve.uniforms;
    v.tOld!.value = old!.texture;
    (v.uJitter!.value as THREE.Vector2).set(jx, jy);
    r.setRenderTarget(fresh!);
    r.render(this.resolveScene, this.quadCamera);
    (v.uWas!.value as THREE.Matrix4).copy(straight);
    v.uFresh!.value = 0;
    this.print.uniforms.tH!.value = fresh!.texture;
    r.setRenderTarget(null);
    r.render(this.printScene, this.quadCamera);
    this.options.container.dataset.ready = "true";
  }
}

/** Low-discrepancy points for the jitter. */
function halton(index: number, base: number): number {
  let result = 0;
  let f = 1;
  for (let i = index + 1; i > 0; i = Math.floor(i / base)) {
    f /= base;
    result += f * (i % base);
  }
  return result;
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
