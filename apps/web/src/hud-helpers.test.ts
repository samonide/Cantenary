import { CATHEDRAL } from "@cantenary/engine";
import { describe, expect, it } from "vitest";
import {
  formatBayProgress,
  formatCountdown,
  formatLogTime,
  resolveGlobalShortcut,
} from "./hud-helpers.js";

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

  it("resolves global shortcuts with modifier, editable, and button-focus guards", () => {
    expect(resolveGlobalShortcut({ key: "c" }, false)).toBe("toggle-chronicle");
    expect(resolveGlobalShortcut({ key: "C" }, true)).toBe("toggle-chronicle");
    expect(resolveGlobalShortcut({ key: "m" }, false)).toBe("toggle-audio");
    expect(resolveGlobalShortcut({ key: "M" }, true)).toBe("toggle-audio");

    // Modifier keys & repeats are ignored
    expect(resolveGlobalShortcut({ key: "c", ctrlKey: true }, false)).toBeNull();
    expect(resolveGlobalShortcut({ key: "c", metaKey: true }, false)).toBeNull();
    expect(resolveGlobalShortcut({ key: "m", altKey: true }, false)).toBeNull();
    expect(resolveGlobalShortcut({ key: "c", repeat: true }, false)).toBeNull();

    // Editable targets are ignored
    expect(resolveGlobalShortcut({ key: "c", tagName: "INPUT" }, false)).toBeNull();
    expect(resolveGlobalShortcut({ key: "m", tagName: "TEXTAREA" }, true)).toBeNull();
    expect(resolveGlobalShortcut({ key: "c", tagName: "SELECT" }, false)).toBeNull();
    expect(resolveGlobalShortcut({ key: "m", tagName: "DIV", isContentEditable: true }, true)).toBeNull();

    // Space toggles playback only when Chronicle is open and focus is not on a button/input/editable
    expect(resolveGlobalShortcut({ key: " ", code: "Space" }, false)).toBeNull();
    expect(resolveGlobalShortcut({ key: " ", code: "Space" }, true)).toBe("toggle-play");
    expect(resolveGlobalShortcut({ key: " ", code: "Space", tagName: "BUTTON" }, true)).toBeNull();
    expect(
      resolveGlobalShortcut({ key: " ", code: "Space", tagName: "SPAN", hasInteractiveAncestor: true }, true),
    ).toBeNull();
    expect(resolveGlobalShortcut({ key: " ", code: "Space", tagName: "INPUT" }, true)).toBeNull();

    // Escape closes Chronicle only when open, even when an input (e.g. #chronicle-scrub) has focus
    expect(resolveGlobalShortcut({ key: "Escape" }, false)).toBeNull();
    expect(resolveGlobalShortcut({ key: "Escape" }, true)).toBe("close-chronicle");
    expect(resolveGlobalShortcut({ key: "Escape", tagName: "INPUT" }, true)).toBe("close-chronicle");
  });
});
