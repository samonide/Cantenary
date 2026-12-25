import { describe, expect, it } from "vitest";
import { awayMessage, daylightAt, gravesAt, masonAt, seasonOf } from "./chronicle.js";

const NOW = Date.UTC(2026, 11, 25);

describe("chronicle", () => {
  it("replaces masons over the generations", () => {
    expect(masonAt(2026.9)).toMatchObject({ name: "Wren", from: 2026 });
    expect(gravesAt(2026.9).map((m) => m.name)).toEqual(["Aldous", "Maren", "Ivo"]);
    expect(masonAt(2071).name).toBe("Osric");
    expect(gravesAt(2900)).toHaveLength(6);
  });

  it("follows the calendar and the clock", () => {
    expect(seasonOf(11)).toBe("winter");
    expect(seasonOf(9)).toBe("autumn");
    expect(daylightAt(12).night).toBe(0);
    expect(daylightAt(0).night).toBe(1);
    expect(daylightAt(0).lantern).toBeGreaterThan(daylightAt(12).lantern);
  });

  it("tells a returning visitor what was laid", () => {
    expect(awayMessage(null, 10, NOW)).toBeNull();
    expect(awayMessage({ count: 10, at: NOW - 1000 }, 12, NOW)).toBeNull();
    expect(awayMessage({ count: 100, at: NOW - 86_400_000 }, 1108, NOW)).toBe(
      "Since you were last here, 1,008 stones.",
    );
  });
});
