import type { MaskShape } from '../sim/shapes';

const CANVAS = 256;
const MASK = 48;

/**
 * Turn an emoji or a few characters into a stamp shape: draw it, keep the
 * silhouette, and crop it to a centred square bitmap. Returns null if nothing
 * visible was drawn.
 */
export function glyphMask(text: string): MaskShape | null {
  const label = text.trim();
  if (!label) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CANVAS;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  // Shrink long text until it fits the canvas width.
  let fontPx = 180;
  const font = (): string => `900 ${fontPx}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
  ctx.font = font();
  const width = ctx.measureText(label).width;
  if (width > CANVAS * 0.92) {
    fontPx = Math.floor((fontPx * CANVAS * 0.92) / width);
    ctx.font = font();
  }
  ctx.fillText(label, CANVAS / 2, CANVAS / 2);

  const { data } = ctx.getImageData(0, 0, CANVAS, CANVAS);
  const solid = (x: number, y: number): boolean => data[(y * CANVAS + x) * 4 + 3] > 96;
  let x0 = CANVAS;
  let y0 = CANVAS;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < CANVAS; y++) {
    for (let x = 0; x < CANVAS; x++) {
      if (!solid(x, y)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;

  // Square box around the drawing, centred on it.
  const side = Math.max(x1 - x0, y1 - y0) + 1;
  const left = (x0 + x1 + 1 - side) / 2;
  const top = (y0 + y1 + 1 - side) / 2;
  const rows: string[] = [];
  for (let r = 0; r < MASK; r++) {
    let row = '';
    for (let c = 0; c < MASK; c++) {
      const x = Math.floor(left + ((c + 0.5) * side) / MASK);
      const y = Math.floor(top + ((r + 0.5) * side) / MASK);
      row += x >= 0 && y >= 0 && x < CANVAS && y < CANVAS && solid(x, y) ? '1' : '0';
    }
    rows.push(row);
  }
  return rows.some((row) => row.includes('1')) ? { label, n: MASK, rows } : null;
}
