import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface StoneMaterialHandle {
  material: THREE.MeshStandardMaterial;
  setNow: (serverSeconds: number) => void;
}

/**
 * Builds a unit [-0.5..+0.5]^3 beveled ashlar block with 44 triangles:
 * - 6 inset face quads (12 tris)
 * - 12 chamfered edge quads (24 tris)
 * - 8 corner bevel triangles (8 tris)
 * Split non-indexed face normals keep flat ashlar faces crisp while catching
 * warm #E8C48E sun and cool #5B7399 sky highlights along every dressed chamfer.
 */
export function createBeveledAshlarGeometry(bevel = 0.045): THREE.BufferGeometry {
  const b = Math.min(0.24, Math.max(0.005, bevel));
  const h = 0.5;
  const k = 0.5 - b;

  const positions: number[] = [];
  const normals: number[] = [];

  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const centroid = new THREE.Vector3();

  type V3 = [number, number, number];

  const pushTri = (p0: V3, p1: V3, p2: V3) => {
    va.set(p0[0], p0[1], p0[2]);
    vb.set(p1[0], p1[1], p1[2]);
    vc.set(p2[0], p2[1], p2[2]);
    ab.subVectors(vb, va);
    ac.subVectors(vc, va);
    norm.crossVectors(ab, ac).normalize();
    centroid.copy(va).add(vb).add(vc).multiplyScalar(1 / 3);
    if (norm.dot(centroid) < 0) {
      // Flip winding so every face normal points strictly outward
      const tmp = vb.clone();
      vb.copy(vc);
      vc.copy(tmp);
      norm.negate();
    }
    positions.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z);
    normals.push(norm.x, norm.y, norm.z, norm.x, norm.y, norm.z, norm.x, norm.y, norm.z);
  };

  const pushQuad = (p0: V3, p1: V3, p2: V3, p3: V3) => {
    pushTri(p0, p1, p2);
    pushTri(p0, p2, p3);
  };

  // 6 inset faces (12 tris)
  pushQuad([h, -k, k], [h, -k, -k], [h, k, -k], [h, k, k]);
  pushQuad([-h, -k, -k], [-h, -k, k], [-h, k, k], [-h, k, -k]);
  pushQuad([-k, h, k], [k, h, k], [k, h, -k], [-k, h, -k]);
  pushQuad([-k, -h, -k], [k, -h, -k], [k, -h, k], [-k, -h, k]);
  pushQuad([-k, -k, h], [k, -k, h], [k, k, h], [-k, k, h]);
  pushQuad([k, -k, -h], [-k, -k, -h], [-k, k, -h], [k, k, -h]);

  // 12 chamfered edge quads (24 tris)
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      pushQuad([sx * h, sy * k, -k], [sx * h, sy * k, k], [sx * k, sy * h, k], [sx * k, sy * h, -k]);
    }
    for (const sz of [-1, 1] as const) {
      pushQuad([sx * h, -k, sz * k], [sx * h, k, sz * k], [sx * k, k, sz * h], [sx * k, -k, sz * h]);
    }
  }
  for (const sy of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      pushQuad([-k, sy * h, sz * k], [k, sy * h, sz * k], [k, sy * k, sz * h], [-k, sy * k, sz * h]);
    }
  }

  // 8 corner bevel triangles (8 tris)
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        pushTri([sx * h, sy * k, sz * k], [sx * k, sy * h, sz * k], [sx * k, sy * k, sz * h]);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/**
 * Per-face 2D world-space procedural limestone shader (§1.1):
 * - #B0A798 weathered limestone base, #A89F8F–#C6BDA9 (±10% aJitter + per-block roughness 0.65..0.96)
 * - 0.018m recessed #3E3A33 mortar seams & #5C564D chamfer AO distance-faded beyond 22m–44m
 * - Fresh-cut limestone #C8BFB0 with emissive boost capped at 0.04 so grain & bevels stay crisp
 */
