import { getConstructionSite, type WorldState } from "@cantenary/engine";

/**
 * WebGL-unavailable / context-lost fallback: crisp 2D SVG elevation silhouette
 * of the completed bays, active scaffold, and newest stone marker.
 */
export function renderFallbackSvg(container: HTMLElement, world: WorldState | null): void {
  const site = world ? getConstructionSite(world) : null;
  const completedBays = site?.completedBays ?? 3;
  const activeBay = site?.activeBay ?? 4;
  const shownBays = Math.min(Math.max(completedBays + 1, 4), 8);

  const bayW = 110;
  const startX = 110;
  const baseY = 470;
  const pierH = 190;

  const baysSvg: string[] = [];
  for (let i = 0; i < shownBays; i++) {
    const bayNum = Math.max(1, activeBay - shownBays + 1 + i);
    const x = startX + i * bayW;
    const isActive = bayNum === activeBay;
    const fill = isActive ? "#4A463E" : "#1D222C";
    const stroke = isActive ? "#B8B0A0" : "#4A5B78";

    // Pier column
    baysSvg.push(
      `<rect x="${x}" y="${baseY - pierH}" width="16" height="${pierH}" fill="${fill}" stroke="${stroke}" stroke-opacity="0.45" />`,
    );

    // Pointed arcade arch to next pier
    if (i < shownBays - 1) {
      const x2 = x + bayW;
      const midX = (x + 16 + x2) / 2;
      const springY = baseY - pierH + 24;
      const apexY = baseY - pierH - 42;
      baysSvg.push(
        `<path d="M ${x + 16} ${springY} Q ${x + 30} ${apexY + 18} ${midX} ${apexY} Q ${x2 - 14} ${apexY + 18} ${x2} ${springY}" fill="none" stroke="${stroke}" stroke-width="${isActive ? 2.5 : 3}" stroke-dasharray="${isActive ? "6 4" : "none"}" />`,
      );
    }

    // Crossing spire silhouette on every 3rd bay
    if (bayNum % 3 === 1 && !isActive) {
      baysSvg.push(
        `<polygon points="${x + 8},${baseY - pierH - 130} ${x - 8},${baseY - pierH - 20} ${x + 24},${baseY - pierH - 20}" fill="#171C25" stroke="#4A5B78" stroke-opacity="0.35" />`,
      );
    }

    // Active timber scaffold & lantern glow
    if (isActive) {
      baysSvg.push(`
        <g stroke="#5C4A38" stroke-width="2">
          <line x1="${x - 16}" y1="${baseY}" x2="${x - 16}" y2="${baseY - pierH - 46}" />
          <line x1="${x + 34}" y1="${baseY}" x2="${x + 34}" y2="${baseY - pierH - 46}" />
          <line x1="${x - 20}" y1="${baseY - pierH - 10}" x2="${x + 38}" y2="${baseY - pierH - 10}" stroke-width="3" />
          <line x1="${x - 16}" y1="${baseY - pierH + 50}" x2="${x + 34}" y2="${baseY - pierH - 10}" stroke-opacity="0.7" />
          <line x1="${x + 34}" y1="${baseY - pierH + 50}" x2="${x - 16}" y2="${baseY - pierH - 10}" stroke-opacity="0.7" />
        </g>
        <circle cx="${x + 8}" cy="${baseY - pierH - 22}" r="22" fill="url(#lanternGlow)" />
        <rect x="${x + 2}" y="${baseY - pierH - 28}" width="12" height="7" fill="#D6CEBE" />
      `);
    }
  }

  container.innerHTML = `
    <svg viewBox="0 0 1100 600" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Cantenary cathedral elevation silhouette">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0B0E14" />
          <stop offset="100%" stop-color="#141820" />
        </linearGradient>
        <radialGradient id="lanternGlow">
          <stop offset="0%" stop-color="#E89B48" stop-opacity="0.55" />
          <stop offset="100%" stop-color="#E89B48" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect width="1100" height="600" fill="url(#sky)" />
      <line x1="0" y1="${baseY}" x2="1100" y2="${baseY}" stroke="#4A463E" stroke-width="2" />
      ${baysSvg.join("")}
      <!-- 1.75m human scale silhouette + 2m rod -->
      <g transform="translate(${startX + 44}, ${baseY})">
        <rect x="-2" y="-22" width="4" height="22" fill="#1B1E24" />
        <circle cx="0" cy="-25" r="3" fill="#1B1E24" />
        <line x1="9" y1="0" x2="9" y2="-30" stroke="#B8B0A0" stroke-width="1.2" stroke-opacity="0.7" />
      </g>
    </svg>
  `;
}
