import { describe, expect, it } from "vitest";
import { formatCountdown, nextStoneAt } from "./hud-helpers.js";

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

describe("nextStoneAt", () => {
  const at = (iso: string) => Date.parse(iso);

  it("is the next 06:00 UTC for a stone a day, whenever the last one landed", () => {
    expect(nextStoneAt(at("2026-12-25T15:09:00Z"), 86_400)).toBe(at("2026-12-26T06:00:00Z"));
    expect(nextStoneAt(at("2026-12-25T02:00:00Z"), 86_400)).toBe(at("2026-12-25T06:00:00Z"));
    expect(nextStoneAt(at("2026-12-25T06:20:00Z"), 86_400)).toBe(at("2026-12-26T06:00:00Z"));
  });

  it("follows the pace of a faster world", () => {
    expect(nextStoneAt(at("2026-12-25T15:09:00Z"), 5)).toBe(at("2026-12-25T15:09:05Z"));
  });
});