export function createProceduralStoneMaterial(isMobile: boolean): StoneMaterialHandle {
  const uniforms = {
    uNow: { value: Date.now() / 1000 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.84,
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
          vec3 colBase = vec3(0.690, 0.655, 0.596);      // #B0A798 weathered limestone
          vec3 colWeather = vec3(0.470, 0.440, 0.390);   // deeper weathered shadow / soot
          vec3 colFresh = vec3(0.784, 0.749, 0.690);     // #C8BFB0 fresh-cut limestone
          vec3 colMortar = vec3(0.243, 0.227, 0.200);    // #3E3A33 recessed mortar seam

          // Block-scale per-face 2D world-space noise + horizontal chisel striations + micro-pitting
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
          float weatherAmt = clamp(baseDamp * 0.52 + underside * 0.46 + rainStreaks * 0.34, 0.0, 0.85);

          vec3 stoneCol = mix(colBase, colWeather, weatherAmt);

          // Blend fresh-cut limestone tint before grain & edge chamfer so descending stones retain full texture
          float cool = exp(-max(0.0, uNow - vPlacedAt) / 3.2);
          stoneCol = mix(stoneCol, colFresh, cool);

          // Per-instance ±10% tonal variation (#A89F8F - #C6BDA9) + chisel grain
          stoneCol *= (1.0 + (vJitter - 0.5) * 0.20 + grain);

          // Distance-faded (22m-44m) dressed edge chamfer AO (#5C564D) & 0.018m recessed #3E3A33 mortar seam
          float camDist = length(cameraPosition - vWorldPos);
          float mortarFade = 1.0 - smoothstep(22.0, 44.0, camDist);
          vec3 edgeDist = vec3(0.5) - abs(vLocalPos);
          float minEdge = min(min(edgeDist.x, edgeDist.y), edgeDist.z);
          float chip = (microPit - 0.5) * 0.020;
          vec3 colChamfer = vec3(0.361, 0.337, 0.302); // #5C564D dressed arris chamfer/AO
          float chamferMask = (1.0 - smoothstep(0.022, 0.088 + chip, minEdge)) * mortarFade * 0.24;
          stoneCol = mix(stoneCol, colChamfer, chamferMask);
          float mortarMask = (1.0 - smoothstep(0.008, 0.032 + chip, minEdge)) * mortarFade * 0.72;
          stoneCol = mix(stoneCol, colMortar, mortarMask);

          diffuseColor.rgb *= stoneCol;`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          float roughOct2 = valueNoise2D(faceWorldUV(vWorldPos, vWorldNorm) * 12.0);
          roughnessFactor = clamp(0.76 + (vJitter - 0.5) * 0.16 + (roughOct2 - 0.5) * 0.14, 0.65, 0.96);`,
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
          totalEmissiveRadiance += vec3(0.910, 0.769, 0.557) * freshCool * 0.04;`,
        );
  };

  material.customProgramCacheKey = () =>
    isMobile ? "cantenary-stone-v3.0-mobile" : "cantenary-stone-v3.0-desktop";

  return {
    material,
    setNow(serverSeconds: number) {
      uniforms.uNow.value = serverSeconds;
    },
  };
}

/**
 * Weathered gothic flagstone floor shader (§1.3, 0 extra draw calls):
 * - Staggered 1.2m x 0.85m limestone slabs with 0.02m recessed #2B2823 mortar seams
 * - Per-slab tonal variation (#4A463E-#5F594E) + subtle damp patches near pier bases
 * - Roughness modulated 0.45 (worn/damp centers) to 0.85 (rough edges/seams)
 */
export function createFlagstoneFloorMaterial(isMobile: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.75,
    metalness: 0.02,
  });

  material.onBeforeCompile = (shader) => {
    const mobileDefine = isMobile ? "#define CANTENARY_MOBILE 1\n" : "";

    shader.vertexShader =
      mobileDefine +
      shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vFloorWp;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vFloorWp = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
        );

    shader.fragmentShader =
      mobileDefine +
      shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vFloorWp;

          float fHash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }

          float fNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x),
              mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x),
              f.y
            );
          }`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          float slabW = 1.2;
          float slabD = 0.85;
          float row = floor(vFloorWp.z / slabD);
          float staggerX = vFloorWp.x + mod(row, 2.0) * (slabW * 0.5);
          float col = floor(staggerX / slabW);

          float lx = fract(staggerX / slabW) * slabW;
          float lz = fract(vFloorWp.z / slabD) * slabD;
          float edgeX = min(lx, slabW - lx);
          float edgeZ = min(lz, slabD - lz);
          float minSlabEdge = min(edgeX, edgeZ);

          float slabRand = fHash(vec2(col, row));
          float macroNoise = fNoise(vFloorWp.xz * 0.42);
          float grain = (fNoise(vFloorWp.xz * 4.2) - 0.5) * 0.14 + (fNoise(vFloorWp.xz * 14.0) - 0.5) * 0.10;

          vec3 colDarkSlab = vec3(0.290, 0.275, 0.243);  // #4A463E
          vec3 colLightSlab = vec3(0.373, 0.349, 0.306); // #5F594E
          vec3 colSeam = vec3(0.169, 0.157, 0.137);      // #2B2823

          vec3 slabCol = mix(colDarkSlab, colLightSlab, slabRand) * (1.0 + grain);

          // Subtle moisture puddles near pier bases (|x| ~ 4.8m)
          float nearPier = 1.0 - smoothstep(0.6, 2.6, abs(abs(vFloorWp.x) - 4.8));
          float dampMask = clamp(nearPier * smoothstep(0.52, 0.78, macroNoise), 0.0, 1.0);
          slabCol *= mix(1.0, 0.80, dampMask);

          float camDist = length(cameraPosition - vFloorWp);
          float seamFade = 1.0 - smoothstep(18.0, 46.0, camDist);
          float seamMask = (1.0 - smoothstep(0.008, 0.024, minSlabEdge)) * seamFade;
          slabCol = mix(slabCol, colSeam, seamMask * 0.88);

          diffuseColor.rgb *= slabCol;`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          float rRow = floor(vFloorWp.z / 0.85);
          float rStaggerX = vFloorWp.x + mod(rRow, 2.0) * 0.6;
          float rLx = fract(rStaggerX / 1.2) * 1.2;
          float rLz = fract(vFloorWp.z / 0.85) * 0.85;
          float rEdge = min(min(rLx, 1.2 - rLx), min(rLz, 0.85 - rLz));
          float edgeRough = 1.0 - smoothstep(0.015, 0.14, rEdge);
          float rMacro = fNoise(vFloorWp.xz * 0.42);
          float rNearPier = 1.0 - smoothstep(0.6, 2.6, abs(abs(vFloorWp.x) - 4.8));
          float rDamp = clamp(rNearPier * smoothstep(0.52, 0.78, rMacro), 0.0, 1.0);
          float centerWear = smoothstep(0.28, 0.75, fNoise(vFloorWp.xz * 1.6));
          float baseRough = mix(0.68, 0.50, centerWear);
          baseRough = mix(baseRough, 0.45, rDamp);
          roughnessFactor = clamp(mix(baseRough, 0.85, edgeRough), 0.45, 0.85);`,
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          #ifndef CANTENARY_MOBILE
            float n0 = fNoise(vFloorWp.xz * 12.0);
            float nx = fNoise(vFloorWp.xz * 12.0 + vec2(0.18, 0.0)) - n0;
            float nz = fNoise(vFloorWp.xz * 12.0 + vec2(0.0, 0.18)) - n0;
            normal = normalize(normal + vec3(nx, nz, 0.0) * 0.22);
          #endif`,
        );
  };

  material.customProgramCacheKey = () =>
    isMobile ? "cantenary-flagstone-v3.0-mobile" : "cantenary-flagstone-v3.0-desktop";
  return material;
}

