import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const repoRoot = resolve(__dirname, "..");
const outDir = resolve(repoRoot, "docs/screenshots");
const chromiumBin = process.env.CHROMIUM_BIN ?? "/usr/bin/chromium";
const port = process.env.PROOF_PORT ?? "4173";
const url = `http://127.0.0.1:${port}/Cantenary/?world=/Cantenary/world/state.json`;

mkdirSync(outDir, { recursive: true });

const preview = spawn(
  "pnpm",
  ["--filter", "@cantenary/web", "exec", "vite", "preview", "--host", "127.0.0.1", "--port", port, "--strictPort"],
  {
    cwd: repoRoot,
    env: { ...process.env, VITE_BASE_PATH: "/Cantenary/" },
    stdio: "ignore",
  },
);

async function waitForServer(targetUrl, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(targetUrl);
      if (res.ok) return;
    } catch {
      // Retry until preview binds
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${targetUrl}`);
}

const shots = [
  { file: "desktop-1280x800-t4s.png", size: "1280,800", budget: "4200" },
  { file: "mobile-375x812-t0s.png", size: "375,812", budget: "600" },
  { file: "mobile-375x812-t4s.png", size: "375,812", budget: "4200" },
];

try {
  await waitForServer(`http://127.0.0.1:${port}/Cantenary/`);
  for (const shot of shots) {
    const outPath = resolve(outDir, shot.file);
    execFileSync(
      chromiumBin,
      [
        "--headless=new",
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        `--window-size=${shot.size}`,
        `--virtual-time-budget=${shot.budget}`,
        `--screenshot=${outPath}`,
        url,
      ],
      { stdio: "pipe" },
    );
    console.log(`Rendered ${outPath}`);
  }
} finally {
  preview.kill("SIGTERM");
}
