import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSeededWorld } from "@cantenary/engine";
import { saveWorld } from "@cantenary/engine/node";
import { afterEach, describe, expect, it } from "vitest";
import { createCantenaryServer, type CantenaryServerHandle } from "./server.js";

describe("Cantenary HTTP & SSE API (§4.2)", () => {
  let handle: CantenaryServerHandle | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (handle) {
      await handle.close();
      handle = null;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  async function startTestServer() {
    tempDir = mkdtempSync(join(tmpdir(), "cantenary-srv-"));
    const worldPath = join(tempDir, "state.json");
    saveWorld(worldPath, createSeededWorld());
    handle = createCantenaryServer({ worldPath });
    await new Promise<void>((resolve) => handle!.server.listen(0, "127.0.0.1", resolve));
    const port = (handle.server.address() as AddressInfo).port;
    return `http://127.0.0.1:${port}`;
  }

  it("serves GET /api/state with exact §4.2 payload and GET /api/fallback.svg", async () => {
    const base = await startTestServer();

    const stateRes = await fetch(`${base}/api/state`);
    expect(stateRes.status).toBe(200);
    const body = (await stateRes.json()) as Record<string, unknown>;
    expect(body.count).toBe(48_240);
    expect(body.targetTotal).toBe(6_000_000);
    expect(body.pacingSeconds).toBe(86_400);
    expect(typeof body.serverNow).toBe("string");
    expect(body.latest).toMatchObject({
      stoneId: "S-048240",
      bay: 5,
    });

    const svgRes = await fetch(`${base}/api/fallback.svg`);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toContain("image/svg+xml");
    const svg = await svgRes.text();
    expect(svg).toContain("<svg");
    expect(svg).toContain("stones");
  });

  it("resumes missed commits on GET /api/stream with Last-Event-ID", async () => {
    const base = await startTestServer();
    handle!.commitTick("2026-12-18T00:10:00Z");
    handle!.commitTick("2026-12-18T00:20:00Z");

    const controller = new AbortController();
    const res = await fetch(`${base}/api/stream`, {
      headers: { "Last-Event-ID": "48240" },
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (!buffer.includes("S-048242")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();

    expect(buffer).toContain("id: 48241");
    expect(buffer).toContain("id: 48242");
    expect(buffer).toContain("event: stone");
  });

  it("resumes missed commits on GET /api/stream?lastEventId= and returns full committedStones on /api/world", async () => {
    const base = await startTestServer();
    handle!.commitTick("2026-12-18T00:10:00Z");
    handle!.commitTick("2026-12-18T00:20:00Z");
    handle!.commitTick("2026-12-18T00:30:00Z");

    const controller = new AbortController();
    const res = await fetch(`${base}/api/stream?lastEventId=48240`, {
      signal: controller.signal,
    });
    expect(res.status).toBe(200);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (!buffer.includes("S-048243")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();

    expect(buffer).toContain("id: 48241");
    expect(buffer).toContain("id: 48242");
    expect(buffer).toContain("id: 48243");

    const worldRes = await fetch(`${base}/api/world`);
    expect(worldRes.status).toBe(200);
    const world = (await worldRes.json()) as { count: number; committedStones: Array<{ tick: number }> };
    expect(world.count).toBe(48_243);
    expect(world.committedStones.map((s) => s.tick)).toEqual([48_241, 48_242, 48_243]);
  });
});
