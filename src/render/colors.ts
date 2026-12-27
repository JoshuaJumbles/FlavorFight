import type { Rgb, Team } from '../sim/teams';

export const NEUTRAL_COLOR: Rgb = [58, 58, 66];

function lerp(a: Rgb, b: Rgb, t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

/**
 * Heatmap ramp for one cell.
 * `fill` is amount / cap: 0 = neutral grey, 1 = rich team colour, and from 1
 * up to `brightAt` it blends toward the whitish team colour, then clamps.
 */
export function cellColor(team: Team | undefined, fill: number, brightAt: number): string {
  if (!team || fill <= 0) return lerp(NEUTRAL_COLOR, NEUTRAL_COLOR, 0);
  // Slight lift at the low end so thin flavor still reads against the grey.
  if (fill <= 1) return lerp(NEUTRAL_COLOR, team.rich, Math.pow(fill, 0.8));
  const t = Math.min(1, (fill - 1) / Math.max(0.0001, brightAt - 1));
  return lerp(team.rich, team.bright, t);
}
