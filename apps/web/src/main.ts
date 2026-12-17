import { getConstructionSite, type WorldState } from "@cantenary/engine";
import { CathedralScene } from "./cathedral-scene.js";
import { renderFallbackSvg } from "./fallback-svg.js";
import "./style.css";
import { startWorldPolling, type ConnectionStatus } from "./world-client.js";

const canvasMount = document.getElementById("canvas-mount")!;
const fallbackMount = document.getElementById("fallback-mount")!;
const hudLatest = document.getElementById("hud-latest")!;
const hudPacing = document.getElementById("hud-pacing")!;
const hudDot = document.getElementById("hud-dot")!;
const hudTotal = document.getElementById("hud-total")!;
const hudHorizon = document.getElementById("hud-horizon")!;

let currentWorld: WorldState | null = null;
let scene: CathedralScene | null = null;
let usingFallback = false;

function formatInterval(seconds: number): string {
  if (seconds < 60) return `1 stone / ${seconds}s`;
  const mins = Math.round(seconds / 60);
  return `1 stone / ${mins} min`;
}

function updateHud(world: WorldState): void {
  const site = getConstructionSite(world);
  const newest = site.newestStone;
  const numFmt = new Intl.NumberFormat("en-US");

  if (newest) {
    const bayLabel = `Bay ${String(newest.bay).padStart(2, "0")}`;
    hudLatest.textContent = `${bayLabel} · ${newest.part} · Ashlar #${numFmt.format(newest.tick)}`;
  } else {
    hudLatest.textContent = "Bay 01 · Foundation · Awaiting first stone";
  }

  hudPacing.textContent = formatInterval(world.meta.tickIntervalSeconds);
  hudTotal.textContent = `${numFmt.format(world.tick)} stones`;
  hudHorizon.textContent = `Est. ${world.meta.horizonYear}`;
}

function updateStatus(status: ConnectionStatus): void {
  hudDot.dataset.state = status;
}

function activateFallback(): void {
  usingFallback = true;
  canvasMount.hidden = true;
  fallbackMount.hidden = false;
  renderFallbackSvg(fallbackMount, currentWorld);
}

try {
  scene = new CathedralScene(canvasMount, () => {
    scene = null;
    activateFallback();
  });
} catch {
  activateFallback();
}

startWorldPolling({
  pollIntervalMs: 30_000,
  onStatus: updateStatus,
  onWorld: (world) => {
    currentWorld = world;
    updateHud(world);
    if (usingFallback) {
      renderFallbackSvg(fallbackMount, world);
    } else if (scene) {
      scene.setWorld(world);
    }
  },
});
