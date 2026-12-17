import * as THREE from "three";

export interface StoneMaterialHandle {
  material: THREE.MeshStandardMaterial;
  setNow: (serverSeconds: number) => void;
}

/**
 * Per-face 2D world-space procedural limestone shader (§3.2):
 * - 2-octave 2D value noise on dominant face axes (cheaper than tri-planar, zero UV seams)
 * - 1 micro-pitting sample (scale 18.0); skips normal perturbation on mobile
 * - Vertical weathering toward #8E8677 near pier bases & undersides
 * - ±6% per-instance aJitter
 * - Distance-faded recessed mortar shading (#4A463E) to prevent subpixel shimmer
 * - Fresh-stone exponential cooling exp(-max(0, uNow - aPlacedAt) / 3.2)
 */
export function createProceduralStoneMaterial(isMobile: boolean): StoneMaterialHandle {
  const uniforms = {
    uNow: { value: Date.now() / 1000 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.02,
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
          vec3 colWeather = vec3(0.557, 0.525, 0.467);   // #8E8677 weathered shadow
          vec3 colFresh = vec3(0.839, 0.808, 0.745);     // #D6CEBE fresh-cut highlight
          vec3 colMortar = vec3(0.290, 0.275, 0.243);    // #4A463E mortar seam

          // Per-face 2D world-space 2-octave value noise + micro-pitting (scale 18.0)
          vec2 fuv = faceWorldUV(vWorldPos, vWorldNorm);
          float oct1 = valueNoise2D(fuv * 1.6);
          float oct2 = valueNoise2D(fuv * 3.8);
          float microPit = valueNoise2D(fuv * 18.0);
          float grain = ((oct1 * 0.65 + oct2 * 0.35) - 0.5) * 0.09 + (microPit - 0.5) * 0.055;

          // Vertical weathering: damp lower pier courses & soot-darkened undersides
          float baseDamp = 1.0 - smoothstep(0.0, 2.8, vCourseY);
          float underside = smoothstep(-0.1, -0.7, vWorldNorm.y);
          float streaks = valueNoise2D(vec2(fuv.x * 3.2, vWorldPos.y * 0.45));
          float weatherAmt = clamp(baseDamp * 0.56 + underside * 0.46 + streaks * 0.2, 0.0, 0.84);

          vec3 stoneCol = mix(colBase, colWeather, weatherAmt);

          // Per-instance ±6% tonal variation
          stoneCol *= (1.0 + (vJitter - 0.5) * 0.12 + grain);

          // Distance-faded recessed mortar rim along block edges (prevents subpixel shimmer at >25m)
          float camDist = length(cameraPosition - vWorldPos);
          float mortarFade = 1.0 - smoothstep(14.0, 34.0, camDist);
          vec3 edgeDist = vec3(0.5) - abs(vLocalPos);
          float minEdge = min(min(edgeDist.x, edgeDist.y), edgeDist.z);
          float mortarMask = (1.0 - smoothstep(0.015, 0.045, minEdge)) * mortarFade * 0.42;
          stoneCol = mix(stoneCol, colMortar, mortarMask);

          // Fresh-stone exponential cooling exp(-max(0, uNow - aPlacedAt) / 3.2)
          float cool = exp(-max(0.0, uNow - vPlacedAt) / 3.2);
          stoneCol = mix(stoneCol, colFresh, cool);

          diffuseColor.rgb *= stoneCol;`,
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          #ifndef CANTENARY_MOBILE
            vec2 puv = faceWorldUV(vWorldPos, vWorldNorm) * 18.0;
            float p0 = valueNoise2D(puv);
            float px = valueNoise2D(puv + vec2(0.15, 0.0)) - p0;
            float py = valueNoise2D(puv + vec2(0.0, 0.15)) - p0;
            normal = normalize(normal + vec3(px, py, 0.0) * 0.08);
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
    isMobile ? "cantenary-stone-v1.1-mobile" : "cantenary-stone-v1.1-desktop";

  return {
    material,
    setNow(serverSeconds: number) {
      uniforms.uNow.value = serverSeconds;
    },
  };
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
