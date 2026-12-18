import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildBayPlan,
  CATHEDRAL,
  getCameraPreset,
  getConstructionSite,
  materializeVisibleStones,
  planStoneAtTick,
} from "./grammar.js";
import { createPrngState, nextRandom } from "./prng.js";
import { loadWorld, saveWorld } from "./storage.js";
import { generateMilestoneSvg } from "./svg-fallback.js";
import {
  calculateHorizonYear,
  createSeededWorld,
  DEFAULT_INITIAL_COUNT,
  DEFAULT_PACING_SECONDS,
  DEFAULT_TARGET_TOTAL,
  getRecentStones,
  tickWorld,
  toApiStatePayload,
  validateWorld,
} from "./world.js";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const REPO_WORLD_PATH = resolve(__dirname, "../../../world/state.json");

describe("PRNG determinism", () => {
  it("produces identical sequences from the same seed and resumes from serialized state", () => {
    let a = createPrngState(1163);
    let b = createPrngState(1163);
    const seqA: number[] = [];
    const seqB: number[] = [];

    for (let i = 0; i < 20; i++) {
      const ra = nextRandom(a);
      const rb = nextRandom(b);
      seqA.push(ra.value);
      seqB.push(rb.value);
      a = ra.next;
      b = rb.next;
      expect(ra.value).toBeGreaterThanOrEqual(0);
      expect(ra.value).toBeLessThan(1);
    }
    expect(seqA).toEqual(seqB);

    const restored = JSON.parse(JSON.stringify(a));
    expect(nextRandom(a).value).toBe(nextRandom(restored).value);
  });
});

describe("Honest horizon math (§4.1)", () => {
  it("derives Est. 2120 from 48,240 / 5,000,000 stones at 1 stone / 600s", () => {
    const horizon = calculateHorizonYear(
      DEFAULT_INITIAL_COUNT,
      DEFAULT_TARGET_TOTAL,
      DEFAULT_PACING_SECONDS,
      "2026-12-18T00:00:00Z",
    );
    expect(horizon).toBe(2120);
  });

  it("derives an honest shorter horizon when demo pacing (12s) is configured", () => {
    const horizon = calculateHorizonYear(48_240, 5_000_000, 12, "2026-12-18T00:00:00Z");
    // (4,951,760 * 12) / 31,536,000 = 1.88 years -> 2027
    expect(horizon).toBe(2027);
  });
});

describe("Height-driven camera presets (§2)", () => {
  it("selects Floor, Arcade, Clerestory, and Spire presets with desktop and mobile standoffs", () => {
    expect(getCameraPreset(2.5, false)).toEqual({
      band: "floor",
      eyeY: 1.65,
      targetY: 3.1,
      standoff: 7.5,
    });
    expect(getCameraPreset(2.5, true)).toEqual({
      band: "floor",
      eyeY: 1.65,
      targetY: 3.1,
      standoff: 11.5,
    });
    expect(getCameraPreset(7.5, false)).toEqual({
      band: "arcade",
      eyeY: 2.2,
      targetY: 7.5,
      standoff: 9.0,
    });
    expect(getCameraPreset(15.0, true)).toEqual({
      band: "clerestory",
      eyeY: 4.5,
      targetY: 15.0,
      standoff: 14.0,
    });
    expect(getCameraPreset(26.0, false)).toEqual({
      band: "spire",
      eyeY: 18.0,
      targetY: 26.0,
      standoff: 12.0,
    });
  });
});

