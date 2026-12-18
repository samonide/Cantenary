import { createPrngState, nextRandom } from "./prng.js";
import type {
  CameraPreset,
  ConstructionSite,
  Stone,
  StoneKind,
  Vec3,
  WorldState,
} from "./types.js";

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
  /** Total structural + core masonry stones represented per full gothic bay. */
  STONES_PER_BAY: 11_478,
} as const;

export interface PlannedStone {
  bay: number;
  pier: "North" | "South" | "Center";
  part: string;
  type: string;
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
 * Two-centered Gothic pointed arch spanning [-halfSpan, +halfSpan] rising by `rise`.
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
    const uLeft = c - r * Math.cos(t);
    const vLeft = r * Math.sin(t);
    const angleLeft = Math.PI / 2 - t;
    points.push({ u: uLeft, v: vLeft, angle: angleLeft, isKeystone: false });
    points.push({ u: -uLeft, v: vLeft, angle: -angleLeft, isKeystone: false });
  }

  points.push({ u: 0, v: rise + 0.04, angle: 0, isKeystone: true });
  return points;
}

function computeArchChordLength(halfSpan: number, rise: number, voussoirsPerSide: number): number {
  const c = (rise * rise - halfSpan * halfSpan) / (2 * halfSpan);
  const r = halfSpan + c;
  const maxTheta = Math.atan2(rise, c);
  return round3((r * maxTheta / voussoirsPerSide) * 1.04);
}

export function bayCenterZ(bay: number): number {
  return round3((bay - 1) * CATHEDRAL.BAY_LENGTH);
}

/**
 * Height-driven camera presets (§2) so higher stones never leave frame.
 */
export function getCameraPreset(yActive: number, isMobile: boolean): CameraPreset {
  if (yActive <= 4) {
    return {
      band: "floor",
      eyeY: 1.65,
      targetY: round3(yActive + 0.6),
      standoff: isMobile ? 11.5 : 7.5,
    };
  }
  if (yActive <= 11) {
    return {
      band: "arcade",
      eyeY: 2.2,
      targetY: round3(yActive),
      standoff: isMobile ? 13.0 : 9.0,
    };
  }
  if (yActive <= 22) {
    return {
      band: "clerestory",
      eyeY: 4.5,
      targetY: round3(yActive),
      standoff: isMobile ? 14.0 : 11.0,
    };
  }
  return {
    band: "spire",
    eyeY: round3(yActive - 8.0),
    targetY: round3(yActive),
    standoff: isMobile ? 14.0 : 12.0,
  };
}

/**
 * Deterministic ordered dressed-ashlar shell plan for a single 1-based bay.
 * Includes plinths, compound piers, outer buttresses, arcade & transverse pointed arches,
 * flying buttress flyers, clerestory mullions, diagonal vault ribs, pinnacles, and spires.
 */
