import {
  calculateHorizonYear,
  CATHEDRAL,
  generateMilestoneSvg,
  getRecentStones,
  type ApiStatePayload,
  type LatestStoneSummary,
  type WorldState,
} from "@cantenary/engine";
import "@fontsource/cinzel/500.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/instrument-sans/400.css";
import { NaveAudioEngine } from "./audio-engine.js";
import { CathedralScene, type CameraViewMode } from "./cathedral-scene.js";
import {
  formatBayProgress,
  formatCountdown,
  formatLogTime,
  resolveGlobalShortcut,
} from "./hud-helpers.js";
import "./style.css";
import { startWorldClient, type ConnectionStatus } from "./world-client.js";

const canvasMount = document.getElementById("canvas-mount")!;
const fallbackMount = document.getElementById("fallback-mount")!;
const srSummary = document.getElementById("sr-summary")!;
const hudLatest = document.getElementById("hud-latest")!;
const hudPacing = document.getElementById("hud-pacing")!;
const hudDot = document.getElementById("hud-dot")!;
const hudStatusText = document.getElementById("hud-status-text")!;
const hudTotalHorizon = document.getElementById("hud-total-horizon")!;

const btnAudio = document.getElementById("btn-audio") as HTMLButtonElement;
const iconAudioMuted = document.getElementById("icon-audio-muted")!;
const iconAudioActive = document.getElementById("icon-audio-active")!;
const btnChronicle = document.getElementById("btn-chronicle") as HTMLButtonElement;
const chronicleScrubDot = document.getElementById("chronicle-scrub-dot")!;
const chroniclePanel = document.getElementById("chronicle-panel")!;
const btnChronicleClose = document.getElementById("btn-chronicle-close") as HTMLButtonElement;
const chronicleBayLabel = document.getElementById("chronicle-bay-label")!;
const chronicleBayCount = document.getElementById("chronicle-bay-count")!;
const chronicleBayBar = document.getElementById("chronicle-bay-bar")!;
const chronicleBaySub = document.getElementById("chronicle-bay-sub")!;
const presetButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".chronicle-presets [data-view]"),
);
const chronicleScrubStatus = document.getElementById("chronicle-scrub-status")!;
const chronicleScrub = document.getElementById("chronicle-scrub") as HTMLInputElement;
const btnScrubPlay = document.getElementById("btn-scrub-play") as HTMLButtonElement;
const btnScrubLive = document.getElementById("btn-scrub-live") as HTMLButtonElement;
const chronicleRecentList = document.getElementById("chronicle-recent-list")!;

let currentWorld: WorldState | null = null;
let scene: CathedralScene | null = null;
let usingFallback = false;

let latestPlacedAtMs = Number.NaN;
let pacingSeconds = 600;
let demoPacingFlag: boolean | undefined;
let countdownTimer: number | null = null;

let liveCount = 48_240;
let liveTargetTotal = 5_000_000;
let liveHorizonYear = 2120;
let scrubTick: number | null = null;
let pendingLiveCommits = 0;
let recentStones: LatestStoneSummary[] = [];

let playRafId: number | null = null;
let playIntervalId: number | null = null;

const audioEngine = new NaveAudioEngine();
const numFmt = new Intl.NumberFormat("en-US");
const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

function formatPacingBase(pacingSec: number, demoPacing?: boolean): string {
  const base = `1 stone / ${pacingSec}s`;
  return demoPacing ? `Demo pacing: ${base}` : base;
}

function renderPacingText(): void {
  const base = formatPacingBase(pacingSeconds, demoPacingFlag);
  const nextAtMs = latestPlacedAtMs + pacingSeconds * 1000;
  const countdown = formatCountdown(nextAtMs, client.getServerNowSeconds() * 1000);
  hudPacing.textContent = `${base} · ${countdown}`;
}

