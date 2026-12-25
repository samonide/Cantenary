import { createSeededWorld } from "@cantenary/engine";
import { describe, expect, it } from "vitest";
import { CAPTIONS, linesFor, middle, presence } from "./story.js";

describe("story", () => {
  it("has words for every caption, from the ledger", () => {
    const lines = linesFor(createSeededWorld(), Date.UTC(2026, 11, 25));
    for (const { id } of CAPTIONS) expect(lines[id]?.title, id).toBeTruthy();
    expect(lines.pace!.text).toBe("48,240 so far. 5,951,760 to go.");
    expect(lines.end!.text).toContain("29,220");
    expect(lines.end!.text).toContain("0.5%");
  });

  it("shows one caption at a time, and all of it at its middle", () => {
    for (let p = 0; p <= 1; p += 0.002) {
      expect(CAPTIONS.filter((c) => presence(c, p) > 0).length).toBeLessThanOrEqual(1);
    }
    for (const c of CAPTIONS) expect(presence(c, middle(c)), c.id).toBe(1);
  });
});
