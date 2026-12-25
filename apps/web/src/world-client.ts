import {
  validateWorld,
  type ApiStatePayload,
  type Stone,
  type WorldState,
} from "@cantenary/engine";

export const DEFAULT_GITHUB_RAW_URL =
  "https://raw.githubusercontent.com/samonide/Cantenary/main/world/state.json";

export type ConnectionStatus = "live" | "reconnecting";

export interface WorldClientOptions {
  onWorld: (world: WorldState, serverNowMs: number) => void;
  onStoneCommit: (payload: ApiStatePayload, stone: Stone | undefined, serverNowMs: number) => void;
  onStatus: (status: ConnectionStatus) => void;
}

const BACKOFF_MS = [2_000, 4_000, 8_000, 15_000];

export function resolveApiBase(): string | null {
  const params = new URLSearchParams(window.location.search);
  const queryApi = params.get("api");
  if (queryApi) return queryApi.replace(/\/+$/, "");

  const envApi = (import.meta.env.VITE_API_BASE_URL ||
    import.meta.env.VITE_API_BASE) as string | undefined;
  if (envApi) return envApi.replace(/\/+$/, "");

  return null;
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

async function fetchJson<T>(url: string): Promise<T> {
  const sep = url.includes("?") ? "&" : "?";
  const bust = Math.floor(Date.now() / 15_000);
  const res = await fetch(`${url}${sep}v=${bust}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export interface WorldClientHandle {
  stop: () => void;
  getServerNowSeconds: () => number;
  getFallbackSvgUrl: () => string | null;
}

/**
 * Replays every missed committedStone with tick > lastCount in order so multi-commit
 * gaps during disconnects or polling intervals never drop stones.
 */
export function replayMissedCommittedStones(
  world: WorldState,
  lastCount: number,
  serverNowIso: string,
  serverNowMs: number,
  onStoneCommit: (payload: ApiStatePayload, stone: Stone | undefined, serverNowMs: number) => void,
): number {
  const missed = world.committedStones.filter((s) => s.tick > lastCount);
  let cursorCount = lastCount;
  for (const stone of missed) {
    cursorCount = stone.tick;
    onStoneCommit(
      {
        count: stone.tick,
        targetTotal: world.meta.targetTotal,
        pacingSeconds: world.meta.pacingSeconds,
        startedAt: world.meta.startedAt,
        serverNow: serverNowIso,
        ...(world.meta.demoPacing ? { demoPacing: true } : {}),
        latest: {
          stoneId: stone.id,
          bay: stone.bay,
          pier: stone.pier,
          type: stone.type,
          placedAt: stone.placedAt,
        },
        latestStone: stone,
      },
      stone,
      serverNowMs,
    );
  }
  return Math.max(cursorCount, world.count);
}

export function startWorldClient(options: WorldClientOptions): WorldClientHandle {
  const apiBase = resolveApiBase();
  const primaryWorldUrl = resolveWorldUrl();
  const bundledFallbackUrl = `${import.meta.env.BASE_URL}world/state.json`;

  let stopped = false;
  let lastCount = -1;
  let lastEventId: number | null = null;
  let clockOffsetMs = 0;
  let backoffIdx = 0;
  let pollTimer: number | null = null;
  let eventSource: EventSource | null = null;
  let lastStatus: ConnectionStatus | null = null;

  const emitStatus = (status: ConnectionStatus) => {
    if (lastStatus !== status) {
      lastStatus = status;
      options.onStatus(status);
    }
  };

  const syncClock = (serverNowIso?: string): number => {
    if (serverNowIso) {
      const parsed = Date.parse(serverNowIso);
      if (!Number.isNaN(parsed)) {
        clockOffsetMs = parsed - Date.now();
      }
    }
    return Date.now() + clockOffsetMs;
  };

  const schedulePoll = (delayMs: number, fn: () => Promise<void>) => {
    if (stopped) return;
    if (pollTimer !== null) window.clearTimeout(pollTimer);
    pollTimer = window.setTimeout(() => {
      void fn();
    }, delayMs);
  };

  const pollStaticWorld = async () => {
    if (stopped) return;
    try {
      const world = await fetchJson<WorldState>(primaryWorldUrl);
      validateWorld(world);
      if (stopped) return;
      backoffIdx = 0;
      emitStatus("live");
      const serverNowMs = syncClock();
      if (lastCount === -1) {
        lastCount = world.count;
        lastEventId = world.count;
        options.onWorld(world, serverNowMs);
      } else if (world.count > lastCount) {
        lastCount = replayMissedCommittedStones(
          world,
          lastCount,
          new Date(serverNowMs).toISOString(),
          serverNowMs,
          options.onStoneCommit,
        );
        lastEventId = lastCount;
      }
      schedulePoll(60_000, pollStaticWorld);
    } catch (error) {
      if (stopped) return;
      console.warn("Could not read the ledger", error);
      if (lastCount === -1 && primaryWorldUrl !== bundledFallbackUrl) {
        try {
          const fallback = await fetchJson<WorldState>(bundledFallbackUrl);
          validateWorld(fallback);
          if (!stopped) {
            lastCount = fallback.count;
            lastEventId = fallback.count;
            options.onWorld(fallback, syncClock());
          }
        } catch {
          // Stay in reconnecting state
        }
      }
      emitStatus("reconnecting");
      const delay = BACKOFF_MS[Math.min(backoffIdx, BACKOFF_MS.length - 1)]!;
      backoffIdx = Math.min(backoffIdx + 1, BACKOFF_MS.length - 1);
      schedulePoll(delay, pollStaticWorld);
    }
  };

  const startApiMode = (base: string) => {
    const pollApiState = async () => {
      if (stopped) return;
      try {
        if (lastCount === -1) {
          const [world, state] = await Promise.all([
            fetchJson<WorldState>(`${base}/api/world`),
            fetchJson<ApiStatePayload>(`${base}/api/state`),
          ]);
          validateWorld(world);
          if (stopped) return;
          backoffIdx = 0;
          emitStatus("live");
          lastCount = world.count;
          lastEventId = world.count;
          options.onWorld(world, syncClock(state.serverNow));
        } else {
          const state = await fetchJson<ApiStatePayload>(`${base}/api/state`);
          if (stopped) return;
          backoffIdx = 0;
          emitStatus("live");
          const nowMs = syncClock(state.serverNow);
          if (state.count > lastCount + 1) {
            // Multiple commits missed while disconnected: fetch full ledger and append all missed stones
            const world = await fetchJson<WorldState>(`${base}/api/world`);
            validateWorld(world);
            if (stopped) return;
            lastCount = replayMissedCommittedStones(
              world,
              lastCount,
              state.serverNow,
              nowMs,
              options.onStoneCommit,
            );
            lastEventId = lastCount;
          } else if (state.count === lastCount + 1) {
            lastCount = state.count;
            lastEventId = state.count;
            options.onStoneCommit(state, state.latestStone, nowMs);
          }
        }
        connectSse(base);
      } catch {
        if (stopped) return;
        emitStatus("reconnecting");
        const delay = BACKOFF_MS[Math.min(backoffIdx, BACKOFF_MS.length - 1)]!;
        backoffIdx = Math.min(backoffIdx + 1, BACKOFF_MS.length - 1);
        schedulePoll(delay, pollApiState);
      }
    };

    const connectSse = (api: string) => {
      if (stopped || eventSource) return;
      // Preserve lastEventId across reconnects so server replays all missed stone events
      const resumeQuery = lastEventId !== null ? `?lastEventId=${lastEventId}` : "";
      const es = new EventSource(`${api}/api/stream${resumeQuery}`);
      eventSource = es;

      es.addEventListener("open", () => {
        backoffIdx = 0;
        emitStatus("live");
      });

      const handleEvent = (ev: MessageEvent<string>) => {
        try {
          const payload = JSON.parse(ev.data) as ApiStatePayload;
          const nowMs = syncClock(payload.serverNow);
          emitStatus("live");
          const evId = ev.lastEventId ? Number.parseInt(ev.lastEventId, 10) : payload.count;
          if (Number.isInteger(evId)) {
            lastEventId = Math.max(lastEventId ?? 0, evId);
          }
          if (payload.count > lastCount + 1) {
            // Gap detected inside stream: catch up via /api/world
            void (async () => {
              try {
                const world = await fetchJson<WorldState>(`${api}/api/world`);
                validateWorld(world);
                if (stopped) return;
                lastCount = replayMissedCommittedStones(
                  world,
                  lastCount,
                  payload.serverNow,
                  nowMs,
                  options.onStoneCommit,
                );
                lastEventId = lastCount;
              } catch {
                // Will catch up on next poll
              }
            })();
          } else if (payload.count === lastCount + 1) {
            lastCount = payload.count;
            options.onStoneCommit(payload, payload.latestStone, nowMs);
          }
        } catch {
          // Ignore malformed event
        }
      };

      es.addEventListener("state", handleEvent as EventListener);
      es.addEventListener("stone", handleEvent as EventListener);

      es.addEventListener("error", () => {
        es.close();
        eventSource = null;
        if (stopped) return;
        emitStatus("reconnecting");
        const delay = BACKOFF_MS[Math.min(backoffIdx, BACKOFF_MS.length - 1)]!;
        backoffIdx = Math.min(backoffIdx + 1, BACKOFF_MS.length - 1);
        schedulePoll(delay, pollApiState);
      });
    };

    void pollApiState();
  };

  if (apiBase) {
    startApiMode(apiBase);
  } else {
    void pollStaticWorld();
  }

  return {
    stop() {
      stopped = true;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
    },
    getServerNowSeconds() {
      return (Date.now() + clockOffsetMs) / 1000;
    },
    getFallbackSvgUrl() {
      return apiBase ? `${apiBase}/api/fallback.svg` : null;
    },
  };
}
