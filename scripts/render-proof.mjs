/**
 * Loads the built site in headless Chromium, fails on any page error, checks the
 * triangle budget and writes desktop and phone screenshots to docs/screenshots.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const outDir = join(root, "docs/screenshots");
const chromium = process.env.CHROMIUM_BIN ?? "/usr/bin/chromium";
const port = Number(process.env.PROOF_PORT ?? 4173);
const debugPort = port + 1000;
const TRIANGLE_BUDGET = 400_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), "cantenary-proof-"));
const preview = spawn(
  "pnpm",
  ["--filter", "@cantenary/web", "exec", "vite", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, env: { ...process.env, VITE_BASE_PATH: "/Cantenary/" }, stdio: "ignore" },
);
const browser = spawn(
  chromium,
  [
    "--headless=new", "--no-sandbox", "--hide-scrollbars", "--use-gl=angle", "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank",
  ],
  { stdio: "ignore" },
);

async function retry(fn, label, timeoutMs = 60_000) {
  const start = Date.now();
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // not ready yet
    }
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await sleep(250);
  }
}

try {
  const url = `http://127.0.0.1:${port}/Cantenary/?world=/Cantenary/world/state.json&hour=12&month=12`;
  await retry(async () => (await fetch(url)).ok, "preview server");
  const page = await retry(
    async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === "page"),
    "browser",
  );
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (socket.onopen = r));
  const pending = new Map();
  const errors = [];
  let id = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id) pending.get(message.id)?.(message.result);
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.text);
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(message.params.args.map((a) => a.value ?? a.description).join(" "));
    }
  };
  const send = (method, params = {}) =>
    new Promise((r) => {
      pending.set(++id, r);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result.value;

  await send("Runtime.enable");
  await send("Page.enable");
  mkdirSync(outDir, { recursive: true });
  for (const [name, width, height, mobile] of [["desktop-1280x800", 1280, 800, false], ["mobile-375x812", 375, 812, true]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await send("Page.navigate", { url });
    await retry(() => evaluate("document.getElementById('canvas-mount')?.dataset.ready"), `${name} first frame`);
    await sleep(3000);
    const triangles = Number(await evaluate("document.getElementById('canvas-mount').dataset.triangles"));
    if (!(triangles > 0 && triangles <= TRIANGLE_BUDGET)) throw new Error(`${name}: ${triangles} triangles`);
    for (const [part, progress] of [["", 0], ["-nave", 0.45], ["-mason", 0.59]]) {
      await evaluate(`scrollTo({ top: ${progress} * (document.documentElement.scrollHeight - innerHeight), behavior: "instant" })`);
      await sleep(progress ? 6000 : 0);
      const shot = await send("Page.captureScreenshot");
      writeFileSync(join(outDir, `${name}${part}.png`), Buffer.from(shot.data, "base64"));
    }
    console.log(`${name}: ${triangles} triangles`);
  }
  if (errors.length) throw new Error(`Page errors:\n${errors.join("\n")}`);
  socket.close();
} finally {
  browser.kill();
  preview.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
}
process.exit(0);
