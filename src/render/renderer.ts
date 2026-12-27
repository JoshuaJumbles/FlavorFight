import { Grid, NEUTRAL, SUB } from '../sim/grid';
import { TEAMS } from '../sim/teams';
import { cellColor } from './colors';

export interface RenderOptions {
  /** Saturation cap in flavor units. */
  cap: number;
  /** Multiple of the cap at which the colour ramp tops out. */
  brightAt: number;
  showGridLines: boolean;
  showValues: boolean;
  /** Mark cells that are above the cap and so still want to flow. */
  showOverflow: boolean;
}

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  /** Size of one cell in CSS pixels. */
  cell = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  /** Size the canvas to the largest whole-pixel cell that fits the available space. */
  fit(grid: Grid, availW: number, availH: number): void {
    this.cell = Math.max(2, Math.floor(Math.min(availW / grid.cols, availH / grid.rows)));
    const w = this.cell * grid.cols;
    const h = this.cell * grid.rows;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(grid: Grid, opts: RenderOptions): void {
    const { ctx, cell } = this;
    const capSub = opts.cap * SUB;
    const gap = opts.showGridLines && cell >= 4 ? 1 : 0;

    ctx.fillStyle = '#15151a';
    ctx.fillRect(0, 0, cell * grid.cols, cell * grid.rows);

    for (let y = 0; y < grid.rows; y++) {
      for (let x = 0; x < grid.cols; x++) {
        const i = grid.index(x, y);
        const o = grid.owner[i];
        const team = o === NEUTRAL ? undefined : TEAMS[o - 1];
        ctx.fillStyle = cellColor(team, grid.amount[i] / capSub, opts.brightAt);
        ctx.fillRect(x * cell, y * cell, cell - gap, cell - gap);
      }
    }

    if (opts.showOverflow) {
      const dot = Math.max(1, Math.round(cell * 0.3));
      const inset = Math.floor((cell - gap - dot) / 2);
      ctx.fillStyle = '#15151a';
      for (let i = 0; i < grid.size; i++) {
        if (grid.amount[i] <= capSub) continue;
        const x = i % grid.cols;
        const y = (i - x) / grid.cols;
        ctx.fillRect(x * cell + inset, y * cell + inset, dot, dot);
      }
    }

    if (opts.showValues && cell >= 12) this.drawValues(grid, capSub);
  }

  private drawValues(grid: Grid, capSub: number): void {
    const { ctx, cell } = this;
    ctx.font = `${Math.min(11, Math.floor(cell * 0.5))}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let y = 0; y < grid.rows; y++) {
      for (let x = 0; x < grid.cols; x++) {
        const amt = grid.amount[grid.index(x, y)];
        if (amt === 0) continue;
        const units = amt / SUB;
        // Dark text on bright oversaturated cells, light text otherwise.
        ctx.fillStyle = amt > capSub * 1.5 ? '#15151a' : '#f2f2f6';
        // One decimal only fits in roomy cells; hover shows the exact value.
        const label = units >= 10 || cell < 22 ? Math.round(units).toString() : units.toFixed(1);
        ctx.fillText(label, x * cell + cell / 2, y * cell + cell / 2 + 0.5);
      }
    }
  }

  /** Convert a pointer position on the canvas to a cell coordinate, or null if outside. */
  cellAt(grid: Grid, clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.floor((clientX - rect.left) / this.cell);
    const y = Math.floor((clientY - rect.top) / this.cell);
    if (x < 0 || y < 0 || x >= grid.cols || y >= grid.rows) return null;
    return { x, y };
  }
}
