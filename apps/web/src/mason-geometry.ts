import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

function limbSegment(
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  rBottom: number,
  rTop: number,
  radialSegments = 12,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(rTop, rBottom, len, radialSegments);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize(),
  );
  const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
  const mat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(mat);
  return geo;
}

/**
 * Builds an articulated 1.75m standing human mason silhouette as a single merged
 * BufferGeometry (1 draw call): split legs with boots, tapered torso, shoulders,
 * distinct neck + oval head, right arm angled at hip, left arm reaching out to
 * steady the 2.0m graduated surveyor's rod.
 */
export function createArticulatedMasonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Split legs & boots in natural standing stance (clear gap between legs)
  parts.push(limbSegment(new THREE.Vector3(-0.12, 0.05, 0.02), new THREE.Vector3(-0.11, 0.46, 0.0), 0.052, 0.062));
  parts.push(limbSegment(new THREE.Vector3(-0.11, 0.46, 0.0), new THREE.Vector3(-0.09, 0.88, 0.0), 0.064, 0.082));
  parts.push(limbSegment(new THREE.Vector3(0.12, 0.05, -0.02), new THREE.Vector3(0.11, 0.46, 0.0), 0.052, 0.062));
  parts.push(limbSegment(new THREE.Vector3(0.11, 0.46, 0.0), new THREE.Vector3(0.09, 0.88, 0.0), 0.064, 0.082));
  for (const kx of [-0.11, 0.11]) {
    const knee = new THREE.SphereGeometry(0.062, 10, 8);
    knee.translate(kx, 0.46, 0);
    parts.push(knee);
  }

  // Boots
  const leftBoot = new THREE.BoxGeometry(0.11, 0.08, 0.22);
  leftBoot.translate(-0.12, 0.04, 0.06);
  parts.push(leftBoot);
  const rightBoot = new THREE.BoxGeometry(0.11, 0.08, 0.22);
  rightBoot.translate(0.12, 0.04, 0.03);
  parts.push(rightBoot);

  // Pelvis / hips & tapered tunic torso
  const hips = new THREE.CylinderGeometry(0.145, 0.165, 0.16, 14);
  hips.scale(1.15, 1, 0.72);
  hips.translate(0, 0.91, 0);
  parts.push(hips);

  const torso = new THREE.CylinderGeometry(0.19, 0.14, 0.44, 14);
  torso.scale(1.15, 1, 0.68);
  torso.translate(0, 1.2, 0);
  parts.push(torso);

  // Rounded shoulders
  for (const sx of [-0.21, 0.21]) {
    const sh = new THREE.SphereGeometry(0.072, 12, 8);
    sh.translate(sx, 1.38, 0);
    parts.push(sh);
  }

  // Distinct neck (prevents floating ball-on-post read)
  parts.push(limbSegment(new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(0, 1.52, 0.01), 0.062, 0.056, 12));

  // Sculpted oval head (top at exact 1.75m) + subtle mason's cap
  const head = new THREE.SphereGeometry(0.112, 14, 10);
  head.scale(0.92, 1.08, 0.98);
  head.translate(0, 1.628, 0.01);
  parts.push(head);

  const cap = new THREE.CylinderGeometry(0.11, 0.115, 0.04, 14);
  cap.translate(0, 1.71, 0.01);
  parts.push(cap);

  // Right arm (x < 0): bent naturally with hand resting near hip
  parts.push(limbSegment(new THREE.Vector3(-0.21, 1.38, 0), new THREE.Vector3(-0.32, 1.12, 0.02), 0.045, 0.054));
  parts.push(limbSegment(new THREE.Vector3(-0.32, 1.12, 0.02), new THREE.Vector3(-0.22, 0.93, 0.06), 0.038, 0.045));

  // Left arm (x > 0): reaching outward to hold/steady the 2.0m graduated surveyor's rod
  parts.push(limbSegment(new THREE.Vector3(0.21, 1.38, 0), new THREE.Vector3(0.35, 1.19, 0.03), 0.045, 0.054));
  parts.push(limbSegment(new THREE.Vector3(0.35, 1.19, 0.03), new THREE.Vector3(0.47, 1.2, 0.04), 0.036, 0.044));

  // Normalize all parts to non-indexed with position + normal so mergeGeometries succeeds cleanly
  const normalized = parts.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    nonIdx.deleteAttribute("uv");
    if (!nonIdx.getAttribute("normal")) nonIdx.computeVertexNormals();
    return nonIdx;
  });

  // Preserve each primitive's smooth analytical normals across non-indexed merge
  // (recomputing normals after toNonIndexed() would flatten curved limbs and kill the Fresnel rim)
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error("Failed to merge articulated mason geometry");
  }
  return merged;
}
