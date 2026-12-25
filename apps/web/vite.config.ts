import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const repoWorldPath = resolve(__dirname, "../../world/state.json");

/**
 * Serves repo world/state.json at /world/state.json in dev and copies it into
 * dist/world/state.json on build as a same-origin fallback if GitHub raw is unreachable.
 */
function worldStatePlugin(): Plugin {
  return {
    name: "cantenary-world-state",
    configureServer(server) {
      server.middlewares.use("/world/state.json", (_req, res, next) => {
        if (!existsSync(repoWorldPath)) return next();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(readFileSync(repoWorldPath));
      });
    },
    closeBundle() {
      if (!existsSync(repoWorldPath)) return;
      const outDir = resolve(__dirname, "dist/world");
      mkdirSync(outDir, { recursive: true });
      copyFileSync(repoWorldPath, resolve(outDir, "state.json"));
    },
  };
}

export default defineConfig(({ command }) => ({
  base: process.env.VITE_BASE_PATH ?? (command === "build" ? "/Cantenary/" : "/"),
  plugins: [worldStatePlugin()],
  build: {
    target: "es2022",
    sourcemap: false,
    // Three.js changes rarely: its own chunk stays cached across deploys.
    chunkSizeWarningLimit: 550,
    rollupOptions: { output: { manualChunks: { three: ["three"] } } },
  },
}));