function stopCountdownTimer(): void {
  if (countdownTimer !== null) {
    window.clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function startCountdownTimer(): void {
  stopCountdownTimer();
  if (document.hidden) return;
  renderPacingText();
  countdownTimer = window.setInterval(renderPacingText, 1000);
}

function renderBayProgress(displayedCount: number): void {
  const prog = formatBayProgress(displayedCount);
  const bayStr = `Bay ${String(prog.bay).padStart(2, "0")}`;
  const isAtLive = scrubTick === null;
  chronicleBayLabel.textContent = isAtLive ? `${bayStr} · Active` : `${bayStr} · History`;
  chronicleBayCount.textContent = `${numFmt.format(prog.stepInBay)} / ${numFmt.format(prog.totalPerBay)}`;
  chronicleBayBar.setAttribute("aria-valuenow", String(prog.stepInBay));
  chronicleBayBar.setAttribute("aria-valuemax", String(prog.totalPerBay));
  chronicleBayBar.style.width = `${prog.percent.toFixed(1)}%`;
  chronicleBaySub.textContent = `${numFmt.format(displayedCount)} / ${numFmt.format(liveTargetTotal)} stones · Est. ${liveHorizonYear}`;
}

function renderScrubUi(): void {
  const isScrubbing = scrubTick !== null;
  chronicleScrubDot.hidden = !isScrubbing;
  btnScrubLive.disabled = !isScrubbing;
  btnScrubLive.classList.toggle("is-active", isScrubbing);
  btnScrubLive.textContent =
    isScrubbing && pendingLiveCommits > 0
      ? `Return to Live (+${pendingLiveCommits})`
      : "Return to Live";

  if (!isScrubbing) {
    chronicleScrub.value = String(liveCount);
    chronicleScrubStatus.textContent = "Live";
    chronicleScrubStatus.className = "chronicle-status-live";
    renderBayProgress(liveCount);
  } else {
    const tick = scrubTick!;
    const bay = tick <= 0 ? 1 : Math.floor((tick - 1) / CATHEDRAL.STONES_PER_BAY) + 1;
    chronicleScrub.value = String(tick);
    chronicleScrubStatus.textContent = `Replay · Stone ${numFmt.format(tick)} · Bay ${String(bay).padStart(2, "0")}`;
    chronicleScrubStatus.className = "chronicle-status-replay";
    renderBayProgress(tick);
  }
}

function renderRecentLog(serverNowMs: number): void {
  chronicleRecentList.replaceChildren();
  for (const item of recentStones) {
    const li = document.createElement("li");
    li.className = "chronicle-log-item";

    const mainSpan = document.createElement("span");
    mainSpan.className = "chronicle-log-main";

    const idSpan = document.createElement("span");
    idSpan.className = "chronicle-log-id";
    const tickNum = Number.parseInt(item.stoneId.replace(/^S-0*/, ""), 10);
    idSpan.textContent = Number.isFinite(tickNum) ? `#${numFmt.format(tickNum)}` : item.stoneId;

    const bayStr = `Bay ${String(item.bay).padStart(2, "0")}`;
    const metaText = document.createTextNode(` · ${bayStr} · ${item.pier} · ${item.type}`);
    mainSpan.append(idSpan, metaText);

    const timeSpan = document.createElement("span");
    timeSpan.className = "chronicle-log-time";
    timeSpan.textContent = formatLogTime(item.placedAt, serverNowMs);

    li.append(mainSpan, timeSpan);
    chronicleRecentList.append(li);
  }
}

function stopScrubPlayback(): void {
  if (playRafId !== null) {
    window.cancelAnimationFrame(playRafId);
    playRafId = null;
  }
  if (playIntervalId !== null) {
    window.clearInterval(playIntervalId);
    playIntervalId = null;
  }
  btnScrubPlay.textContent = "Play";
  btnScrubPlay.setAttribute("aria-pressed", "false");
}

function applyScrubTick(nextTick: number): void {
  const clamped = Math.max(0, Math.min(liveCount, Math.round(nextTick)));
  scrubTick = clamped;
  scene?.setScrubTick(clamped);
  renderScrubUi();
}

function returnToLive(): void {
  stopScrubPlayback();
  scrubTick = null;
  pendingLiveCommits = 0;
  scene?.setScrubTick(null);
  renderScrubUi();
}

function startScrubPlayback(): void {
  stopScrubPlayback();
  const startTick = scrubTick === null || scrubTick >= liveCount ? 0 : scrubTick;
  applyScrubTick(startTick);
  btnScrubPlay.textContent = "Pause";
  btnScrubPlay.setAttribute("aria-pressed", "true");

  if (motionQuery.matches) {
    // Under prefers-reduced-motion: reduce, advance in discrete 1,000-stone jumps every 0.5s
    let current = startTick;
    playIntervalId = window.setInterval(() => {
      current = Math.min(liveCount, current + 1000);
      if (current >= liveCount) {
        scene?.flushScrubShadow();
        returnToLive();
        return;
      }
      applyScrubTick(current);
    }, 500);
    return;
  }

  const totalSweepMs = 24_000;
  const startFrac = liveCount > 0 ? startTick / liveCount : 0;
  // Slightly slower across the final active bay so the upper courses read clearly
  const initialProgress =
    startFrac <= 0.88 ? (startFrac / 0.88) * 0.72 : 0.72 + ((startFrac - 0.88) / 0.12) * 0.28;
  const startTimeMs = performance.now() - initialProgress * totalSweepMs;

  const stepPlay = (nowMs: number) => {
    const p = Math.min(1, (nowMs - startTimeMs) / totalSweepMs);
    const easedFrac = p < 0.72 ? (p / 0.72) * 0.88 : 0.88 + ((p - 0.72) / 0.28) * 0.12;
    const targetTick = Math.round(easedFrac * liveCount);
    if (p >= 1 || targetTick >= liveCount) {
      scene?.flushScrubShadow();
      returnToLive();
      return;
    }
    applyScrubTick(targetTick);
    playRafId = window.requestAnimationFrame(stepPlay);
  };
  playRafId = window.requestAnimationFrame(stepPlay);
}

function updateHud(
  count: number,
  targetTotal: number,
  pacingSec: number,
  latest: { bay: number; pier: string; type: string; placedAt: string },
  referenceIso: string,
  demoPacing?: boolean,
): void {
  liveCount = count;
  liveTargetTotal = targetTotal;
  pacingSeconds = pacingSec;
  demoPacingFlag = demoPacing;
  latestPlacedAtMs = Date.parse(latest.placedAt);
  liveHorizonYear = calculateHorizonYear(count, targetTotal, pacingSec, referenceIso);

  const bayLabel = `Bay ${String(latest.bay).padStart(2, "0")}`;
  const pierLabel = latest.pier === "Center" ? "Center" : `Pier ${latest.pier}`;
  const countFmt = numFmt.format(count);
  const targetFmt = numFmt.format(targetTotal);

  hudLatest.textContent = `Latest stone · ${bayLabel} · ${pierLabel} · ${latest.type} #${countFmt}`;
  renderPacingText();
  hudTotalHorizon.textContent = `${countFmt} / ${targetFmt} stones · Est. ${liveHorizonYear}`;
  srSummary.textContent = `Cantenary: a shared gothic limestone nave built stone by stone. Currently at ${countFmt} of ${targetFmt} stones.`;

  chronicleScrub.max = String(count);
  renderScrubUi();
}

function updateStatus(status: ConnectionStatus): void {
  hudDot.dataset.state = status;
  hudStatusText.textContent = status === "live" ? "Live" : "Reconnecting";
}

function showFallback(): void {
  usingFallback = true;
  canvasMount.hidden = true;
  fallbackMount.hidden = false;
  const fallbackSvgUrl = client.getFallbackSvgUrl();
  if (fallbackSvgUrl) {
    fallbackMount.innerHTML = `<img src="${fallbackSvgUrl}" alt="Cantenary cathedral elevation" style="width:100%;height:100%;object-fit:cover;display:block;" />`;
  } else {
    fallbackMount.innerHTML = generateMilestoneSvg(currentWorld);
  }
}

function hideFallback(): void {
  usingFallback = false;
  fallbackMount.hidden = true;
  canvasMount.hidden = false;
}

function setChronicleOpen(open: boolean): void {
  chroniclePanel.hidden = !open;
  chroniclePanel.setAttribute("aria-hidden", open ? "false" : "true");
  chroniclePanel.inert = !open;
  btnChronicle.setAttribute("aria-expanded", open ? "true" : "false");
  scene?.setChronicleOpen(open);
}

function toggleAudio(): void {
  const muted = audioEngine.toggle();
  btnAudio.setAttribute("aria-pressed", muted ? "false" : "true");
  btnAudio.setAttribute("aria-label", muted ? "Enable nave soundscape" : "Mute nave soundscape");
  iconAudioMuted.hidden = !muted;
  iconAudioActive.hidden = muted;
}

function toggleScrubPlayback(): void {
  if (playRafId !== null || playIntervalId !== null) {
    stopScrubPlayback();
    scene?.flushScrubShadow();
  } else {
    startScrubPlayback();
  }
}

chroniclePanel.inert = true;

btnAudio.addEventListener("click", () => {
  toggleAudio();
});

btnChronicle.addEventListener("click", () => {
  setChronicleOpen(chroniclePanel.hidden);
});

btnChronicleClose.addEventListener("click", () => {
  setChronicleOpen(false);
  btnChronicle.focus();
});

window.addEventListener("keydown", (ev) => {
  const targetEl = ev.target instanceof Element ? ev.target : null;
  const editableAncestor = Boolean(
    targetEl?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])"),
  );
  const interactiveAncestor = Boolean(
    targetEl?.closest(
      "button, input, textarea, select, [contenteditable]:not([contenteditable='false'])",
    ),
  );
  const action = resolveGlobalShortcut(
    {
      key: ev.key,
      code: ev.code,
      metaKey: ev.metaKey,
      ctrlKey: ev.ctrlKey,
      altKey: ev.altKey,
      repeat: ev.repeat,
      tagName: targetEl?.tagName,
      isContentEditable:
        editableAncestor || (targetEl instanceof HTMLElement && targetEl.isContentEditable),
      hasInteractiveAncestor: interactiveAncestor,
    },
    !chroniclePanel.hidden,
  );

  if (action === "close-chronicle") {
    setChronicleOpen(false);
    btnChronicle.focus();
  } else if (action === "toggle-chronicle") {
    const nextOpen = chroniclePanel.hidden;
    setChronicleOpen(nextOpen);
    if (!nextOpen) {
      btnChronicle.focus();
    }
  } else if (action === "toggle-audio") {
    toggleAudio();
  } else if (action === "toggle-play") {
    ev.preventDefault();
    toggleScrubPlayback();
  }
});

