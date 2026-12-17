import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  createSeededWorld,
  generateMilestoneSvg,
  tickWorld,
  toApiStatePayload,
  type WorldState,
} from "@cantenary/engine";
import { loadWorld, saveWorld } from "@cantenary/engine/node";

export interface CantenaryServerOptions {
  worldPath: string;
  /** Optional auto-tick interval in ms (disabled when <= 0). */
  autoTickMs?: number;
  corsOrigin?: string;
}

export interface CantenaryServerHandle {
  server: Server;
  getWorld: () => WorldState;
  commitTick: (timestamp?: string) => WorldState;
  close: () => Promise<void>;
}

export function createCantenaryServer(options: CantenaryServerOptions): CantenaryServerHandle {
  let world: WorldState = existsSync(options.worldPath)
    ? loadWorld(options.worldPath)
    : createSeededWorld();

  const sseClients = new Set<ServerResponse>();
  const corsOrigin = options.corsOrigin ?? "*";

  const sendSseEvent = (res: ServerResponse, id: number, event: string, data: unknown) => {
    res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const commitTick = (timestamp?: string): WorldState => {
    world = tickWorld(world, timestamp);
    saveWorld(options.worldPath, world);
    const payload = toApiStatePayload(world);
    for (const client of sseClients) {
      sendSseEvent(client, world.count, "stone", payload);
    }
    return world;
  };

  const keepaliveTimer = setInterval(() => {
    for (const client of sseClients) {
      client.write(": keepalive\n\n");
    }
  }, 25_000);
  keepaliveTimer.unref();

  let tickTimer: NodeJS.Timeout | null = null;
  if (options.autoTickMs && options.autoTickMs > 0) {
    tickTimer = setInterval(() => {
      commitTick();
    }, options.autoTickMs);
    tickTimer.unref();
  }

  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("Access-Control-Allow-Origin", corsOrigin);
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Last-Event-ID, Cache-Control");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== "GET") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }

    if (url.pathname === "/api/state") {
      const payload = toApiStatePayload(world);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(payload));
      return;
    }

    if (url.pathname === "/api/world") {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(world));
      return;
    }

    if (url.pathname === "/api/fallback.svg") {
      const svg = generateMilestoneSvg(world);
      res.writeHead(200, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=60",
      });
      res.end(svg);
      return;
    }

    if (url.pathname === "/api/stream") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const lastIdHeader = req.headers["last-event-id"];
      const lastIdQuery = url.searchParams.get("lastEventId");
      const rawLastId = typeof lastIdHeader === "string" ? lastIdHeader : lastIdQuery;
      const lastEventId = rawLastId ? Number.parseInt(rawLastId, 10) : Number.NaN;

      if (Number.isInteger(lastEventId) && lastEventId < world.count) {
        // Replay missed committed stones since Last-Event-ID
        const missed = world.committedStones.filter((s) => s.tick > lastEventId);
        if (missed.length > 0 && missed.length <= 50) {
          for (const stone of missed) {
            sendSseEvent(res, stone.tick, "stone", {
              count: stone.tick,
              targetTotal: world.meta.targetTotal,
              pacingSeconds: world.meta.pacingSeconds,
              startedAt: world.meta.startedAt,
              serverNow: new Date().toISOString(),
              latest: {
                stoneId: stone.id,
                bay: stone.bay,
                pier: stone.pier,
                type: stone.type,
                placedAt: stone.placedAt,
              },
              latestStone: stone,
            });
          }
        } else {
          sendSseEvent(res, world.count, "state", toApiStatePayload(world));
        }
      } else {
        sendSseEvent(res, world.count, "state", toApiStatePayload(world));
      }

      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  };

  const server = createServer(handler);

  return {
    server,
    getWorld: () => world,
    commitTick,
    close: async () => {
      clearInterval(keepaliveTimer);
      if (tickTimer) clearInterval(tickTimer);
      for (const client of sseClients) {
        client.end();
      }
      sseClients.clear();
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      });
    },
  };
}
