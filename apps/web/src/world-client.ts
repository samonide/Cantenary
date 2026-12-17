import { validateWorld, type WorldState } from "@cantenary/engine";

export const DEFAULT_GITHUB_RAW_URL =
  "https://raw.githubusercontent.com/samonide/Cantenary/main/world/state.json";

export type ConnectionStatus = "live" | "reconnecting";

export interface WorldClientOptions {
  pollIntervalMs?: number;
  onWorld: (world: WorldState) => void;
  onStatus: (status: ConnectionStatus) => void;
}

export function resolveWorldUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const queryUrl = params.get("world");
  if (queryUrl) return queryUrl;

  const envUrl = import.meta.env.VITE_WORLD_URL as string | undefined;
  if (envUrl) return envUrl;

  if (import.meta.env.DEV) {
    return "/world/state.json";
  }

  return DEFAULT_GITHUB_RAW_URL;
}

async function fetchWorldJson(url: string): Promise<WorldState> {
  const sep = url.includes("?") ? "&" : "?";
  // Cache-bust GitHub raw CDN while avoiding unnecessary per-second churn
  const bust = Math.floor(Date.now() / 15000);
  const res = await fetch(`${url}${sep}v=${bust}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching world state`);
  }
  const data = (await res.json()) as WorldState;
  validateWorld(data);
  return data;
}

export function startWorldPolling(options: WorldClientOptions): () => void {
  const primaryUrl = resolveWorldUrl();
  const fallbackUrl = `${import.meta.env.BASE_URL}world/state.json`;
  const pollIntervalMs = options.pollIntervalMs ?? 30_000;

  let stopped = false;
  let lastTick = -1;
  let timerId: number | null = null;

  const poll = async () => {
    if (stopped) return;
    try {
      const world = await fetchWorldJson(primaryUrl);
      if (stopped) return;
      options.onStatus("live");
      if (world.tick !== lastTick) {
        lastTick = world.tick;
        options.onWorld(world);
      }
    } catch {
      if (stopped) return;
      // On first load, fall back to bundled snapshot if GitHub raw is temporarily unreachable
      if (lastTick === -1 && primaryUrl !== fallbackUrl) {
        try {
          const fallbackWorld = await fetchWorldJson(fallbackUrl);
          if (!stopped) {
            lastTick = fallbackWorld.tick;
            options.onWorld(fallbackWorld);
          }
        } catch {
          // Remain in reconnecting state until next poll
        }
      }
      options.onStatus("reconnecting");
    }

    if (!stopped) {
      timerId = window.setTimeout(poll, pollIntervalMs);
    }
  };

  void poll();

  return () => {
    stopped = true;
    if (timerId !== null) window.clearTimeout(timerId);
  };
}