for (const btn of presetButtons) {
  btn.addEventListener("click", () => {
    const mode = (btn.dataset.view ?? "active-bay") as CameraViewMode;
    for (const b of presetButtons) {
      b.setAttribute("aria-pressed", b === btn ? "true" : "false");
    }
    scene?.setCameraView(mode);
  });
}

chronicleScrub.addEventListener("input", () => {
  stopScrubPlayback();
  applyScrubTick(Number(chronicleScrub.value));
});

chronicleScrub.addEventListener("change", () => {
  scene?.flushScrubShadow();
});

chronicleScrub.addEventListener("pointerup", () => {
  scene?.flushScrubShadow();
});

chronicleScrub.addEventListener("keydown", (ev) => {
  if (ev.key === "PageUp" || ev.key === "PageDown") {
    ev.preventDefault();
    stopScrubPlayback();
    const delta = ev.key === "PageUp" ? 250 : -250;
    const base = scrubTick ?? liveCount;
    applyScrubTick(base + delta);
    scene?.flushScrubShadow();
  }
});

btnScrubPlay.addEventListener("click", () => {
  toggleScrubPlayback();
});

btnScrubLive.addEventListener("click", () => {
  returnToLive();
});

document.addEventListener("visibilitychange", () => {
  audioEngine.setDocumentHidden(document.hidden);
  if (document.hidden) {
    stopCountdownTimer();
    if (playRafId !== null || playIntervalId !== null) {
      stopScrubPlayback();
    }
  } else {
    startCountdownTimer();
  }
});

