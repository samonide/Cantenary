import {
  calculateHorizonYear,
  generateMilestoneSvg,
  type ApiStatePayload,
  type WorldState,
} from "@cantenary/engine";
import "@fontsource/cinzel/500.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/instrument-sans/400.css";
import { CathedralScene } from "./cathedral-scene.js";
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

let currentWorld: WorldState | null = null;
let scene: CathedralScene | null = null;
let usingFallback = false;

const numFmt = new Intl.NumberFormat("en-US");

function formatPacing(pacingSeconds: number, demoPacing?: boolean): string {
  const base = `1 stone / ${pacingSeconds}s`;
  return demoPacing ? `Demo pacing: ${base}` : base;
}

function updateHud(
  count: number,
  targetTotal: number,
  pacingSeconds: number,
  latest: { bay: number; pier: string; type: string },
  referenceIso: string,
  demoPacing?: boolean,
): void {
  const bayLabel = `Bay ${String(latest.bay).padStart(2, "0")}`;
  const pierLabel = latest.pier === "Center" ? "Center" : `Pier ${latest.pier}`;
  const countFmt = numFmt.format(count);
  const targetFmt = numFmt.format(targetTotal);
  const horizonYear = calculateHorizonYear(count, targetTotal, pacingSeconds, referenceIso);

  hudLatest.textContent = `Latest stone · ${bayLabel} · ${pierLabel} · ${latest.type} #${countFmt}`;
  hudPacing.textContent = formatPacing(pacingSeconds, demoPacing);
  hudTotalHorizon.textContent = `${countFmt} / ${targetFmt} stones · Est. ${horizonYear}`;
  srSummary.textContent = `Cantenary: a shared gothic limestone nave built stone by stone. Currently at ${countFmt} of ${targetFmt} stones.`;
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

const client = startWorldClient({
  onStatus: updateStatus,
  onWorld: (world, serverNowMs) => {
    currentWorld = world;
    updateHud(
      world.count,
      world.meta.targetTotal,
      world.meta.pacingSeconds,
      world.latest,
      new Date(serverNowMs).toISOString(),
      world.meta.demoPacing,
    );
    if (usingFallback) {
      showFallback();
    } else if (scene) {
      scene.setWorld(world);
    }
  },
  onStoneCommit: (payload: ApiStatePayload, stone, serverNowMs) => {
    updateHud(
      payload.count,
      payload.targetTotal,
      payload.pacingSeconds,
      payload.latest,
      new Date(serverNowMs).toISOString(),
      payload.demoPacing,
    );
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
  });
  // Expose lightweight diagnostic handle for automated Milestone 0 budget checks
  (window as unknown as { __cantenaryScene?: CathedralScene }).__cantenaryScene = scene;
} catch {
  showFallback();
}
