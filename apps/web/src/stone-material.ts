import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface StoneMaterialHandle {
  material: THREE.MeshStandardMaterial;
  setNow: (serverSeconds: number) => void;
}

/**
 * Per-face 2D world-space procedural limestone shader (§3.2):
 * - 2-octave 2D value noise + horizontal chisel tool marks + micro-pitting (scale 18.0)
 * - Vertical rain/soot weathering toward #8E8677/#6E675A near pier bases & undersides
 * - ±9% per-instance aJitter tonal variation + distance-faded #4A463E mortar recess & edge chip
 * - Desktop normal perturbation from micro-pitting (skipped on mobile)
 * - Fresh-stone exponential cooling exp(-max(0, uNow - aPlacedAt) / 3.2)
 */
export function createProceduralStoneMaterial(isMobile: boolean): StoneMaterialHandle {
  const uniforms = {
    uNow: { value: Date.now() / 1000 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.01,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNow = uniforms.uNow;

    const mobileDefine = isMobile ? "#define CANTENARY_MOBILE 1\n" : "";

    shader.vertexShader =
      mobileDefine +
      shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          attribute float aJitter;
          attribute float aPlacedAt;
          attribute float aCourseY;
          varying float vJitter;
          varying float vPlacedAt;
          varying float vCourseY;
          varying vec3 vWorldPos;
          varying vec3 vWorldNorm;
          varying vec3 vLocalPos;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vJitter = aJitter;
          vPlacedAt = aPlacedAt;
          vCourseY = aCourseY;
          vLocalPos = position;
          vec4 stoneWp = vec4(transformed, 1.0);
          vec3 stoneWn = objectNormal;
          #ifdef USE_INSTANCING
            stoneWp = instanceMatrix * stoneWp;
            stoneWn = mat3(instanceMatrix) * stoneWn;
          #endif
          stoneWp = modelMatrix * stoneWp;
          vWorldPos = stoneWp.xyz;
          vWorldNorm = normalize(mat3(modelMatrix) * stoneWn);`,
        );

    shader.fragmentShader =
      mobileDefine +
      shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform float uNow;
          varying float vJitter;
          varying float vPlacedAt;
          varying float vCourseY;
          varying vec3 vWorldPos;
          varying vec3 vWorldNorm;
          varying vec3 vLocalPos;

          float hash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }

          float valueNoise2D(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = hash21(i);
            float b = hash21(i + vec2(1.0, 0.0));
            float c = hash21(i + vec2(0.0, 1.0));
            float d = hash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          vec2 faceWorldUV(vec3 wp, vec3 wn) {
            vec3 an = abs(wn);
            if (an.x >= an.y && an.x >= an.z) return wp.zy;
            if (an.y >= an.x && an.y >= an.z) return wp.xz;
            return wp.xy;
          }`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          vec3 colBase = vec3(0.722, 0.690, 0.627);      // #B8B0A0 limestone base
          vec3 colWeather = vec3(0.490, 0.458, 0.405);   // deeper weathered shadow / soot
          vec3 colFresh = vec3(0.839, 0.808, 0.745);     // #D6CEBE fresh-cut highlight
          vec3 colMortar = vec3(0.240, 0.225, 0.198);    // recessed #4A463E mortar seam

          // Block-scale per-face 2D world-space noise + horizontal chisel striations + fine micro-pitting
          vec2 fuv = faceWorldUV(vWorldPos, vWorldNorm);
          float oct1 = valueNoise2D(fuv * 4.5);
          float oct2 = valueNoise2D(fuv * 12.0);
          float chisel = valueNoise2D(vec2(fuv.x * 4.0, fuv.y * 28.0));
          float microPit = valueNoise2D(fuv * 45.0);
          float grain = ((oct1 * 0.65 + oct2 * 0.35) - 0.5) * 0.28
                      + ((chisel * 0.6 + microPit * 0.4) - 0.5) * 0.22;

          // Vertical weathering streaks, damp pier base, & soot-darkened undersides
          float baseDamp = 1.0 - smoothstep(0.0, 2.9, vCourseY);
          float underside = 1.0 - smoothstep(-0.65, -0.08, vWorldNorm.y);
          float rainStreaks = smoothstep(0.28, 0.76, valueNoise2D(vec2(fuv.x * 7.5, vWorldPos.y * 1.1)));
          float weatherAmt = clamp(baseDamp * 0.56 + underside * 0.50 + rainStreaks * 0.38, 0.0, 0.88);

          vec3 stoneCol = mix(colBase, colWeather, weatherAmt);

          // Per-instance ±10% tonal variation so adjacent dressed blocks read individually
          stoneCol *= (1.0 + (vJitter - 0.5) * 0.20 + grain);

          // Distance-faded dressed edge chamfer/AO (#5C564D) & deeper recessed #4A463E mortar seam
          float camDist = length(cameraPosition - vWorldPos);
          float mortarFade = 1.0 - smoothstep(14.0, 38.0, camDist);
          vec3 edgeDist = vec3(0.5) - abs(vLocalPos);
          float minEdge = min(min(edgeDist.x, edgeDist.y), edgeDist.z);
          float chip = (microPit - 0.5) * 0.024;
          vec3 colChamfer = vec3(0.361, 0.337, 0.302); // #5C564D dressed arris chamfer/AO
          float chamferMask = (1.0 - smoothstep(0.024, 0.095 + chip, minEdge)) * mortarFade * 0.26;
          stoneCol = mix(stoneCol, colChamfer, chamferMask);
          float mortarMask = (1.0 - smoothstep(0.010, 0.038 + chip, minEdge)) * mortarFade * 0.82;
          stoneCol = mix(stoneCol, colMortar, mortarMask);

          // Fresh-stone exponential cooling exp(-max(0, uNow - aPlacedAt) / 3.2)
          float cool = exp(-max(0.0, uNow - vPlacedAt) / 3.2);
          stoneCol = mix(stoneCol, colFresh, cool);

          diffuseColor.rgb *= stoneCol;`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          float roughOct2 = valueNoise2D(faceWorldUV(vWorldPos, vWorldNorm) * 12.0);
          roughnessFactor = clamp(0.82 + (roughOct2 - 0.5) * 0.18, 0.78, 0.98);`,
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          #ifndef CANTENARY_MOBILE
            vec2 puv = faceWorldUV(vWorldPos, vWorldNorm);
            float p0 = valueNoise2D(puv * 36.0);
            float px = valueNoise2D(puv * 36.0 + vec2(0.22, 0.0)) - p0;
            float py = valueNoise2D(puv * 36.0 + vec2(0.0, 0.22)) - p0;
            float c0 = valueNoise2D(vec2(puv.x * 4.0, puv.y * 28.0));
            float cy = valueNoise2D(vec2(puv.x * 4.0, puv.y * 28.0 + 0.28)) - c0;
            normal = normalize(normal + vec3(px * 0.34, (py + cy * 0.75) * 0.38, 0.0));
          #endif`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          float freshCool = exp(-max(0.0, uNow - vPlacedAt) / 3.2);
          totalEmissiveRadiance += vec3(0.910, 0.769, 0.557) * freshCool * 0.24;`,
        );
  };

  material.customProgramCacheKey = () =>
    isMobile ? "cantenary-stone-v1.4-mobile" : "cantenary-stone-v1.4-desktop";

  return {
    material,
    setNow(serverSeconds: number) {
      uniforms.uNow.value = serverSeconds;
    },
  };
}

/**
 * Rough weathered medieval timber material with procedural wood grain darkening so
 * larch/oak poles & plank catwalks stay matte brown (#6B5340/#8A6A4F) under warm light
 * instead of turning saturated orange.
 */
export function createTimberMaterial(roughness = 0.95): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness,
    metalness: 0.0,
  });

  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vTimberWp;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec4 twp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          twp = instanceMatrix * twp;
        #endif
        vTimberWp = (modelMatrix * twp).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vTimberWp;
        float tHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }
        float tNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x),
            mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float grainA = tNoise(vec2(vTimberWp.x * 34.0 + vTimberWp.z * 34.0, vTimberWp.y * 4.5));
        float grainB = tNoise(vec2(vTimberWp.x * 12.0 + vTimberWp.y * 32.0, vTimberWp.z * 5.0));
        float knots = tNoise(vec2(vTimberWp.x * 7.0, vTimberWp.y * 7.0 + vTimberWp.z * 7.0));
        float fibers = mix(grainA, grainB, 0.45);
        float shade = 0.68 + fibers * 0.48 + (knots - 0.5) * 0.24;
        diffuseColor.rgb *= shade;`,
      );
  };

  material.customProgramCacheKey = () => "cantenary-timber-v2";
  return material;
}

