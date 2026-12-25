/** Small building blocks for the hand-made props: each mesh carries a surface "kind". */
import * as THREE from "three";
import { GBUFFER_FRAG, GBUFFER_VERT, WALL_FRAG, WALL_VERT } from "./shaders.js";

/** Surface kinds written to the G-buffer alpha and read back by the light pass. */
export const KIND = {
  GLOW: 0.04,
  CLOTH: 0.12,
  WOOD: 0.24,
  TREE: 0.3,
  LINEN: 0.36,
  GROUND: 0.5,
  SNOW: 0.65,
  /** Stone on the move, so without texture fixed in space. */
  LOAD: 0.905,
  STONE: 0.93,
  CATHEDRAL: 1,
} as const;

export const buildFront: { value: number } = { value: 20 };
const materials = new Map<number, THREE.ShaderMaterial>();

export function material(kind: number): THREE.ShaderMaterial {
  let found = materials.get(kind);
  if (!found) {
    found = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uKind: { value: kind } },
      vertexShader: GBUFFER_VERT,
      fragmentShader: GBUFFER_FRAG,
    });
    materials.set(kind, found);
  }
  return found;
}

/**
 * The cathedral's walls take two passes: near faces, which are cheap and hide most of the rest,
 * then far faces, through which the open tops are found.
 */
export const wallMaterials = [THREE.FrontSide, THREE.BackSide].map(
  (side) =>
    new THREE.ShaderMaterial({
      side,
      defines: side === THREE.FrontSide ? { NEAR_FACES: 1 } : {},
      uniforms: { uFront: buildFront, uKind: { value: KIND.CATHEDRAL } },
      vertexShader: WALL_VERT,
      fragmentShader: WALL_FRAG,
    }),
);

export type Point = [number, number, number];

export function mesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  kind: number,
  position: Point = [0, 0, 0],
  rotation: Point = [0, 0, 0],
): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material(kind));
  m.position.set(...position);
  m.rotation.set(...rotation);
  parent.add(m);
  return m;
}

export function group(parent: THREE.Object3D, position: Point = [0, 0, 0]): THREE.Group {
  const g = new THREE.Group();
  g.position.set(...position);
  parent.add(g);
  return g;
}

const UP = new THREE.Vector3(0, 1, 0);

/** A round timber, rope or rod between two points. */
export function beam(parent: THREE.Object3D, a: Point, b: Point, radius: number, kind: number = KIND.WOOD) {
  const from = new THREE.Vector3(...a);
  const along = new THREE.Vector3(...b).sub(from);
  const m = mesh(parent, new THREE.CylinderGeometry(radius, radius * 1.08, along.length(), 7), kind);
  m.position.copy(from).addScaledVector(along, 0.5);
  m.quaternion.setFromUnitVectors(UP, along.normalize());
  return m;
}

/** Stretches a unit-height cylinder from a to b. */
export function span(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  const along = b.clone().sub(a);
  m.position.copy(a).addScaledVector(along, 0.5);
  m.scale.y = along.length();
  m.quaternion.setFromUnitVectors(UP, along.normalize());
}

/** A dressed block with a chamfered face. */
export function block(width: number, height: number, depth: number, bevel = 0.045): THREE.BufferGeometry {
  const x = width / 2 - bevel;
  const y = height / 2 - bevel;
  const shape = new THREE.Shape();
  shape.moveTo(-x, -y);
  shape.lineTo(x, -y);
  shape.lineTo(x, y);
  shape.lineTo(-x, y);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
  }).translate(0, 0, -(depth - 2 * bevel) / 2);
}