export function buildBayPlan(bay: number): PlannedStone[] {
  const plan: PlannedStone[] = [];
  const z = bayCenterZ(bay);
  const prevZ = bayCenterZ(bay - 1);
  const midZ = (z + prevZ) / 2;
  const { NAVE_HALF_WIDTH, BUTTRESS_X, COURSE_STEP, ASHLAR_H } = CATHEDRAL;

  const push = (
    pier: "North" | "South" | "Center",
    part: string,
    type: string,
    kind: StoneKind,
    position: Vec3,
    size: Vec3,
    rotation: Vec3 = [0, 0, 0],
  ) => {
    plan.push({ bay, pier, part, type, kind, position, size, rotation });
  };

  // 1. Plinths (3 courses)
  for (let course = 0; course < 3; course++) {
    const y = course * COURSE_STEP + ASHLAR_H * 0.5;
    const inset = course * 0.06;
    const span = 0.78 - inset * 0.5;
    const off = 0.4 - inset * 0.25;
    const rotBond = course % 2 === 1;

    for (const side of [-1, 1] as const) {
      const pier = side < 0 ? "North" : "South";
      const px = side * NAVE_HALF_WIDTH;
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
        push(pier, `Plinth ${pier}`, "Ashlar", "plinth", v3(px + dx, y, z + dz), v3(bw, ASHLAR_H, bd));
      }

      const bx = side * BUTTRESS_X;
      push(
        pier,
        `Buttress Plinth ${pier}`,
        "Ashlar",
        "plinth",
        v3(bx - 0.34, y, z),
        v3(0.66 - inset * 0.4, ASHLAR_H, 1.15 - inset),
      );
      push(
        pier,
        `Buttress Plinth ${pier}`,
        "Ashlar",
        "plinth",
        v3(bx + 0.34, y, z),
        v3(0.66 - inset * 0.4, ASHLAR_H, 1.15 - inset),
      );
    }
  }

  // 2. Compound Nave Piers (courses 3..22) + lower Outer Buttresses
  for (let course = 3; course < CATHEDRAL.PIER_COURSES; course++) {
    const y = course * COURSE_STEP + ASHLAR_H * 0.5;
    const alt = course % 2 === 1;

    for (const side of [-1, 1] as const) {
      const pier = side < 0 ? "North" : "South";
      const px = side * NAVE_HALF_WIDTH;

      if (!alt) {
        push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(px - 0.31, y, z - 0.28), v3(0.6, ASHLAR_H, 0.54));
        push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(px + 0.31, y, z - 0.28), v3(0.6, ASHLAR_H, 0.54));
        push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(px - 0.31, y, z + 0.28), v3(0.6, ASHLAR_H, 0.54));
        push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(px + 0.31, y, z + 0.28), v3(0.6, ASHLAR_H, 0.54));
      } else {
        push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(px - 0.28, y, z - 0.31), v3(0.54, ASHLAR_H, 0.6));
        push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(px + 0.28, y, z - 0.31), v3(0.54, ASHLAR_H, 0.6));
        push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(px - 0.28, y, z + 0.31), v3(0.54, ASHLAR_H, 0.6));
        push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(px + 0.28, y, z + 0.31), v3(0.54, ASHLAR_H, 0.6));
      }

      const innerX = px - side * 0.64;
      push(pier, `Pier ${pier}`, "Ashlar", "pier", v3(innerX, y, z), v3(0.28, ASHLAR_H, 0.34));

      const bx = side * BUTTRESS_X;
      const stepBack = course > 14 ? 0.14 : 0;
      const bw = 0.62 - stepBack * 0.5;
      push(
        pier,
        `Buttress ${pier}`,
        "Ashlar",
        "buttress",
        v3(bx - side * (0.28 - stepBack * 0.3), y, z),
        v3(bw, ASHLAR_H, 0.96 - stepBack),
      );
      push(
        pier,
        `Buttress ${pier}`,
        "Ashlar",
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
      const pier = side < 0 ? "North" : "South";
      const bx = side * (BUTTRESS_X - 0.12);
      push(pier, `Upper Buttress ${pier}`, "Ashlar", "buttress", v3(bx, y, z - 0.21), v3(0.92, ASHLAR_H, 0.4));
      push(pier, `Upper Buttress ${pier}`, "Ashlar", "buttress", v3(bx, y, z + 0.21), v3(0.92, ASHLAR_H, 0.4));
    }
  }

  // 4. Longitudinal Arcade Pointed Arches (bay >= 2)
  if (bay >= 2) {
    const arcadeHalfSpan = CATHEDRAL.BAY_LENGTH / 2 - 0.58;
    const arcadeVoussoirs = 12;
    const arcadePoints = buildPointedArchPoints(arcadeHalfSpan, CATHEDRAL.ARCADE_RISE, arcadeVoussoirs);
    const arcadeChord = computeArchChordLength(arcadeHalfSpan, CATHEDRAL.ARCADE_RISE, arcadeVoussoirs);
    for (const pt of arcadePoints) {
      for (const side of [-1, 1] as const) {
        const pier = side < 0 ? "North" : "South";
        const px = side * NAVE_HALF_WIDTH;
        const az = midZ + pt.u;
        const ay = CATHEDRAL.ARCADE_SPRING_Y + pt.v;
        if (pt.isKeystone) {
          push(pier, `Arcade Keystone ${pier}`, "Keystone", "keystone", v3(px, ay, az), v3(0.68, 0.54, 0.48));
        } else {
          push(
            pier,
            `Arcade Arch ${pier}`,
            "Voussoir",
            "arch",
            v3(px, ay, az),
            v3(0.58, 0.44, arcadeChord),
            v3(-pt.angle, 0, 0),
          );
        }
      }
    }
  }

  // 5. Transverse Nave Pointed Arch
  const transverseHalfSpan = NAVE_HALF_WIDTH - 0.45;
  const transverseVoussoirs = 14;
  const transversePoints = buildPointedArchPoints(transverseHalfSpan, CATHEDRAL.TRANSVERSE_RISE, transverseVoussoirs);
  const transverseChord = computeArchChordLength(transverseHalfSpan, CATHEDRAL.TRANSVERSE_RISE, transverseVoussoirs);
  for (const pt of transversePoints) {
    const ax = pt.u;
    const ay = CATHEDRAL.PIER_SPRING_Y + pt.v;
    if (pt.isKeystone) {
      push("Center", "Transverse Keystone", "Keystone", "keystone", v3(ax, ay, z), v3(0.58, 0.62, 0.72));
    } else {
      const pier = ax < 0 ? "North" : "South";
      push(
        pier,
        "Transverse Arch",
        "Voussoir",
        "arch",
        v3(ax, ay, z),
        v3(transverseChord, 0.46, 0.64),
        v3(0, 0, pt.angle),
      );
    }
  }

  // 6. Flying Buttress Flyers
  const flyerSteps = 9;
  for (let i = 0; i < flyerSteps; i++) {
    const t = (i + 0.5) / flyerSteps;
    for (const side of [-1, 1] as const) {
      const pier = side < 0 ? "North" : "South";
      const xStart = side * (BUTTRESS_X - 0.55);
      const xEnd = side * (NAVE_HALF_WIDTH + 0.55);
      const x = xStart + (xEnd - xStart) * t;
      const y = 9.4 + 3.2 * t + Math.sin(t * Math.PI) * 0.55;
      const dy = 3.2 + Math.cos(t * Math.PI) * Math.PI * 0.55;
      const tilt = Math.atan2(dy, xEnd - xStart);
      push(pier, `Flying Buttress ${pier}`, "Voussoir", "flyer", v3(x, y, z), v3(0.54, 0.42, 0.46), v3(0, 0, tilt));
    }
  }

  // 7. Clerestory Wall Spandrels, Lancet Mullions & Aisle Dado Walls (bay >= 2)
  if (bay >= 2) {
    // Arcade spandrel & triforium gallery band tying arcade arches into clerestory
    for (let s = 0; s < 10; s++) {
      const sz = prevZ + 0.65 + s * 0.65;
      for (const side of [-1, 1] as const) {
        const pier = side < 0 ? "North" : "South";
        push(pier, `Triforium ${pier}`, "Ashlar", "clerestory", v3(side * NAVE_HALF_WIDTH, 10.65, sz), v3(0.62, ASHLAR_H, 0.62));
      }
    }

    const mullionZs = [midZ - 1.75, midZ, midZ + 1.75];
    for (let c = 0; c < 9; c++) {
      const y = 11.05 + c * COURSE_STEP;
      for (const side of [-1, 1] as const) {
        const pier = side < 0 ? "North" : "South";
        const px = side * NAVE_HALF_WIDTH;
        for (const mz of mullionZs) {
          push(pier, `Clerestory ${pier}`, "Ashlar", "clerestory", v3(px, y, mz), v3(0.46, ASHLAR_H, 0.34));
        }
      }
    }
    for (let s = 0; s < 10; s++) {
      const cz = prevZ + 0.65 + s * 0.65;
      for (const side of [-1, 1] as const) {
        const pier = side < 0 ? "North" : "South";
        push(pier, `Clerestory Cornice ${pier}`, "Ashlar", "clerestory", v3(side * NAVE_HALF_WIDTH, 14.32, cz), v3(0.68, ASHLAR_H, 0.62));
      }
    }

    // Outer aisle limestone dado wall between buttresses so the nave reads as an enclosed cathedral
    for (let c = 0; c < 8; c++) {
      const y = c * COURSE_STEP + ASHLAR_H * 0.5;
      for (const side of [-1, 1] as const) {
        const pier = side < 0 ? "North" : "South";
        const ax = side * (BUTTRESS_X - 0.15);
        for (let s = 0; s < 5; s++) {
          const az = prevZ + 1.2 + s * 1.2;
          push(pier, `Aisle Wall ${pier}`, "Ashlar", "buttress", v3(ax, y, az), v3(0.42, ASHLAR_H, 1.16));
        }
      }
    }
  }

  // 8. Quadripartite Diagonal Vault Ribs & Boss (bay >= 2)
  if (bay >= 2) {
    const ribHalfSpan = Math.hypot(NAVE_HALF_WIDTH - 0.5, CATHEDRAL.BAY_LENGTH / 2 - 0.4);
    const ribVoussoirs = 12;
    const ribPoints = buildPointedArchPoints(ribHalfSpan, 6.45, ribVoussoirs);
    const ribChord = computeArchChordLength(ribHalfSpan, 6.45, ribVoussoirs);
    const diagYaw = Math.atan2(CATHEDRAL.BAY_LENGTH / 2 - 0.4, NAVE_HALF_WIDTH - 0.5);

    for (const pt of ribPoints) {
      if (pt.isKeystone) {
        push("Center", "Vault Boss", "Keystone", "keystone", v3(0, CATHEDRAL.PIER_SPRING_Y + pt.v, midZ), v3(0.64, 0.48, 0.64));
        continue;
      }
      const cosY = Math.cos(diagYaw);
      const sinY = Math.sin(diagYaw);
      const ay = CATHEDRAL.PIER_SPRING_Y + pt.v;

      push("Center", "Vault Rib", "Rib", "vault", v3(pt.u * cosY, ay, midZ + pt.u * sinY), v3(ribChord, 0.36, 0.36), v3(0, -diagYaw, pt.angle));
      push("Center", "Vault Rib", "Rib", "vault", v3(pt.u * cosY, ay, midZ - pt.u * sinY), v3(ribChord, 0.36, 0.36), v3(0, diagYaw, pt.angle));
    }
  }

  // 9. Buttress Pinnacles
  for (let c = 0; c < 10; c++) {
    const y = CATHEDRAL.BUTTRESS_COURSES * COURSE_STEP + c * COURSE_STEP + ASHLAR_H * 0.5;
    const taper = Math.max(0.24, 0.88 - c * 0.068);
    for (const side of [-1, 1] as const) {
      const pier = side < 0 ? "North" : "South";
      push(pier, `Pinnacle ${pier}`, "Ashlar", "pinnacle", v3(side * (BUTTRESS_X - 0.12), y, z), v3(taper, ASHLAR_H, taper));
    }
  }

  // 10. Crossing Spire on every 3rd bay (Bay 1, 4, 7, ...)
  if (bay % 3 === 1) {
    for (let ring = 0; ring < 18; ring++) {
      const y = 15.1 + ring * COURSE_STEP;
      const radius = Math.max(0.18, 1.35 * (1 - ring / 19));
      const segments = ring > 14 ? 1 : 8;
      if (segments === 1) {
        push("Center", "Spire Finial", "Spire", "spire", v3(0, y, z), v3(radius * 1.45, ASHLAR_H + 0.04, radius * 1.45));
      } else {
        const segW = round3(Math.max(0.28, 2 * radius * Math.sin(Math.PI / segments) + 0.04));
        const segD = round3(Math.max(0.24, 0.36 * (1 - ring / 26)));
        for (let s = 0; s < segments; s++) {
          const a = (s / segments) * Math.PI * 2 + (ring % 2) * (Math.PI / 8);
          push(
            "Center",
            "Crossing Spire",
            "Spire",
            "spire",
            v3(Math.cos(a) * radius, y, z + Math.sin(a) * radius),
            v3(segW, ASHLAR_H + 0.04, segD),
            v3(0, -a + Math.PI / 2, 0),
          );
        }
      }
    }
  }

  return plan;
}