/**
 * Procedural dressed-limestone shader for static architectural stone boxes
 * (doorway jambs, threshold step, lintel, Bay 04 backdrop wall) so they share
 * the same block-scale chisel striations, weathering, and arris chamfer instead
 * of reading as flat beige boxes.
 */
export function createStaticStoneMaterial(isMobile: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.01,
  });

  material.onBeforeCompile = (shader) => {
    const mobileDefine = isMobile ? "#define CANTENARY_MOBILE 1\n" : "";

    shader.vertexShader =
      mobileDefine +
      shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vStaticWp;
          varying vec3 vStaticWn;
          varying vec3 vStaticLp;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vStaticLp = position;
          vec4 swp = vec4(transformed, 1.0);
          vec3 swn = objectNormal;
          #ifdef USE_INSTANCING
            swp = instanceMatrix * swp;
            swn = mat3(instanceMatrix) * swn;
          #endif
          swp = modelMatrix * swp;
          vStaticWp = swp.xyz;
          vStaticWn = normalize(mat3(modelMatrix) * swn);`,
        );

    shader.fragmentShader =
      mobileDefine +
      shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vStaticWp;
          varying vec3 vStaticWn;
          varying vec3 vStaticLp;
          float sHash(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }
          float sNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x),
              mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x),
              f.y
            );
          }
          vec2 sFaceUV(vec3 wp, vec3 wn) {
            vec3 an = abs(wn);
            if (an.x >= an.y && an.x >= an.z) return wp.zy;
            if (an.y >= an.x && an.y >= an.z) return wp.xz;
            return wp.xy;
          }`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          vec2 fuv = sFaceUV(vStaticWp, vStaticWn);
          float o1 = sNoise(fuv * 4.5);
          float o2 = sNoise(fuv * 12.0);
          float ch = sNoise(vec2(fuv.x * 4.0, fuv.y * 28.0));
          float pit = sNoise(fuv * 45.0);
          float grain = ((o1 * 0.65 + o2 * 0.35) - 0.5) * 0.22
                      + ((ch * 0.6 + pit * 0.4) - 0.5) * 0.18;
          vec3 edgeD = vec3(0.5) - abs(vStaticLp);
          float mEdge = min(min(edgeD.x, edgeD.y), edgeD.z);
          float seam = (1.0 - smoothstep(0.008, 0.036, mEdge)) * 0.45;
          diffuseColor.rgb *= (2.95 + grain);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.22, 0.19), seam);`,
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          #ifndef CANTENARY_MOBILE
            vec2 puv = sFaceUV(vStaticWp, vStaticWn);
            float p0 = sNoise(puv * 34.0);
            float px = sNoise(puv * 34.0 + vec2(0.22, 0.0)) - p0;
            float py = sNoise(puv * 34.0 + vec2(0.0, 0.22)) - p0;
            normal = normalize(normal + vec3(px, py, 0.0) * 0.30);
          #endif`,
        );
  };

  material.customProgramCacheKey = () =>
    isMobile ? "cantenary-static-stone-v1-mobile" : "cantenary-static-stone-v1-desktop";
  return material;
}

