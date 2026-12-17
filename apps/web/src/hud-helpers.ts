import { CATHEDRAL } from "@cantenary/engine";

/**
 * Formats next-stone countdown synced to server time (§2.2):
 * - `!Number.isFinite(nextAtMs)` -> `"Awaiting stone"`
 * - `remainingSec > 0` -> `"Next in MM:SS"` (or `"Next in HH:MM:SS"` when `>= 3600s`)
 * - `-5 < remainingSec <= 0` -> `"Next in 00:00"`
 * - `remainingSec <= -5` -> `"Awaiting stone"`
 */
export function formatCountdown(nextAtMs: number, serverNowMs: number): string {
  if (!Number.isFinite(nextAtMs) || !Number.isFinite(serverNowMs)) {
    return "Awaiting stone";
  }
  const remainingSec = Math.ceil((nextAtMs - serverNowMs) / 1000);
  if (remainingSec <= -5) {
    return "Awaiting stone";
  }
  if (remainingSec <= 0) {
    return "Next in 00:00";
  }
  const hrs = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  if (hrs > 0) {
    return `Next in ${String(hrs).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `Next in ${mm}:${ss}`;
}

export function formatBayProgress(count: number): {
  bay: number;
  stepInBay: number;
  totalPerBay: number;
  percent: number;
} {
  if (count <= 0) {
    return {
      bay: 1,
      stepInBay: 0,
      totalPerBay: CATHEDRAL.STONES_PER_BAY,
      percent: 0,
    };
  }
  const bay = Math.floor((count - 1) / CATHEDRAL.STONES_PER_BAY) + 1;
  const stepInBay = ((count - 1) % CATHEDRAL.STONES_PER_BAY) + 1;
  return {
    bay,
    stepInBay,
    totalPerBay: CATHEDRAL.STONES_PER_BAY,
    percent: (stepInBay / CATHEDRAL.STONES_PER_BAY) * 100,
  };
}

/** Formats stone timestamp concisely as relative age if < 1h, else `HH:MM UTC`. */
export function formatLogTime(placedAtIso: string, serverNowMs: number): string {
  const placedMs = Date.parse(placedAtIso);
  if (!Number.isFinite(placedMs)) return "--:--";
  const diffSec = Math.max(0, Math.floor((serverNowMs - placedMs) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  const d = new Date(placedMs);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

export interface ShortcutKeyInput {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  tagName?: string;
  isContentEditable?: boolean;
  hasInteractiveAncestor?: boolean;
}

export type GlobalShortcutAction =
  | "toggle-chronicle"
  | "toggle-audio"
  | "toggle-play"
  | "close-chronicle";

const TEXT_ENTRY_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * Resolves global keyboard shortcuts (`C`, `M`, `Space`, `Escape`) while
 * respecting modifier keys, editable fields, and button focus semantics.
 */
export function resolveGlobalShortcut(
  input: ShortcutKeyInput,
  chronicleOpen: boolean,
): GlobalShortcutAction | null {
  if (input.metaKey || input.ctrlKey || input.altKey || input.repeat) {
    return null;
  }
  const tag = input.tagName?.toUpperCase() ?? "";
  if (TEXT_ENTRY_TAGS.has(tag) || input.isContentEditable) {
    return null;
  }

  if (input.key === "Escape") {
    return chronicleOpen ? "close-chronicle" : null;
  }

  const lower = input.key.toLowerCase();
  if (lower === "c") {
    return "toggle-chronicle";
  }
  if (lower === "m") {
    return "toggle-audio";
  }
  if (
    chronicleOpen &&
    (input.key === " " || input.code === "Space") &&
    tag !== "BUTTON" &&
    !input.hasInteractiveAncestor
  ) {
    return "toggle-play";
  }

  return null;
}
