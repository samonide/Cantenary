import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildBayPlan, getConstructionSite } from "./grammar.js";
import { createPrngState, nextRandom } from "./prng.js";
import { loadWorld, saveWorld } from "./storage.js";
import { advanceWorld, createInitialWorld, tickWorld, validateWorld } from "./world.js";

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

    // Resuming from serialized JSON state continues identically
    const restored = JSON.parse(JSON.stringify(a));
    expect(nextRandom(a).value).toBe(nextRandom(restored).value);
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
  });

  it("places pointed transverse arch voussoirs symmetrically and locks with a centered keystone", () => {
    const bay1 = buildBayPlan(1);
    const archStones = bay1.filter((s) => s.part === "Transverse Arch");
    const keystone = bay1.find((s) => s.part === "Transverse Keystone");

    expect(archStones.length).toBeGreaterThanOrEqual(16);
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

  it("crosses bay boundaries seamlessly and never terminates", () => {
    const bay1Len = buildBayPlan(1).length;
    const base = createInitialWorld({ seed: 42, createdAt: "2026-01-01T00:00:00.000Z" });
    const afterBay1 = advanceWorld(base, bay1Len, "2026-01-02T00:00:00.000Z");

    expect(afterBay1.cursor.bay).toBe(2);
    expect(afterBay1.cursor.stepInBay).toBe(0);

    const firstBay2 = tickWorld(afterBay1, "2026-01-02T00:05:00.000Z");
    expect(firstBay2.stones[firstBay2.stones.length - 1]!.bay).toBe(2);
    expect(firstBay2.cursor.bay).toBe(2);
    expect(firstBay2.cursor.stepInBay).toBe(1);
  });
});

describe("World persistence and determinism", () => {
  it("reproduces identical worlds across save/load boundaries", () => {
    const dir = mkdtempSync(join(tmpdir(), "cantenary-test-"));
    try {
      const worldPath = join(dir, "state.json");
      const w1 = advanceWorld(
        createInitialWorld({ seed: 1163, createdAt: "2026-12-17T00:00:00.000Z" }),
        40,
        "2026-12-17T04:00:00.000Z",
      );
      saveWorld(worldPath, w1);

      const loaded = loadWorld(worldPath);
      expect(loaded).toEqual(w1);

      const tickedDirect = tickWorld(w1, "2026-12-17T04:05:00.000Z");
      const tickedLoaded = tickWorld(loaded, "2026-12-17T04:05:00.000Z");
      expect(tickedLoaded).toEqual(tickedDirect);
      expect(tickedLoaded.tick).toBe(41);
      expect(tickedLoaded.stones[40]!.id).toBe("stone-000041");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects corrupted world state invariants", () => {
    const valid = advanceWorld(
      createInitialWorld({ seed: 7, createdAt: "2026-12-17T00:00:00.000Z" }),
      5,
      "2026-12-17T01:00:00.000Z",
    );
    expect(() => validateWorld(valid)).not.toThrow();

    expect(() => validateWorld({ ...valid, tick: 99 })).toThrow(/does not match tick/);

    const badSize = structuredClone(valid);
    badSize.stones[0]!.size[0] = 0;
    expect(() => validateWorld(badSize)).toThrow(/Invalid size/);

    const dupId = structuredClone(valid);
    dupId.stones[1]!.id = dupId.stones[0]!.id;
    expect(() => validateWorld(dupId)).toThrow(/Duplicate stone id/);
  });

  it("validates the committed world/state.json and reports an active construction site", () => {
    const world = loadWorld(REPO_WORLD_PATH);
    expect(world.tick).toBeGreaterThan(1000);
    const site = getConstructionSite(world);
    expect(site.completedBays).toBeGreaterThanOrEqual(3);
    expect(site.activeBay).toBe(4);
    expect(site.newestStone).not.toBeNull();
    expect(site.newestStone!.tick).toBe(world.tick);
  });
});
