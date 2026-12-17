import { CATHEDRAL } from "@cantenary/engine";
import { describe, expect, it } from "vitest";
import { formatBayProgress, formatCountdown, formatLogTime } from "./hud-helpers.js";

describe("Phase 2 HUD helpers (§2.2 & §2.3)", () => {
  it("formats MM:SS and HH:MM:SS countdowns and guards NaN / overdue timestamps", () => {
    const base = 1_700_000_000_000;
    expect(formatCountdown(base + 272_000, base)).toBe("Next in 04:32");
    expect(formatCountdown(base + 3_665_000, base)).toBe("Next in 01:01:05");
    expect(formatCountdown(base, base)).toBe("Next in 00:00");
    expect(formatCountdown(base - 4_000, base)).toBe("Next in 00:00");
    expect(formatCountdown(base - 5_000, base)).toBe("Awaiting stone");
    expect(formatCountdown(base - 30_000, base)).toBe("Awaiting stone");
    expect(formatCountdown(Number.NaN, base)).toBe("Awaiting stone");
  });

  it("computes bay progress cleanly including tick = 0 and bay boundaries", () => {
    expect(formatBayProgress(0)).toEqual({
      bay: 1,
      stepInBay: 0,
      totalPerBay: CATHEDRAL.STONES_PER_BAY,
      percent: 0,
    });
    expect(formatBayProgress(CATHEDRAL.STONES_PER_BAY)).toEqual({
      bay: 1,
      stepInBay: CATHEDRAL.STONES_PER_BAY,
      totalPerBay: CATHEDRAL.STONES_PER_BAY,
      percent: 100,
    });
    expect(formatBayProgress(48_240)).toEqual({
      bay: 5,
      stepInBay: 2_328,
      totalPerBay: CATHEDRAL.STONES_PER_BAY,
      percent: (2_328 / CATHEDRAL.STONES_PER_BAY) * 100,
    });
  });

  it("formats log timestamps cleanly", () => {
    const now = Date.parse("2026-12-18T00:10:00Z");
    expect(formatLogTime("2026-12-18T00:09:40Z", now)).toBe("just now");
    expect(formatLogTime("2026-12-18T00:00:00Z", now)).toBe("10m ago");
    expect(formatLogTime("2026-12-17T22:45:00Z", now)).toBe("22:45 UTC");
  });
});