/**
 * Rough weathered medieval timber material with procedural wood grain darkening and
 * vertexColors support so merged timber scaffolds, doors, trestles, and masts render in 1 DC.
 */
export function createTimberMaterial(roughness = 0.95): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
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

  material.customProgramCacheKey = () => "cantenary-timber-v3";
  return material;
}

/**
 * Procedural dressed-limestone shader for static architectural stone boxes
 * (North Aisle portal jambs/hood, pier mortar cores, trestle ashlar block, choir wall).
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
          diffuseColor.rgb *= (1.0 + grain);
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
    isMobile ? "cantenary-static-stone-v3-mobile" : "cantenary-static-stone-v3-desktop";
  return material;
}

/**
 * Grounded 3D medieval mason wool tunic material (#23262E) with soft 0.75 warm #E8C48E
 * Fresnel rim so limbs, boots, tunic, and cap sculpt naturally in directional light.
 */
export function createMasonSilhouetteMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0x23262e,
    roughness: 0.85,
    metalness: 0.0,
  });

  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      vec3 viewDir = normalize(vViewPosition);
      vec3 nView = normalize(normal);
      float ndv = max(dot(nView, viewDir), 0.0);
      float rimBand = 1.0 - smoothstep(0.22, 0.76, ndv);
      float sunBias = clamp(0.35 + max(nView.x, 0.0) * 0.65 + max(nView.y, 0.0) * 0.35, 0.30, 1.0);
      float fresnel = pow(rimBand, 1.25) * sunBias;
      totalEmissiveRadiance += vec3(0.86, 0.59, 0.27) * fresnel * 0.75;`,
    );
  };

  material.customProgramCacheKey = () => "cantenary-mason-wool-v3";
  return material;
}

/**
 * 3-stop twilight sky dome (#0A0E17 zenith -> #182030 mid-sky -> #2A2628 warm dusk horizon)
 * intensified gently behind the -Z choir lancets (§3).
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
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 horizon = vec3(0.165, 0.149, 0.157); // #2A2628 warm dusk horizon
        vec3 midSky = vec3(0.094, 0.125, 0.188);  // #182030 twilight slate
        vec3 zenith = vec3(0.039, 0.055, 0.090);  // #0A0E17 deep zenith

        vec3 sky = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
        sky = mix(sky, zenith, smoothstep(0.24, 0.85, h));

        // Gentle warm/indigo dusk bloom behind the -Z choir lancets
        float choirFacing = 1.0 - smoothstep(-0.92, -0.2, vDir.z);
        float lowBand = 1.0 - smoothstep(0.0, 0.44, abs(vDir.y - 0.08));
        vec3 duskIndigo = vec3(0.145, 0.200, 0.298);
        vec3 duskWarm = vec3(0.320, 0.265, 0.230);
        float sillMix = 1.0 - smoothstep(0.0, 0.16, max(vDir.y, 0.0));
        vec3 choirGlow = mix(duskIndigo, duskWarm, sillMix * 0.62);
        sky = mix(sky, choirGlow, choirFacing * lowBand * 0.56);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/**
 * Single merged draw call (12 triangles total on both desktop and mobile):
 * - 3 recessed gothic choir lancet panes at z = -1.05m (6 tris)
 * - 3 translucent slanting #E8C48E sunbeam light-shaft quads across Bays 2-4 (6 tris)
 */
export function createLancetAndShaftsMesh(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];

  const pushQuadGeo = (geo: THREE.BufferGeometry, isShaftVal: number) => {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    if (nonIdx !== geo) geo.dispose();
    const count = nonIdx.getAttribute("position").count;
    const isShaft = new Float32Array(count).fill(isShaftVal);
    nonIdx.setAttribute("aIsShaft", new THREE.BufferAttribute(isShaft, 1));
    parts.push(nonIdx);
  };

  // 1. Choir lancet twilight panes (3 quads = 6 tris)
  const openings: Array<[number, number]> = [
    [-2.92, -1.38],
    [-0.82, 0.82],
    [1.38, 2.92],
  ];
  const minY = 4.2;
  const maxY = 14.6;
  const height = maxY - minY;
  const centerY = (minY + maxY) * 0.5;
  for (const [x0, x1] of openings) {
    const plane = new THREE.PlaneGeometry(x1 - x0, height, 1, 1);
    plane.translate((x0 + x1) * 0.5, centerY, -1.05);
    pushQuadGeo(plane, 0.0);
  }

  // 2. Three slanting 18° clerestory sunbeam light-shaft quads across Bays 2-4 (6 tris)
  const shaftZPositions = [10.8, 18.0, 25.2];
  for (const sz of shaftZPositions) {
    const shaft = new THREE.PlaneGeometry(2.35, 13.5, 1, 1);
    // Tilt from upper North clerestory (-4.4, 12.6) down across the nave (+1.8, 0.4) at ~18°-24° slant
    shaft.rotateZ(-0.46);
    shaft.rotateY(0.18);
    shaft.translate(-1.1, 6.2, sz);
    pushQuadGeo(shaft, 1.0);
  }

  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (!merged) {
    throw new Error("Failed to merge choir lancet and sunbeam shaft quads");
  }

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float aIsShaft;
      varying vec2 vLancetUv;
      varying float vIsShaft;
      void main() {
        vLancetUv = uv;
        vIsShaft = aIsShaft;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vLancetUv;
      varying float vIsShaft;
      void main() {
        if (vIsShaft > 0.5) {
          // Soft translucent #E8C48E clerestory light-shaft fading cleanly at edges & floor
          float edgeX = sin(clamp(vLancetUv.x, 0.0, 1.0) * 3.14159265);
          float edgeY = smoothstep(0.0, 0.28, vLancetUv.y) * (1.0 - smoothstep(0.76, 1.0, vLancetUv.y));
          float beam = pow(max(edgeX, 0.0), 1.55) * edgeY;
          vec3 beamCol = vec3(0.910, 0.769, 0.557); // #E8C48E
          gl_FragColor = vec4(beamCol, beam * 0.11);
          return;
        }
        // Choir lancet vertical twilight gradient: #8E735B warm dusk sill -> #3A5078 cool slate-blue apex
        vec3 sillCol = vec3(0.557, 0.451, 0.357);
        vec3 upperCol = vec3(0.227, 0.314, 0.471);
        vec3 col = mix(sillCol, upperCol, smoothstep(0.0, 0.82, vLancetUv.y));
        float horizFade = smoothstep(0.0, 0.14, vLancetUv.x) * (1.0 - smoothstep(0.86, 1.0, vLancetUv.x));
        float archTaper = 1.0 - smoothstep(0.68, 1.0, vLancetUv.y + abs(vLancetUv.x - 0.5) * 0.45);
        float alpha = 0.44 * horizFade * archTaper;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  return new THREE.Mesh(merged, mat);
}
