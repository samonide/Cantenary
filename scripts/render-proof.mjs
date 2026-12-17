import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const repoRoot = resolve(__dirname, "..");
const outDir = resolve(repoRoot, "docs/screenshots");
const chromiumBin = process.env.CHROMIUM_BIN ?? "/usr/bin/chromium";
const port = process.env.PROOF_PORT ?? "4173";
const baseUrl = `http://127.0.0.1:${port}/Cantenary/?world=/Cantenary/world/state.json`;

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
  { file: "desktop-1280x800-t4s.png", size: "1280,800", proofTime: "4" },
  { file: "mobile-375x812-t0s.png", size: "375,812", proofTime: "0" },
  { file: "mobile-375x812-t4s.png", size: "375,812", proofTime: "4" },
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
        "--virtual-time-budget=2500",
        `--screenshot=${outPath}`,
        `${baseUrl}&proofTime=${shot.proofTime}`,
      ],
      { stdio: "pipe" },
    );
    console.log(`Rendered ${outPath}`);
  }

  // Assert mobile t=0s and t=4s frames differ materially (hoist descent + camera drift)
  const m0 = readFileSync(resolve(outDir, "mobile-375x812-t0s.png"));
  const m4 = readFileSync(resolve(outDir, "mobile-375x812-t4s.png"));
  if (m0.equals(m4)) {
    throw new Error("mobile-375x812-t0s.png and mobile-375x812-t4s.png are byte-identical!");
  }
  const minLen = Math.min(m0.length, m4.length);
  let diffBytes = Math.abs(m0.length - m4.length);
  for (let i = 0; i < minLen; i++) {
    if (m0[i] !== m4[i]) diffBytes++;
  }
  const diffRatio = diffBytes / Math.max(m0.length, m4.length);
  console.log(
    `Mobile t=0s vs t=4s PNG diff: ${diffBytes} bytes (${(diffRatio * 100).toFixed(1)}% changed; sizes ${m0.length}B vs ${m4.length}B)`,
  );
  if (diffRatio < 0.05) {
    throw new Error(`Mobile t=0s vs t=4s diff too small (${(diffRatio * 100).toFixed(1)}%)`);
  }
} finally {
  preview.kill("SIGTERM");
}
