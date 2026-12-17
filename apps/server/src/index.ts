import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCantenaryServer } from "./server.js";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const worldPath = process.env.WORLD_PATH ?? resolve(__dirname, "../../../world/state.json");
const port = Number.parseInt(process.env.PORT ?? "8787", 10);
const autoTickMs = Number.parseInt(process.env.AUTO_TICK_MS ?? "0", 10);

const handle = createCantenaryServer({ worldPath, autoTickMs });

handle.server.listen(port, () => {
  const w = handle.getWorld();
  console.log(
    `Cantenary API listening on http://127.0.0.1:${port} (count=${w.count}, bay=${w.latest.bay})`,
  );
});
