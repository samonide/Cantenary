import * as THREE from "three";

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

          // Per-face 2D world-space 2-octave value noise + horizontal chisel striations + micro-pitting (scale 18.0)
          vec2 fuv = faceWorldUV(vWorldPos, vWorldNorm);
          float oct1 = valueNoise2D(fuv * 1.9);
          float oct2 = valueNoise2D(fuv * 4.8);
          float chisel = valueNoise2D(vec2(fuv.x * 2.2, fuv.y * 12.0));
          float microPit = valueNoise2D(fuv * 18.0);
          float grain = ((oct1 * 0.65 + oct2 * 0.35) - 0.5) * 0.18
                      + ((chisel * 0.6 + microPit * 0.4) - 0.5) * 0.11;

          // Vertical weathering streaks, damp pier base, & soot-darkened undersides
          float baseDamp = 1.0 - smoothstep(0.0, 2.9, vCourseY);
          float underside = smoothstep(-0.08, -0.65, vWorldNorm.y);
          float rainStreaks = smoothstep(0.32, 0.78, valueNoise2D(vec2(fuv.x * 4.2, vWorldPos.y * 0.55)));
          float weatherAmt = clamp(baseDamp * 0.52 + underside * 0.48 + rainStreaks * 0.32, 0.0, 0.86);

          vec3 stoneCol = mix(colBase, colWeather, weatherAmt);

          // Per-instance ±9% tonal variation so adjacent dressed blocks read individually
          stoneCol *= (1.0 + (vJitter - 0.5) * 0.18 + grain);

          // Distance-faded dressed edge chamfer/AO (#5C564D within 0.025m) & recessed #4A463E mortar seam
          float camDist = length(cameraPosition - vWorldPos);
          float mortarFade = 1.0 - smoothstep(14.0, 36.0, camDist);
          vec3 edgeDist = vec3(0.5) - abs(vLocalPos);
          float minEdge = min(min(edgeDist.x, edgeDist.y), edgeDist.z);
          float chip = (microPit - 0.5) * 0.018;
          vec3 colChamfer = vec3(0.361, 0.337, 0.302); // #5C564D dressed arris chamfer/AO
          float chamferMask = (1.0 - smoothstep(0.022, 0.085 + chip, minEdge)) * mortarFade * 0.18;
          stoneCol = mix(stoneCol, colChamfer, chamferMask);
          float mortarMask = (1.0 - smoothstep(0.008, 0.032 + chip, minEdge)) * mortarFade * 0.72;
          stoneCol = mix(stoneCol, colMortar, mortarMask);

          // Fresh-stone exponential cooling exp(-max(0, uNow - aPlacedAt) / 3.2)
          float cool = exp(-max(0.0, uNow - vPlacedAt) / 3.2);
          stoneCol = mix(stoneCol, colFresh, cool);

          diffuseColor.rgb *= stoneCol;`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          float roughOct2 = valueNoise2D(faceWorldUV(vWorldPos, vWorldNorm) * 4.8);
          roughnessFactor = clamp(0.82 + (roughOct2 - 0.5) * 0.18, 0.78, 0.98);`,
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          #ifndef CANTENARY_MOBILE
            vec2 puv = faceWorldUV(vWorldPos, vWorldNorm) * 18.0;
            float p0 = valueNoise2D(puv);
            float px = valueNoise2D(puv + vec2(0.18, 0.0)) - p0;
            float py = valueNoise2D(puv + vec2(0.0, 0.18)) - p0;
            normal = normalize(normal + vec3(px, py, 0.0) * 0.22);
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
    isMobile ? "cantenary-stone-v1.3-mobile" : "cantenary-stone-v1.3-desktop";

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
        float grain = tNoise(vec2(vTimberWp.x * 16.0 + vTimberWp.z * 16.0, vTimberWp.y * 2.4));
        float knots = tNoise(vec2(vTimberWp.x * 4.5, vTimberWp.y * 4.5 + vTimberWp.z * 4.5));
        float shade = 0.78 + grain * 0.28 + (knots - 0.5) * 0.14;
        diffuseColor.rgb *= shade;`,
      );
  };

  material.customProgramCacheKey = () => "cantenary-timber-v1";
  return material;
}

/**
 * Dark-inked (#1B1E24) mason silhouette material with a warm #E8C48E Fresnel rim
 * catching the sunlit side so the 1.75m human figure reads crisply against lit limestone.
 */
export function createMasonSilhouetteMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0x1b1e24,
    roughness: 0.75,
    metalness: 0.0,
  });

  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      vec3 viewDir = normalize(vViewPosition);
      float fresnel = pow(1.0 - max(dot(normalize(normal), viewDir), 0.0), 2.8);
      totalEmissiveRadiance += vec3(0.91, 0.77, 0.56) * fresnel * 0.48;`,
    );
  };

  material.customProgramCacheKey = () => "cantenary-mason-rim-v2";
  return material;
}

/**
 * Sky dome shader blending zenith #0B0E14 into horizon mist #141820.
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
        gl_FragColor = vec4(mix(horizon, zenith, pow(h, 0.7)), 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}