/**
 * Maps a global 1-based stone tick (1..∞) to a deterministic PlannedStone inside its bay.
 * Each bay accounts for STONES_PER_BAY (11,200) total masonry stones; the dressed visible
 * shell maps smoothly across the bay so every stone index has an exact structural position.
 */
export function planStoneAtTick(tick: number): PlannedStone {
  const zeroIdx = Math.max(0, tick - 1);
  const bay = Math.floor(zeroIdx / CATHEDRAL.STONES_PER_BAY) + 1;
  const stepInBay = zeroIdx % CATHEDRAL.STONES_PER_BAY;
  const plan = buildBayPlan(bay);
  const progress = stepInBay / CATHEDRAL.STONES_PER_BAY;
  const shellIdx = Math.min(plan.length - 1, Math.floor(progress * plan.length));
  return plan[shellIdx]!;
}

/**
 * Deterministically materializes the visible dressed-ashlar shell for the seeded world
 * plus every permanently committed post-seed stone. Keeps visible triangles well under
 * the mobile (80k) and desktop (250k) budgets even at 48,240+ total stones.
 */
export function materializeVisibleStones(world: WorldState): Stone[] {
  const stones: Stone[] = [];
  let prng = createPrngState(world.seed.seed);

  const seededCompletedBays = Math.floor(world.seed.initialCount / CATHEDRAL.STONES_PER_BAY);
  const seededPartialSteps = world.seed.initialCount % CATHEDRAL.STONES_PER_BAY;
  const seededActiveBay = seededCompletedBays + 1;

  // Emit full visible shell for all completed seeded bays
  for (let bay = 1; bay <= seededCompletedBays; bay++) {
    const plan = buildBayPlan(bay);
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i]!;
      const rand = nextRandom(prng);
      prng = rand.next;
      const syntheticTick = (bay - 1) * CATHEDRAL.STONES_PER_BAY + Math.floor((i / plan.length) * CATHEDRAL.STONES_PER_BAY) + 1;
      stones.push({
        id: `S-${String(syntheticTick).padStart(6, "0")}`,
        tick: syntheticTick,
        placedAt: world.meta.startedAt,
        bay: p.bay,
        pier: p.pier,
        part: p.part,
        type: p.type,
        kind: p.kind,
        position: p.position,
        size: p.size,
        rotation: p.rotation,
        material: {
          variant: Math.round(rand.value * 10000) / 10000,
          courseY: p.position[1],
        },
      });
    }
  }

  // Emit partial visible shell for the active seeded bay up to initialCount
  if (seededPartialSteps > 0) {
    const plan = buildBayPlan(seededActiveBay);
    const visibleCount = Math.max(
      1,
      Math.min(plan.length, Math.ceil((seededPartialSteps / CATHEDRAL.STONES_PER_BAY) * plan.length)),
    );
    for (let i = 0; i < visibleCount; i++) {
      const p = plan[i]!;
      const rand = nextRandom(prng);
      prng = rand.next;
      const isLastSeeded = i === visibleCount - 1;
      const syntheticTick = isLastSeeded
        ? world.seed.initialCount
        : seededCompletedBays * CATHEDRAL.STONES_PER_BAY +
          Math.floor((i / plan.length) * CATHEDRAL.STONES_PER_BAY) +
          1;
      stones.push({
        id: `S-${String(syntheticTick).padStart(6, "0")}`,
        tick: syntheticTick,
        placedAt: isLastSeeded ? world.latest.placedAt : world.meta.startedAt,
        bay: p.bay,
        pier: p.pier,
        part: p.part,
        type: p.type,
        kind: p.kind,
        position: p.position,
        size: p.size,
        rotation: p.rotation,
        material: {
          variant: Math.round(rand.value * 10000) / 10000,
          courseY: p.position[1],
        },
      });
    }
  }

  // Append all permanently committed post-seed stones
  for (const s of world.committedStones) {
    stones.push(s);
  }

  return stones;
}

export function getConstructionSite(world: WorldState, visibleStones?: Stone[]): ConstructionSite {
  const stones = visibleStones ?? materializeVisibleStones(world);
  const newestStone = stones[stones.length - 1]!;
  const activeBay = world.cursor.bay;
  const activeBayZ = bayCenterZ(activeBay);
  const completedBays = Math.max(0, activeBay - 1);

  const [nx, ny, nz] = newestStone.position;
  const inwardX = nx === 0 ? -1.4 : nx - Math.sign(nx) * 1.25;
  const lanternPosition = v3(inwardX, Math.max(2.6, ny + 0.65), nz - 0.55);

  return {
    activeBay,
    activeBayZ,
    completedBays,
    activePart: newestStone.part,
    lanternPosition,
    newestStone,
  };
}
