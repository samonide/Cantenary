import { describe, expect, it } from "vitest";
import { createFrontMap, layOrder } from "./build-front.js";
import { buildCathedralSoup } from "./cathedral.js";

describe("build front", () => {
  const front = createFrontMap(buildCathedralSoup().solid);

  it("grows with the share of stones and completes at 100%", () => {
    const samples = [0, 0.008, 0.1, 0.5, 0.9, 1].map(front);
    expect([...samples].sort((a, b) => a - b)).toEqual(samples);
    expect(front(1)).toBeGreaterThan(front(0.999));
  });

  it("today: the side portals are closed, and the nave dwindles long before the crossing", () => {
    const today = front(48_276 / 6_000_000);
    console.log("front today:", today.toFixed(1));
    expect(layOrder(23, 18, 8)).toBeLessThan(today);
    expect(layOrder(15, 0, -14 * 16)).toBeGreaterThan(today);
  });
});
