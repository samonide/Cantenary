import { describe, expect, it } from "vitest";
import { formatCountdown } from "./hud-helpers.js";

const NOW = 1_000_000_000_000;

describe("formatCountdown", () => {
  it("counts down in minutes, or hours across a day", () => {
    expect(formatCountdown(NOW + 65_000, NOW)).toBe("Next in 01:05");
    expect(formatCountdown(NOW + 50_523_000, NOW)).toBe("Next in 14:02:03");
  });

  it("waits quietly when a stone is late or unknown", () => {
    expect(formatCountdown(NOW - 2_000, NOW)).toBe("Next in 00:00");
    expect(formatCountdown(NOW - 9_000, NOW)).toBe("Awaiting stone");
    expect(formatCountdown(Number.NaN, NOW)).toBe("Awaiting stone");
  });
});