describe("Gothic construction grammar", () => {
  it("generates all structural components for bays and spires on every 3rd bay", () => {
    const bay1 = buildBayPlan(1);
    const bay2 = buildBayPlan(2);
    const bay4 = buildBayPlan(4);

    const kinds1 = new Set(bay1.map((s) => s.kind));
    expect(kinds1.has("plinth")).toBe(true);
    expect(kinds1.has("pier")).toBe(true);
    expect(kinds1.has("buttress")).toBe(true);
    expect(kinds1.has("arch")).toBe(true);
    expect(kinds1.has("keystone")).toBe(true);
    expect(kinds1.has("flyer")).toBe(true);
    expect(kinds1.has("pinnacle")).toBe(true);
    expect(kinds1.has("spire")).toBe(true);

    const kinds2 = new Set(bay2.map((s) => s.kind));
    expect(kinds2.has("clerestory")).toBe(true);
    expect(kinds2.has("vault")).toBe(true);
    expect(kinds2.has("spire")).toBe(false);

    const kinds4 = new Set(bay4.map((s) => s.kind));
    expect(kinds4.has("spire")).toBe(true);

    // Phase 3 smooth arch, vault rib, & 8-segment spire densities (§1.2)
    const arcadeArches = bay2.filter((s) => s.part.startsWith("Arcade Arch"));
    const vaultRibs = bay2.filter((s) => s.part === "Vault Rib");
    const spireStones = bay1.filter((s) => s.part === "Crossing Spire");
    expect(arcadeArches.length).toBeGreaterThanOrEqual(48);
    expect(vaultRibs.length).toBeGreaterThanOrEqual(48);
    expect(spireStones.length).toBeGreaterThanOrEqual(112);
  });

  it("places pointed transverse arch voussoirs symmetrically and locks with a centered keystone", () => {
    const bay1 = buildBayPlan(1);
    const archStones = bay1.filter((s) => s.part === "Transverse Arch");
    const keystone = bay1.find((s) => s.part === "Transverse Keystone");

    expect(archStones.length).toBeGreaterThanOrEqual(28);
    expect(archStones.length % 2).toBe(0);
    for (let i = 0; i < archStones.length; i += 2) {
      const left = archStones[i]!;
      const right = archStones[i + 1]!;
      expect(left.position[0]).toBeCloseTo(-right.position[0], 3);
      expect(left.position[1]).toBeCloseTo(right.position[1], 3);
    }
    expect(keystone).toBeDefined();
    expect(keystone!.position[0]).toBe(0);
    expect(keystone!.position[1]).toBeGreaterThan(archStones[archStones.length - 1]!.position[1]);
  });

  it("maps 48,240 stones to 4 completed bays + active Bay 05 within mobile triangle budget", () => {
    const world = createSeededWorld();
    expect(world.count).toBe(48_240);
    expect(world.latest.bay).toBe(5);
    expect(["North", "South"]).toContain(world.latest.pier);
    expect(world.latest.type).toBe("Ashlar");
    expect(world.latest.stoneId).toBe("S-048240");

    const visible = materializeVisibleStones(world);
    // Each box is 12 tris; stay well under 80,000 mobile triangle ceiling
    expect(visible.length * 12).toBeLessThan(80_000);
    expect(visible[visible.length - 1]!.bay).toBe(5);

    // Bay boundary transition at exact STONES_PER_BAY multiples:
    // cursor.bay must match latest.bay and planStoneAtTick(count).bay
    const bay5EndSeed = createSeededWorld({ initialCount: CATHEDRAL.STONES_PER_BAY * 5 - 1 });
    const atBoundary = tickWorld(bay5EndSeed, "2026-12-18T00:10:00Z");
    expect(atBoundary.count).toBe(CATHEDRAL.STONES_PER_BAY * 5);
    expect(atBoundary.cursor.bay).toBe(5);
    expect(atBoundary.latest.bay).toBe(5);
    expect(planStoneAtTick(atBoundary.count).bay).toBe(5);
    expect(atBoundary.cursor.stepInBay).toBe(0);

    const nextBayFirst = tickWorld(atBoundary, "2026-12-18T00:20:00Z");
    expect(nextBayFirst.count).toBe(CATHEDRAL.STONES_PER_BAY * 5 + 1);
    expect(nextBayFirst.cursor.bay).toBe(6);
    expect(nextBayFirst.latest.bay).toBe(6);
    expect(planStoneAtTick(nextBayFirst.count).bay).toBe(6);
    expect(nextBayFirst.cursor.stepInBay).toBe(1);
  });
});