/**
 * Dark-inked (#1B1E24) mason silhouette material with a warm #E8C48E Fresnel rim
 * catching the sunlit side so the 1.75m human figure reads crisply against lit limestone.
 */
export function createMasonSilhouetteMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0x0b0e13,
    roughness: 0.88,
    metalness: 0.0,
  });

  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      vec3 viewDir = normalize(vViewPosition);
      vec3 nView = normalize(normal);
      float ndv = max(dot(nView, viewDir), 0.0);
      // Warm #E8C48E grazing rim weighted toward the sunlit/upper side so head, shoulders,
      // arms, torso, and legs show an unmistakable warm edge highlight without washing out the dark core.
      float rimBand = 1.0 - smoothstep(0.22, 0.76, ndv);
      float sunBias = clamp(0.35 + max(nView.x, 0.0) * 0.72 + max(nView.y, 0.0) * 0.38, 0.30, 1.0);
      float fresnel = pow(rimBand, 1.15) * sunBias;
      // Linear sRGB #E8C48E = (0.807, 0.552, 0.270) boosted above the cream backdrop under ACESFilmic
      totalEmissiveRadiance += vec3(0.86, 0.59, 0.27) * fresnel * 2.85;`,
    );
  };

  material.customProgramCacheKey = () => "cantenary-mason-rim-v7";
  return material;
}

/**
 * Sky dome shader blending zenith #0B0E14 into horizon mist #141820 with a subtle
 * cool-indigo / dusk horizon band behind the choir wall (-Z).
 */
export function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(140, 20, 14);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 1.4, 0.0, 1.0);
        vec3 horizon = vec3(0.078, 0.094, 0.125); // #141820
        vec3 zenith = vec3(0.043, 0.055, 0.078);  // #0B0E14
        vec3 sky = mix(horizon, zenith, pow(h, 0.7));

        // Subtle cool-indigo & dusk band low on -Z behind the choir lancets
        float choirFacing = 1.0 - smoothstep(-0.92, -0.2, vDir.z);
        float lowBand = 1.0 - smoothstep(0.0, 0.42, abs(vDir.y - 0.08));
        vec3 duskIndigo = vec3(0.141, 0.196, 0.290); // #24324A
        vec3 duskSill = vec3(0.306, 0.263, 0.227);   // #4E433A
        float sillMix = 1.0 - smoothstep(0.0, 0.16, max(vDir.y, 0.0));
        vec3 choirGlow = mix(duskIndigo, duskSill, sillMix * 0.55);
        sky = mix(sky, choirGlow, choirFacing * lowBand * 0.52);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/**
 * Single merged draw call (3 recessed gothic lancet quads, 6 triangles) spanning
 * the openings between the far choir mullions at z = -1.05m.
 */
export function createLancetGlowMesh(): THREE.Mesh {
  const openings: Array<[number, number]> = [
    [-2.92, -1.38],
    [-0.82, 0.82],
    [1.38, 2.92],
  ];
  const minY = 4.2;
  const maxY = 14.6;
  const height = maxY - minY;
  const centerY = (minY + maxY) * 0.5;
  const parts: THREE.BufferGeometry[] = [];

  for (const [x0, x1] of openings) {
    const plane = new THREE.PlaneGeometry(x1 - x0, height, 1, 1);
    plane.translate((x0 + x1) * 0.5, centerY, -1.05);
    const nonIdx = plane.index ? plane.toNonIndexed() : plane;
    if (nonIdx !== plane) plane.dispose();
    parts.push(nonIdx);
  }

  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (!merged) {
    throw new Error("Failed to merge choir lancet glow quads");
  }

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vLancetUv;
      void main() {
        vLancetUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vLancetUv;
      void main() {
        // Vertical twilight gradient: #8E735B warm dusk sill -> #3A5078 cool slate-blue apex
        vec3 sillCol = vec3(0.557, 0.451, 0.357);
        vec3 upperCol = vec3(0.227, 0.314, 0.471);
        vec3 col = mix(sillCol, upperCol, smoothstep(0.0, 0.82, vLancetUv.y));
        // Soft gothic pointed-arch vignette near top & side mullions
        float horizFade = smoothstep(0.0, 0.14, vLancetUv.x) * (1.0 - smoothstep(0.86, 1.0, vLancetUv.x));
        float archTaper = 1.0 - smoothstep(0.68, 1.0, vLancetUv.y + abs(vLancetUv.x - 0.5) * 0.45);
        float alpha = 0.42 * horizFade * archTaper;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  return new THREE.Mesh(merged, mat);
}
