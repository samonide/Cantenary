import { describe, expect, it } from "vitest";
import { createFrontMap } from "./build-front.js";
import { buildCathedralSoup } from "./cathedral.js";

describe("build front", () => {
  const front = createFrontMap(buildCathedralSoup().solid);

  it("grows with the share of stones and completes at 100%", () => {
    const samples = [0, 0.008, 0.1, 0.5, 0.9, 1].map(front);
    expect([...samples].sort((a, b) => a - b)).toEqual(samples);
    expect(front(1)).toBeGreaterThan(front(0.999));
  });

  it("keeps today's share low to the ground", () => {
    console.log("front at 48,275 of 6,000,000:", front(48_275 / 6_000_000).toFixed(1));
    expect(front(48_275 / 6_000_000)).toBeLessThan(60);
  });
});
