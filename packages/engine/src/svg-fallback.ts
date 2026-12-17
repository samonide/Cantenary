import type { WorldState } from "./types.js";

/**
 * Generates a deterministic static milestone <svg> elevation poster derived from
 * the construction grammar (§4.3). Shared by apps/server (/api/fallback.svg)
 * and apps/web when WebGL2 is unavailable or context is lost.
 */
export function generateMilestoneSvg(world: WorldState | null): string {
  const activeBay = world?.cursor.bay ?? 5;
  const completedBays = Math.max(0, activeBay - 1);
  const shownBays = Math.min(Math.max(completedBays + 1, 5), 8);

  const bayW = 115;
  const startX = 110;
  const baseY = 470;
  const pierH = 195;

  const parts: string[] = [];

  for (let i = 0; i < shownBays; i++) {
    const bayNum = Math.max(1, activeBay - shownBays + 1 + i);
    const x = startX + i * bayW;
    const isActive = bayNum === activeBay;
    const fill = isActive ? "#4A463E" : "#1C212A";
    const stroke = isActive ? "#B8B0A0" : "#4A5B78";

    // Pier column
    parts.push(
      `<rect x="${x}" y="${baseY - pierH}" width="18" height="${pierH}" fill="${fill}" stroke="${stroke}" stroke-opacity="0.45" />`,
    );

    // 2.1m x 1.0m architectural lancet doorway beside completed pier
    if (bayNum === Math.max(1, activeBay - 1)) {
      parts.push(
        `<path d="M ${x + 26} ${baseY} L ${x + 26} ${baseY - 30} Q ${x + 34} ${baseY - 42} ${x + 42} ${baseY - 30} L ${x + 42} ${baseY} Z" fill="#0B0E14" stroke="#B8B0A0" stroke-opacity="0.55" />`,
      );
    }

    // Pointed arcade arch to next bay
    if (i < shownBays - 1) {
      const x2 = x + bayW;
      const midX = (x + 18 + x2) / 2;
      const springY = baseY - pierH + 24;
      const apexY = baseY - pierH - 44;
      parts.push(
        `<path d="M ${x + 18} ${springY} Q ${x + 32} ${apexY + 18} ${midX} ${apexY} Q ${x2 - 14} ${apexY + 18} ${x2} ${springY}" fill="none" stroke="${stroke}" stroke-width="${isActive ? 2.5 : 3}" stroke-dasharray="${isActive ? "6 4" : "none"}" />`,
      );
    }

    // Crossing spire on every 3rd bay
    if (bayNum % 3 === 1 && !isActive) {
      parts.push(
        `<polygon points="${x + 9},${baseY - pierH - 135} ${x - 8},${baseY - pierH - 22} ${x + 26},${baseY - pierH - 22}" fill="#171C25" stroke="#4A5B78" stroke-opacity="0.35" />`,
      );
    }

    // Active timber scaffold (#8A6A4F), hoist rope, & warm lantern
    if (isActive) {
      parts.push(`
        <g stroke="#8A6A4F" stroke-width="2.2">
          <line x1="${x - 16}" y1="${baseY}" x2="${x - 16}" y2="${baseY - pierH - 48}" />
          <line x1="${x + 36}" y1="${baseY}" x2="${x + 36}" y2="${baseY - pierH - 48}" />
          <line x1="${x - 20}" y1="${baseY - pierH - 12}" x2="${x + 40}" y2="${baseY - pierH - 12}" stroke-width="3" />
          <line x1="${x - 16}" y1="${baseY - pierH + 52}" x2="${x + 36}" y2="${baseY - pierH - 12}" stroke-opacity="0.75" />
          <line x1="${x + 36}" y1="${baseY - pierH + 52}" x2="${x - 16}" y2="${baseY - pierH - 12}" stroke-opacity="0.75" />
          <line x1="${x + 9}" y1="${baseY - pierH - 48}" x2="${x + 9}" y2="${baseY - pierH - 28}" stroke="#B8B0A0" stroke-width="1.4" />
        </g>
        <circle cx="${x + 9}" cy="${baseY - pierH - 22}" r="24" fill="url(#lanternGlow)" />
        <rect x="${x + 2}" y="${baseY - pierH - 28}" width="14" height="8" fill="#D6CEBE" />
      `);
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 600" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Cantenary cathedral elevation at Bay ${String(activeBay).padStart(2, "0")}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0B0E14" />
      <stop offset="100%" stop-color="#141820" />
    </linearGradient>
    <radialGradient id="lanternGlow">
      <stop offset="0%" stop-color="#E89B48" stop-opacity="0.6" />
      <stop offset="100%" stop-color="#E89B48" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="1100" height="600" fill="url(#sky)" />
  <line x1="0" y1="${baseY}" x2="1100" y2="${baseY}" stroke="#4A463E" stroke-width="2" />
  ${parts.join("\n  ")}
  <g transform="translate(${startX + 46}, ${baseY})">
    <rect x="-2.5" y="-23" width="5" height="23" fill="#1B1E24" stroke="#E8C48E" stroke-width="0.6" />
    <circle cx="0" cy="-26" r="3" fill="#1B1E24" stroke="#E8C48E" stroke-width="0.6" />
    <line x1="9" y1="0" x2="9" y2="-30" stroke="#B8B0A0" stroke-width="1.4" />
  </g>
</svg>`;
}
