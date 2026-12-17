import * as THREE from "three";

export interface StoneMaterialHandle {
  material: THREE.MeshStandardMaterial;
  setNow: (seconds: number) => void;
}

/**
 * Cheap procedural limestone shader injected into MeshStandardMaterial so it
 * retains Three.js soft shadows, directional sunbeam, hemisphere fill, point
 * lantern lighting, and exponential distance fog without external textures.
 */
export function createProceduralStoneMaterial(): StoneMaterialHandle {
  const uniforms = {
    uNow: { value: 0 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.02,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNow = uniforms.uNow;

    shader.vertexShader = shader.vertexShader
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
        varying vec3 vWorldNorm;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vJitter = aJitter;
        vPlacedAt = aPlacedAt;
        vCourseY = aCourseY;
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

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uNow;
        varying float vJitter;
        varying float vPlacedAt;
        varying float vCourseY;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;

        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float valueNoise3D(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
          float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
          float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
          float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
          float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
          float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
          float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
          float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
          float nx00 = mix(n000, n100, f.x);
          float nx10 = mix(n010, n110, f.x);
          float nx01 = mix(n001, n101, f.x);
          float nx11 = mix(n011, n111, f.x);
          float nxy0 = mix(nx00, nx10, f.y);
          float nxy1 = mix(nx01, nx11, f.y);
          return mix(nxy0, nxy1, f.z);
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec3 colBase = vec3(0.722, 0.690, 0.627);      // #B8B0A0 limestone base
        vec3 colWeather = vec3(0.557, 0.525, 0.467);   // #8E8677 weathered shadow
        vec3 colFresh = vec3(0.839, 0.808, 0.745);     // #D6CEBE fresh-cut highlight

        // 3D world-space stone grain & micro-pitting (zero UV seams)
        float coarse = valueNoise3D(vWorldPos * 1.75);
        float microPit = valueNoise3D(vWorldPos * 18.0);
        float grain = (coarse - 0.5) * 0.08 + (microPit - 0.5) * 0.055;

        // Vertical weathering: damp lower pier courses & soot-darkened undersides
        float baseDamp = 1.0 - smoothstep(0.0, 2.8, vCourseY);
        float underside = smoothstep(-0.1, -0.7, vWorldNorm.y);
        float streaks = valueNoise3D(vec3(vWorldPos.x * 3.5, vWorldPos.y * 0.45, vWorldPos.z * 3.5));
        float weatherAmt = clamp(baseDamp * 0.58 + underside * 0.48 + streaks * 0.22, 0.0, 0.85);

        vec3 stoneCol = mix(colBase, colWeather, weatherAmt);

        // Per-instance ±6% tonal variation so adjacent ashlar blocks read individually
        float jitterShift = (vJitter - 0.5) * 0.12;
        stoneCol *= (1.0 + jitterShift + grain);

        // Fresh-cut 8.0s cooling window
        float coolT = clamp((uNow - vPlacedAt) / 8.0, 0.0, 1.0);
        stoneCol = mix(colFresh, stoneCol, coolT);

        diffuseColor.rgb *= stoneCol;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float freshRim = 1.0 - clamp((uNow - vPlacedAt) / 8.0, 0.0, 1.0);
        totalEmissiveRadiance += vec3(0.910, 0.769, 0.557) * freshRim * freshRim * 0.22;`,
      );
  };

  material.customProgramCacheKey = () => "cantenary-procedural-stone-v1";

  return {
    material,
    setNow(seconds: number) {
      uniforms.uNow.value = seconds;
    },
  };
}

/**
 * Sky dome shader blending zenith #0B0E14 into horizon mist #141820.
 */
export function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(140, 24, 16);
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
