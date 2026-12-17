import type { ConstructionSite, Stone, StoneKind, Vec3, WorldState } from "./types.js";

/** Core architectural dimensions in meters (Y-up, nave grows along +Z). */
export const CATHEDRAL = {
  BAY_LENGTH: 7.2,
  NAVE_HALF_WIDTH: 4.8,
  BUTTRESS_X: 9.0,
  MORTAR_GAP: 0.015,
  ASHLAR_L: 0.6,
  ASHLAR_H: 0.35,
  ASHLAR_D: 0.3,
  COURSE_STEP: 0.365,
  PIER_COURSES: 23,
  PIER_SPRING_Y: 23 * 0.365, // 8.395m
  TRANSVERSE_RISE: 6.1,
  ARCADE_SPRING_Y: 19 * 0.365, // 6.935m
  ARCADE_RISE: 3.6,
  BUTTRESS_COURSES: 34,
} as const;

export interface PlannedStone {
  bay: number;
  part: string;
  kind: StoneKind;
  position: Vec3;
  size: Vec3;
  rotation: Vec3;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function v3(x: number, y: number, z: number): Vec3 {
  return [round3(x), round3(y), round3(z)];
}

/**
 * Generates a two-centered Gothic pointed arch spanning [-halfSpan, +halfSpan]
 * in local arch coordinates, rising by `rise` above `springY`.
 * Returns voussoirs ordered from both haunches up to the central keystone.
 */
function buildPointedArchPoints(
  halfSpan: number,
  rise: number,
  voussoirsPerSide: number,
): Array<{ u: number; v: number; angle: number; isKeystone: boolean }> {
  const c = (rise * rise - halfSpan * halfSpan) / (2 * halfSpan);
  const r = halfSpan + c;
  const maxTheta = Math.atan2(rise, c);
  const points: Array<{ u: number; v: number; angle: number; isKeystone: boolean }> = [];

  for (let i = 0; i < voussoirsPerSide; i++) {
    const t = ((i + 0.5) / (voussoirsPerSide + 0.45)) * maxTheta;
    // Left haunch (u < 0): circle centered at (+c, 0)
    const uLeft = c - r * Math.cos(t);
    const vLeft = r * Math.sin(t);
    // Tangent angle along arch from horizontal
    const angleLeft = Math.PI / 2 - t;
    points.push({ u: uLeft, v: vLeft, angle: angleLeft, isKeystone: false });

    // Right haunch (u > 0): mirrored
    points.push({ u: -uLeft, v: vLeft, angle: -angleLeft, isKeystone: false });
  }

  // Central keystone locking the pointed apex
  points.push({ u: 0, v: rise + 0.04, angle: 0, isKeystone: true });
  return points;
}

export function bayCenterZ(bay: number): number {
  return round3((bay - 1) * CATHEDRAL.BAY_LENGTH);
}

/**
 * Deterministic ordered stone plan for a single 1-based bay.
 * Construction proceeds bottom-up: plinths -> compound piers & buttresses ->
 * arcade & transverse pointed arches -> flying buttresses -> clerestory ->
 * diagonal vault ribs & boss -> buttress pinnacles -> (every 3rd bay) crossing spire.
 */
export function buildBayPlan(bay: number): PlannedStone[] {
  const plan: PlannedStone[] = [];
  const z = bayCenterZ(bay);
  const prevZ = bayCenterZ(bay - 1);
  const midZ = (z + prevZ) / 2;
  const { NAVE_HALF_WIDTH, BUTTRESS_X, COURSE_STEP, ASHLAR_H } = CATHEDRAL;

  const push = (
    part: string,
    kind: StoneKind,
    position: Vec3,
    size: Vec3,
    rotation: Vec3 = [0, 0, 0],
  ) => {
    plan.push({ bay, part, kind, position, size, rotation });
  };

  // 1. Plinths (3 courses at base of North/South nave piers & outer buttresses)
  for (let course = 0; course < 3; course++) {
    const y = course * COURSE_STEP + ASHLAR_H * 0.5;
    const inset = course * 0.06;
    const span = 0.78 - inset * 0.5;
    const off = 0.4 - inset * 0.25;
    const rotBond = course % 2 === 1;

    for (const side of [-1, 1] as const) {
      const sideLabel = side < 0 ? "North" : "South";
      const px = side * NAVE_HALF_WIDTH;
      // 4 interlocking ashlar plinth blocks per nave pier course
      const offsets: Array<[number, number]> = rotBond
        ? [
            [-off, -off * 0.9],
            [off, -off * 0.9],
            [-off, off * 0.9],
            [off, off * 0.9],
          ]
        : [
            [-off * 0.9, -off],
            [off * 0.9, -off],
            [-off * 0.9, off],
            [off * 0.9, off],
          ];
      const bw = rotBond ? span : span * 0.92;
      const bd = rotBond ? span * 0.92 : span;
      for (const [dx, dz] of offsets) {
        push(`Plinth ${sideLabel}`, "plinth", v3(px + dx, y, z + dz), v3(bw, ASHLAR_H, bd));
      }

      // Outer buttress plinth (2 heavy blocks)
      const bx = side * BUTTRESS_X;
      push(
        `Buttress Plinth ${sideLabel}`,
        "plinth",
        v3(bx - 0.34, y, z),
        v3(0.66 - inset * 0.4, ASHLAR_H, 1.15 - inset),
      );
      push(
        `Buttress Plinth ${sideLabel}`,
        "plinth",
        v3(bx + 0.34, y, z),
        v3(0.66 - inset * 0.4, ASHLAR_H, 1.15 - inset),
      );
    }
  }

  // 2. Compound Nave Piers (courses 3..22) interleaved with lower Outer Buttresses
  for (let course = 3; course < CATHEDRAL.PIER_COURSES; course++) {
    const y = course * COURSE_STEP + ASHLAR_H * 0.5;
    const alt = course % 2 === 1;

    for (const side of [-1, 1] as const) {
      const sideLabel = side < 0 ? "North" : "South";
      const px = side * NAVE_HALF_WIDTH;

      // Alternating bond 4-stone compound pier course with engaged nave shaft
      if (!alt) {
        push(`Pier ${sideLabel}`, "pier", v3(px - 0.31, y, z - 0.28), v3(0.6, ASHLAR_H, 0.54));
        push(`Pier ${sideLabel}`, "pier", v3(px + 0.31, y, z - 0.28), v3(0.6, ASHLAR_H, 0.54));
        push(`Pier ${sideLabel}`, "pier", v3(px - 0.31, y, z + 0.28), v3(0.6, ASHLAR_H, 0.54));
        push(`Pier ${sideLabel}`, "pier", v3(px + 0.31, y, z + 0.28), v3(0.6, ASHLAR_H, 0.54));
      } else {
        push(`Pier ${sideLabel}`, "pier", v3(px - 0.28, y, z - 0.31), v3(0.54, ASHLAR_H, 0.6));
        push(`Pier ${sideLabel}`, "pier", v3(px + 0.28, y, z - 0.31), v3(0.54, ASHLAR_H, 0.6));
        push(`Pier ${sideLabel}`, "pier", v3(px - 0.28, y, z + 0.31), v3(0.54, ASHLAR_H, 0.6));
        push(`Pier ${sideLabel}`, "pier", v3(px + 0.28, y, z + 0.31), v3(0.54, ASHLAR_H, 0.6));
      }

      // Engaged inner colonnette / respond facing the nave centerline
      const innerX = px - side * 0.64;
      push(`Pier Respond ${sideLabel}`, "pier", v3(innerX, y, z), v3(0.28, ASHLAR_H, 0.34));

      // Lower outer buttress rises alongside piers
      const bx = side * BUTTRESS_X;
      const stepBack = course > 14 ? 0.14 : 0;
      const bw = 0.62 - stepBack * 0.5;
      push(
        `Buttress ${sideLabel}`,
        "buttress",
        v3(bx - side * (0.28 - stepBack * 0.3), y, z),
        v3(bw, ASHLAR_H, 0.96 - stepBack),
      );
      push(
        `Buttress ${sideLabel}`,
        "buttress",
        v3(bx + side * (0.34 - stepBack * 0.3), y, z),
        v3(bw, ASHLAR_H, 0.96 - stepBack),
      );
    }
  }

  // 3. Upper Outer Buttress courses (courses 23..33)
  for (let course = CATHEDRAL.PIER_COURSES; course < CATHEDRAL.BUTTRESS_COURSES; course++) {
    const y = course * COURSE_STEP + ASHLAR_H * 0.5;
    for (const side of [-1, 1] as const) {
      const sideLabel = side < 0 ? "North" : "South";
      const bx = side * (BUTTRESS_X - 0.12);
      push(`Upper Buttress ${sideLabel}`, "buttress", v3(bx, y, z - 0.21), v3(0.92, ASHLAR_H, 0.4));
      push(`Upper Buttress ${sideLabel}`, "buttress", v3(bx, y, z + 0.21), v3(0.92, ASHLAR_H, 0.4));
    }
  }

  // 4. Longitudinal Arcade Pointed Arches connecting to previous bay (bay >= 2)
  if (bay >= 2) {
    const arcadeHalfSpan = CATHEDRAL.BAY_LENGTH / 2 - 0.58;
    const arcadePoints = buildPointedArchPoints(arcadeHalfSpan, CATHEDRAL.ARCADE_RISE, 8);
    for (const pt of arcadePoints) {
      for (const side of [-1, 1] as const) {
        const sideLabel = side < 0 ? "North" : "South";
        const px = side * NAVE_HALF_WIDTH;
        const az = midZ + pt.u;
        const ay = CATHEDRAL.ARCADE_SPRING_Y + pt.v;
        if (pt.isKeystone) {
          push(`Arcade Keystone ${sideLabel}`, "keystone", v3(px, ay, az), v3(0.76, 0.52, 0.42));
        } else {
          push(
            `Arcade Arch ${sideLabel}`,
            "arch",
            v3(px, ay, az),
            v3(0.68, 0.44, 0.48),
            v3(pt.angle, 0, 0),
          );
        }
      }
    }
  }

  // 5. Transverse Nave Pointed Arch spanning North <-> South piers at z
  const transverseHalfSpan = NAVE_HALF_WIDTH - 0.45;
  const transversePoints = buildPointedArchPoints(
    transverseHalfSpan,
    CATHEDRAL.TRANSVERSE_RISE,
    10,
  );
  for (const pt of transversePoints) {
    const ax = pt.u;
    const ay = CATHEDRAL.PIER_SPRING_Y + pt.v;
    if (pt.isKeystone) {
      push("Transverse Keystone", "keystone", v3(ax, ay, z), v3(0.46, 0.58, 0.72));
    } else {
      push(
        "Transverse Arch",
        "arch",
        v3(ax, ay, z),
        v3(0.56, 0.46, 0.62),
        v3(0, 0, -pt.angle),
      );
    }
  }

  // 6. Flying Buttress Flyers bracing the upper nave wall from outer buttresses
  const flyerSteps = 9;
  for (let i = 0; i < flyerSteps; i++) {
    const t = (i + 0.5) / flyerSteps;
    for (const side of [-1, 1] as const) {
      const sideLabel = side < 0 ? "North" : "South";
      const xStart = side * (BUTTRESS_X - 0.55);
      const xEnd = side * (NAVE_HALF_WIDTH + 0.55);
      const x = xStart + (xEnd - xStart) * t;
      // Gentle arched rise from outer buttress (y = 9.4m) to clerestory (y = 12.6m)
      const y = 9.4 + 3.2 * t + Math.sin(t * Math.PI) * 0.55;
      const dy = 3.2 + Math.cos(t * Math.PI) * Math.PI * 0.55;
      const dx = xEnd - xStart;
      const tilt = Math.atan2(dy, dx);
      push(
        `Flying Buttress ${sideLabel}`,
        "flyer",
        v3(x, y, z),
        v3(0.54, 0.42, 0.46),
        v3(0, 0, tilt),
      );
    }
  }

  // 7. Clerestory Wall Spandrels & Lancet Window Mullions (bay >= 2)
  if (bay >= 2) {
    const mullionZs = [midZ - 1.75, midZ, midZ + 1.75];
    for (let c = 0; c < 9; c++) {
      const y = 10.95 + c * COURSE_STEP;
      for (const side of [-1, 1] as const) {
        const sideLabel = side < 0 ? "North" : "South";
        const px = side * NAVE_HALF_WIDTH;
        // Lancet mullions leaving tall open windows for slanting sunlight
        for (const mz of mullionZs) {
          push(
            `Clerestory Mullion ${sideLabel}`,
            "clerestory",
            v3(px, y, mz),
            v3(0.46, ASHLAR_H, 0.34),
          );
        }
      }
    }
    // Upper cornice course tying the clerestory together
    for (let s = 0; s < 10; s++) {
      const cz = prevZ + 0.65 + s * 0.65;
      for (const side of [-1, 1] as const) {
        const sideLabel = side < 0 ? "North" : "South";
        push(
          `Clerestory Cornice ${sideLabel}`,
          "clerestory",
          v3(side * NAVE_HALF_WIDTH, 14.32, cz),
          v3(0.68, ASHLAR_H, 0.62),
        );
      }
    }
  }

  // 8. Quadripartite Diagonal Vault Ribs & Central Boss (bay >= 2)
  if (bay >= 2) {
    const ribHalfSpan = Math.hypot(NAVE_HALF_WIDTH - 0.5, CATHEDRAL.BAY_LENGTH / 2 - 0.4);
    const ribPoints = buildPointedArchPoints(ribHalfSpan, 6.45, 9);
    const diagYaw = Math.atan2(CATHEDRAL.BAY_LENGTH / 2 - 0.4, NAVE_HALF_WIDTH - 0.5);

    for (const pt of ribPoints) {
      if (pt.isKeystone) {
        push("Vault Boss", "keystone", v3(0, CATHEDRAL.PIER_SPRING_Y + pt.v, midZ), v3(0.72, 0.52, 0.72));
        continue;
      }
      // Diagonal A: (-x, prevZ) -> (+x, z)
      const cosY = Math.cos(diagYaw);
      const sinY = Math.sin(diagYaw);
      const ay = CATHEDRAL.PIER_SPRING_Y + pt.v;

      push(
        "Vault Rib",
        "vault",
        v3(pt.u * cosY, ay, midZ + pt.u * sinY),
        v3(0.56, 0.36, 0.34),
        v3(0, -diagYaw, -pt.angle),
      );
      // Diagonal B: (-x, z) -> (+x, prevZ)
      push(
        "Vault Rib",
        "vault",
        v3(pt.u * cosY, ay, midZ - pt.u * sinY),
        v3(0.56, 0.36, 0.34),
        v3(0, diagYaw, -pt.angle),
      );
    }
  }

  // 9. Tapered Buttress Pinnacles
  for (let c = 0; c < 10; c++) {
    const y = CATHEDRAL.BUTTRESS_COURSES * COURSE_STEP + c * COURSE_STEP + ASHLAR_H * 0.5;
    const taper = Math.max(0.24, 0.88 - c * 0.068);
    for (const side of [-1, 1] as const) {
      const sideLabel = side < 0 ? "North" : "South";
      push(
        `Pinnacle ${sideLabel}`,
        "pinnacle",
        v3(side * (BUTTRESS_X - 0.12), y, z),
        v3(taper, ASHLAR_H, taper),
      );
    }
  }

  // 10. Crossing Spire / Flèche on every 3rd bay (Bay 1, 4, 7, ...)
  if (bay % 3 === 1) {
    for (let ring = 0; ring < 18; ring++) {
      const y = 15.1 + ring * COURSE_STEP;
      const radius = Math.max(0.18, 1.35 * (1 - ring / 19));
      const segments = ring > 13 ? 1 : 4;
      if (segments === 1) {
        push("Spire Finial", "spire", v3(0, y, z), v3(radius * 1.4, ASHLAR_H, radius * 1.4));
      } else {
        for (let s = 0; s < segments; s++) {
          const a = (s / segments) * Math.PI * 2 + (ring % 2) * (Math.PI / 4);
          const sx = Math.cos(a) * radius;
          const sz = z + Math.sin(a) * radius;
          push(
            "Crossing Spire",
            "spire",
            v3(sx, y, sz),
            v3(0.52, ASHLAR_H, 0.32),
            v3(0, -a + Math.PI / 2, 0),
          );
        }
      }
    }
  }

  return plan;
}

/**
 * Computes the active construction edge, scaffold bay, and lantern anchor
 * directly from WorldState so the renderer and 2D fallback share one source of truth.
 */
export function getConstructionSite(world: WorldState): ConstructionSite {
  const newestStone: Stone | null =
    world.stones.length > 0 ? (world.stones[world.stones.length - 1] ?? null) : null;
  const activeBay = world.cursor.bay;
  const activeBayZ = bayCenterZ(activeBay);
  const completedBays = Math.max(0, activeBay - 1);

  let lanternPosition: Vec3 = [0, CATHEDRAL.PIER_SPRING_Y + 0.8, activeBayZ];
  if (newestStone) {
    const [nx, ny, nz] = newestStone.position;
    // Anchor mason's lantern near the active scaffold work platform, offset inward toward nave
    const inwardX = nx === 0 ? -1.4 : nx - Math.sign(nx) * 1.25;
    lanternPosition = v3(inwardX, Math.max(2.6, ny + 0.6), nz - 0.6);
  }

  return {
    activeBay,
    activeBayZ,
    completedBays,
    activePart: newestStone?.part ?? "Foundation Plinth",
    lanternPosition,
    newestStone,
  };
}