describe("Compact world persistence, API payload, and SVG fallback", () => {
  it("reproduces identical worlds across save/load boundaries", () => {
    const dir = mkdtempSync(join(tmpdir(), "cantenary-test-"));
    try {
      const worldPath = join(dir, "state.json");
      let w1 = createSeededWorld({
        seed: 1163,
        startedAt: "2026-12-17T00:00:00Z",
        updatedAt: "2026-12-18T00:00:00Z",
      });
      w1 = tickWorld(w1, "2026-12-18T00:10:00Z");
      saveWorld(worldPath, w1);

      const loaded = loadWorld(worldPath);
      expect(loaded).toEqual(w1);

      const tickedDirect = tickWorld(w1, "2026-12-18T00:20:00Z");
      const tickedLoaded = tickWorld(loaded, "2026-12-18T00:20:00Z");
      expect(tickedLoaded).toEqual(tickedDirect);
      expect(tickedLoaded.count).toBe(48_242);
      expect(tickedLoaded.latest.stoneId).toBe("S-048242");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("produces the exact §4.2 API state payload and milestone SVG", () => {
    const world = createSeededWorld();
    const payload = toApiStatePayload(world, "2026-12-18T00:10:00Z");
    expect(payload).toMatchObject({
      count: 48_240,
      targetTotal: 5_000_000,
      pacingSeconds: 600,
      startedAt: "2026-12-17T00:00:00Z",
      serverNow: "2026-12-18T00:10:00Z",
      latest: {
        stoneId: "S-048240",
        bay: 5,
      },
    });
    expect(payload.latestStone).toBeDefined();
    expect(payload.recent).toHaveLength(10);
    expect(payload.recent![0]!.stoneId).toBe("S-048240");

    const svg = generateMilestoneSvg(world);
    expect(svg).toContain("<svg");
    expect(svg).toContain("Bay 05");
  });

  it("backfills getRecentStones cleanly without duplicating committed stones", () => {
    const seeded = createSeededWorld({ updatedAt: "2026-12-18T00:00:00Z", pacingSeconds: 600 });
    const seedRecent = getRecentStones(seeded, 10);
    expect(seedRecent).toHaveLength(10);
    expect(seedRecent.map((r) => r.stoneId)).toEqual([
      "S-048240",
      "S-048239",
      "S-048238",
      "S-048237",
      "S-048236",
      "S-048235",
      "S-048234",
      "S-048233",
      "S-048232",
      "S-048231",
    ]);
    expect(seedRecent[0]!.placedAt).toBe("2026-12-18T00:00:00.000Z");
    expect(seedRecent[1]!.placedAt).toBe("2026-12-17T23:50:00.000Z");

    const w1 = tickWorld(seeded, "2026-12-18T00:10:00Z");
    const w2 = tickWorld(w1, "2026-12-18T00:20:00Z");
    const afterTwo = getRecentStones(w2, 10);
    expect(afterTwo).toHaveLength(10);
    expect(new Set(afterTwo.map((r) => r.stoneId)).size).toBe(10);
    expect(afterTwo.slice(0, 4).map((r) => r.stoneId)).toEqual([
      "S-048242",
      "S-048241",
      "S-048240",
      "S-048239",
    ]);
    expect(afterTwo[2]!.placedAt).toBe("2026-12-18T00:00:00.000Z");
  });

  it("rejects corrupted world state invariants", () => {
    const valid = tickWorld(createSeededWorld(), "2026-12-18T00:10:00Z");
    expect(() => validateWorld(valid)).not.toThrow();
    expect(() => validateWorld({ ...valid, count: 99 })).toThrow(/does not match/);

    const badSize = structuredClone(valid);
    badSize.committedStones[0]!.size[0] = 0;
    expect(() => validateWorld(badSize)).toThrow(/Invalid size/);
  });

  it("validates the committed world/state.json and reports active Bay 05", () => {
    const world = loadWorld(REPO_WORLD_PATH);
    expect(world.count).toBeGreaterThanOrEqual(48_240);
    const site = getConstructionSite(world);
    expect(site.completedBays).toBeGreaterThanOrEqual(4);
    expect(site.activeBay).toBe(5);
    expect(site.newestStone.bay).toBe(5);
  });
});