const client = startWorldClient({
  onStatus: updateStatus,
  onWorld: (world, serverNowMs) => {
    currentWorld = world;
    recentStones = getRecentStones(world, 10);
    updateHud(
      world.count,
      world.meta.targetTotal,
      world.meta.pacingSeconds,
      world.latest,
      new Date(serverNowMs).toISOString(),
      world.meta.demoPacing,
    );
    renderRecentLog(serverNowMs);
    startCountdownTimer();
    if (usingFallback) {
      showFallback();
    } else if (scene) {
      scene.setWorld(world);
    }
  },
  onStoneCommit: (payload: ApiStatePayload, stone, serverNowMs) => {
    if (scrubTick !== null) {
      pendingLiveCommits += 1;
    }
    if (payload.recent && payload.recent.length > 0) {
      recentStones = payload.recent.slice(0, 10);
    } else {
      const seen = new Set<string>([payload.latest.stoneId]);
      const next = [payload.latest];
      for (const item of recentStones) {
        if (!seen.has(item.stoneId) && next.length < 10) {
          seen.add(item.stoneId);
          next.push(item);
        }
      }
      recentStones = next;
    }

    updateHud(
      payload.count,
      payload.targetTotal,
      payload.pacingSeconds,
      payload.latest,
      new Date(serverNowMs).toISOString(),
      payload.demoPacing,
    );
    renderRecentLog(serverNowMs);
    startCountdownTimer();

    if (currentWorld && stone) {
      currentWorld = {
        ...currentWorld,
        count: payload.count,
        latest: payload.latest,
        cursor: {
          bay: payload.latest.bay,
          stepInBay: currentWorld.cursor.stepInBay + 1,
        },
        committedStones: [...currentWorld.committedStones, stone],
      };
      if (usingFallback) {
        showFallback();
      } else if (scene) {
        scene.appendLiveStone(stone, currentWorld);
      }
    }
  },
});

try {
  scene = new CathedralScene({
    container: canvasMount,
    getServerNowSeconds: () => client.getServerNowSeconds(),
    onContextLost: () => {
      showFallback();
    },
    onContextRestored: () => {
      hideFallback();
    },
    onAudioEvent: (ev) => {
      if (ev === "hoist") {
        audioEngine.triggerHoistDescent();
      } else {
        audioEngine.triggerStoneContact();
      }
    },
  });
  // Expose lightweight diagnostic handle for automated Milestone 0 budget checks
  (window as unknown as { __cantenaryScene?: CathedralScene }).__cantenaryScene = scene;
} catch {
  showFallback();
}
