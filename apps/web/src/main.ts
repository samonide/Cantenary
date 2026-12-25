import { calculateHorizonYear, generateMilestoneSvg, type WorldState } from "@cantenary/engine";
import "@fontsource/eb-garamond/400.css";
import "@fontsource/eb-garamond/400-italic.css";
import { NaveAudioEngine } from "./audio-engine.js";
import { awayMessage, daylightAt, fractionalYear, gravesAt, masonAt, seasonOf, type Visit } from "./chronicle.js";
import { formatCountdown, nextStoneAt } from "./hud-helpers.js";
import { WinterScene, type View } from "./scene/winter-scene.js";
import "./style.css";
import { startWorldClient } from "./world-client.js";

const VISIT_KEY = "cantenary:visit";
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvasMount = byId("canvas-mount");
const fallbackMount = byId("fallback-mount");
const summary = byId("sr-summary");
const total = byId("hud-total");
const horizon = byId("hud-horizon");
const away = byId("hud-away");
const note = byId("hud-note");
const next = byId("hud-next");
const status = byId("hud-status");
const audioButton = byId<HTMLButtonElement>("btn-audio");
const stepButton = byId<HTMLButtonElement>("btn-step");
const viewButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-view]"));

const touch = window.matchMedia("(pointer: coarse)").matches;
const params = new URLSearchParams(window.location.search);
const numbers = new Intl.NumberFormat("en-US");
const audio = new NaveAudioEngine();

let world: WorldState | null = null;
let scene: WinterScene | null = null;
let view: View = "walk";

const readVisit = (): Visit | null => {
  try {
    return JSON.parse(localStorage.getItem(VISIT_KEY) ?? "null") as Visit | null;
  } catch {
    return null;
  }
};
const saveVisit = (count: number) => {
  try {
    localStorage.setItem(VISIT_KEY, JSON.stringify({ count, at: Date.now() } satisfies Visit));
  } catch {
    // Private mode: the visit is simply not remembered.
  }
};

const nowMs = () => client.getServerNowSeconds() * 1000;
const currentYear = () => fractionalYear(nowMs());

/** `?hour=` and `?month=` (1-12) preview other skies. */
function updateSky(): void {
  const now = new Date();
  const hour = params.has("hour") ? Number(params.get("hour")) : now.getHours() + now.getMinutes() / 60;
  const month = params.has("month") ? Number(params.get("month")) - 1 : now.getMonth();
  scene?.setSky(daylightAt(hour), seasonOf(month));
}

function ordinal(index: number): string {
  return ORDINALS[index] ?? `${index + 1}th`;
}

function noteText(latest: number): string {
  const year = currentYear();
  if (view === "walk") {
    const metres = scene?.metresIn ?? 0;
    return metres > 0 ? `${metres} metres in. Where the stone stops, keep going.` : touch ? "Drag to look. Hold the arrow to walk in." : "Drag to look. W A S D to walk in.";
  }
  if (view === "field") return "This is all there is, so far.";
  if (view === "mason") {
    const mason = masonAt(year);
    const phase = scene?.phase ? `, ${scene.phase}` : "";
    return `${mason.name}, the ${ordinal(mason.index)} mason, ${mason.age} years old${phase}. Stone ${numbers.format(latest)}.`;
  }
  const dead = gravesAt(year).map((m) => `${m.name} ${m.from}–${m.to}`);
  return dead.length ? `${dead.join(" · ")}. One plot is open.` : "No one lies here yet.";
}

function tick(): void {
  if (!world || document.hidden) return;
  note.textContent = noteText(world.count);
  const due = nextStoneAt(Date.parse(world.latest.placedAt), world.meta.pacingSeconds);
  next.textContent = formatCountdown(due, nowMs()).replace("Next in", "Next stone in");
}

function show(updated: WorldState): void {
  world = updated;
  const { count } = updated;
  const { targetTotal, pacingSeconds } = updated.meta;
  const year = calculateHorizonYear(count, targetTotal, pacingSeconds, new Date(nowMs()).toISOString());
  total.textContent = `${numbers.format(count)} of ${numbers.format(targetTotal)} stones, one a day`;
  horizon.textContent = `finished around the year ${numbers.format(year)}`;
  summary.textContent = `Cantenary: a cathedral built one stone a day. ${numbers.format(count)} of ${numbers.format(targetTotal)} stones laid.`;
  scene?.setStones(count, targetTotal, currentYear());
  saveVisit(count);
  tick();
  if (!fallbackMount.hidden) showFallback();
}

function showFallback(): void {
  canvasMount.hidden = true;
  fallbackMount.hidden = false;
  fallbackMount.innerHTML = generateMilestoneSvg(world);
}

function setView(chosen: View): void {
  view = chosen;
  for (const button of viewButtons) button.setAttribute("aria-pressed", String(button.dataset.view === chosen));
  stepButton.hidden = chosen !== "walk";
  scene?.setView(chosen);
  tick();
}

function toggleAudio(): void {
  const muted = audio.toggle();
  audioButton.setAttribute("aria-pressed", String(!muted));
  if (!muted) window.setTimeout(() => audio.triggerBell(), 600);
}

let greeted = false;
/** On arrival: what was laid since last time, and the newest stone raised once more. */
function greet(count: number): void {
  if (greeted) return;
  greeted = true;
  const message = awayMessage(readVisit(), count, Date.now());
  if (message) {
    away.textContent = message;
    window.setTimeout(() => away.classList.add("shown"), 1500);
    window.setTimeout(() => away.classList.remove("shown"), 11_000);
  }
  window.setTimeout(() => scene?.hoist(), 4000);
}

const client = startWorldClient({
  onStatus: (state) => {
    status.hidden = state === "live";
  },
  onWorld: (updated) => {
    greet(updated.count);
    show(updated);
  },
  onStoneCommit: (payload, stone) => {
    if (!world) return;
    show({
      ...world,
      count: payload.count,
      latest: payload.latest,
      committedStones: stone ? [...world.committedStones, stone] : world.committedStones,
    });
    scene?.hoist();
  },
});

try {
  scene = new WinterScene({
    container: canvasMount,
    onSound: (sound) => {
      if (sound === "chisel") audio.triggerChisel();
      else if (sound === "hoist") audio.triggerHoistDescent();
      else {
        audio.triggerStoneContact();
        audio.triggerBell();
      }
    },
    onContextLost: showFallback,
    onContextRestored: () => {
      fallbackMount.hidden = true;
      canvasMount.hidden = false;
    },
  });
  updateSky();
} catch (error) {
  console.warn("WebGL2 unavailable, showing the still drawing", error);
  showFallback();
}

for (const button of viewButtons) {
  button.addEventListener("click", () => setView(button.dataset.view as View));
}
audioButton.addEventListener("click", toggleAudio);
stepButton.addEventListener("pointerdown", (e) => {
  stepButton.setPointerCapture(e.pointerId);
  scene?.setStepping(true);
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
  stepButton.addEventListener(type, () => scene?.setStepping(false));
}
window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  if (e.key.toLowerCase() === "m") toggleAudio();
  const chosen = viewButtons[Number(e.key) - 1]?.dataset.view;
  if (chosen) setView(chosen as View);
});
document.addEventListener("visibilitychange", () => audio.setDocumentHidden(document.hidden));
window.setInterval(tick, 1000);
window.setInterval(updateSky, 60_000);
