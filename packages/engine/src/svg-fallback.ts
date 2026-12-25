import type { WorldState } from "./types.js";

/**
 * Still drawing used by apps/server (/api/fallback.svg) and by apps/web when
 * WebGL2 is unavailable: a few low pier stumps, one crane, one person.
 */
export function generateMilestoneSvg(world: WorldState | null): string {
  const count = (world?.count ?? 48_240).toLocaleString("en-US");
  const ground = 440;
  const stumps = [90, 190, 275, 345, 740, 815, 900, 1000]
    .map((x, i) => {
      const height = 70 + ((i * 47) % 90) - (i > 1 && i < 6 ? 30 : 0);
      const courses = Array.from(
        { length: Math.floor(height / 14) },
        (_, c) => `<line x1="${x}" x2="${x + 34}" y1="${ground - (c + 1) * 14}" y2="${ground - (c + 1) * 14}" />`,
      ).join("");
      return `<rect x="${x}" y="${ground - height}" width="34" height="${height}" fill="#4a3d2e" /><g stroke="#2a2218" stroke-width="1.5">${courses}</g>`;
    })
    .join("\n  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 600" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Cantenary, ${count} stones laid">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#4f4132" />
      <stop offset="100%" stop-color="#cdbd9d" />
    </linearGradient>
  </defs>
  <rect width="1100" height="600" fill="url(#sky)" />
  <rect y="${ground}" width="1100" height="${600 - ground}" fill="#bfae8e" />
  ${stumps}
  <g stroke="#2a2218" stroke-width="5" fill="none">
    <path d="M600 ${ground}V285M600 292H525M600 330L552 292" />
    <path d="M545 292v70" stroke-width="1.5" />
  </g>
  <rect x="530" y="362" width="30" height="18" fill="#4a3d2e" />
  <path d="M488 ${ground}l7-27q5-8 10 0l7 27z" fill="#1c1610" />
  <circle cx="500" cy="406" r="6" fill="#1c1610" />
  <circle cx="465" cy="412" r="4" fill="#fff3d6" />
  <text x="550" y="520" text-anchor="middle" font-family="Georgia, serif" font-style="italic" font-size="22" fill="#2a2218">${count} stones. You will not see it finished.</text>
</svg>`;
}
