import { generateMilestoneSvg, type WorldState } from "@cantenary/engine";
import "@fontsource/eb-garamond/400.css";
import "@fontsource/eb-garamond/400-italic.css";
import { NaveAudioEngine } from "./audio-engine.js";
import { awayMessage, fractionalYear, seasonOf, type Visit } from "./chronicle.js";
import { formatCountdown, nextStoneAt } from "./hud-helpers.js";
import { Film } from "./scene/film.js";
import { CAPTIONS, linesFor, middle, presence } from "./story.js";
import "./style.css";
import { startWorldClient } from "./world-client.js";

const VISIT_KEY = "cantenary:visit";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvasMount = byId("canvas-mount");
const fallbackMount = byId("fallback-mount");
const words = byId("words");
const rail = byId("rail");
const away = byId("away");
const next = byId("next");
const here = byId("here");
const status = byId("status");
const hint = byId("hint");
const audioButton = byId<HTMLButtonElement>("btn-audio");

const params = new URLSearchParams(window.location.search);
const audio = new NaveAudioEngine();
let world: WorldState | null = null;
let film: Film | null = null;

// --- the words -------------------------------------------------------------

const captions = CAPTIONS.map((caption) => {
  const section = byId(`c-${caption.id}`);
  section.dataset.place = caption.place;
  section.classList.toggle("on-snow", caption.onSnow === true);
  const tick = document.createElement("button");
  tick.type = "button";
  tick.dataset.label = caption.label;
  tick.setAttribute("aria-label", caption.label);
  tick.addEventListener("click", () => window.scrollTo({ top: middle(caption) * scrollLength(), behavior: "smooth" }));
  rail.append(tick);
  return { caption, section, tick, title: section.querySelector("h1, h2")!, text: section.querySelector("p")! };
});

function scrollLength(): number {
  return document.documentElement.scrollHeight - window.innerHeight;
}

function onScroll(): void {
  const progress = Math.min(1, Math.max(0, window.scrollY / Math.max(1, scrollLength())));
  if (film) film.scrollTo(progress);
  else caption(progress);
}

/** The words keep time with the camera, which glides after the scroll. */
function caption(progress: number): void {
  let current = captions[0]!;
  for (const c of captions) {
    const shown = presence(c.caption, progress);
    c.section.style.opacity = String(shown);
    c.section.style.visibility = shown > 0 ? "visible" : "hidden";
    c.section.style.setProperty("--drift", String((middle(c.caption) - progress) * 10));
    if (progress >= c.caption.from) current = c;
  }
  for (const c of captions) c.tick.setAttribute("aria-current", String(c === current));
  hint.classList.toggle("gone", progress > 0.01);
}

// --- the ledger ------------------------------------------------------------

function readVisit(): Visit | null {
  try {
    return JSON.parse(localStorage.getItem(VISIT_KEY) ?? "null") as Visit | null;
  } catch {
    return null;
  }
}

function saveVisit(count: number): void {
  try {
    localStorage.setItem(VISIT_KEY, JSON.stringify({ count, at: Date.now() } satisfies Visit));
  } catch {
    // Private mode: the visit is simply not remembered.
  }
}

const nowMs = () => client.getServerNowSeconds() * 1000;

function show(updated: WorldState): void {
  if (!world) away.textContent = awayMessage(readVisit(), updated.count, Date.now()) ?? "";
  world = updated;
  const now = nowMs();
  const lines = linesFor(updated, now);
  for (const { caption, title, text } of captions) {
    title.textContent = lines[caption.id]!.title;
    text.textContent = lines[caption.id]!.text;
  }
  film?.setStones(updated.count, updated.meta.targetTotal, fractionalYear(now));
  if (film) {
    // the wall runs off to one side: the words go where there is clear snow, or else up in the sky
    const [wall, open] = film.side > 0 ? ["right", "left"] : ["left", "right"];
    for (const [id, side] of [["c-mason", wall], ["c-stone", open]] as const) {
      const section = byId(id);
      section.dataset.place = film.crowded ? `high-${open}` : `low-${side}`;
      section.classList.toggle("on-snow", !film.crowded);
    }
  }
  saveVisit(updated.count);
  tick();
  if (!fallbackMount.hidden) showFallback();
}

function tick(): void {
  if (!world || document.hidden) return;
  const due = nextStoneAt(Date.parse(world.latest.placedAt), world.meta.pacingSeconds);
  next.textContent = formatCountdown(due, nowMs()).replace("Next in", "The next goes up in");
  const clock = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  here.textContent = `It is ${clock} where you are. Come back tomorrow and there will be one more.`;
}

/** `?hour=` and `?month=` (1-12) preview other times of day and year. */
function updateHome(): void {
  const now = new Date();
  const hour = params.has("hour") ? Number(params.get("hour")) : now.getHours() + now.getMinutes() / 60;
  const month = params.has("month") ? Number(params.get("month")) - 1 : now.getMonth();
  const season = seasonOf(month);
  words.classList.toggle("snowing", season === "winter" && film !== null);
  film?.setHome(hour, season);
}

function showFallback(): void {
  canvasMount.hidden = true;
  fallbackMount.hidden = false;
  fallbackMount.innerHTML = generateMilestoneSvg(world);
}

const client = startWorldClient({
  onStatus: (state) => {
    status.hidden = state === "live";
  },
  onWorld: show,
  onStoneCommit: (payload, stone) => {
    if (!world) return;
    show({
      ...world,
      count: payload.count,
      latest: payload.latest,
      committedStones: stone ? [...world.committedStones, stone] : world.committedStones,
    });
  },
});

// --- the picture -----------------------------------------------------------

try {
  film = new Film({
    container: canvasMount,
    onProgress: caption,
    onSound: (sound) => {
      if (sound === "haul") audio.triggerHaul();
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
  updateHome();
} catch (error) {
  console.warn("WebGL2 unavailable, showing the still drawing", error);
  showFallback();
}
words.hidden = false;
caption(0);
onScroll();

function toggleAudio(): void {
  const muted = audio.toggle();
  audioButton.setAttribute("aria-pressed", String(!muted));
  if (!muted) window.setTimeout(() => audio.triggerBell(), 600);
}

audioButton.addEventListener("click", toggleAudio);
window.addEventListener("scroll", onScroll, { passive: true });
window.addEventListener("resize", onScroll);
window.addEventListener("keydown", (e) => {
  if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && e.key.toLowerCase() === "m") toggleAudio();
});
document.addEventListener("click", (e) => {
  if (!(e.target as Element).closest("button")) film?.call();
});
const title = document.title;
document.addEventListener("visibilitychange", () => {
  audio.setDocumentHidden(document.hidden);
  document.title = document.hidden ? "The dog noticed you left" : title;
});
window.setInterval(tick, 1000);
window.setInterval(updateHome, 60_000);
