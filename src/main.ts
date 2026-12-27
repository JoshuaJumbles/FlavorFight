import GUI from 'lil-gui';
import { Grid, NEUTRAL, SUB } from './sim/grid';
import { TEAMS } from './sim/teams';
import { Renderer } from './render/renderer';

const params = {
  cols: 50,
  rows: 50,
  cap: 4,
  brightAt: 4,
  showGridLines: true,
  showValues: false,
  brushTeam: TEAMS[0].name,
  brushRadius: 2,
  brushAmount: 2,
};

const canvas = document.getElementById('board') as HTMLCanvasElement;
const stage = document.getElementById('stage')!;
const hoverEl = document.getElementById('hover')!;
const netEl = document.getElementById('net')!;
const renderer = new Renderer(canvas);

let grid = new Grid(params.cols, params.rows);
let dirty = true;

function fit(): void {
  const style = getComputedStyle(stage);
  const w = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const h = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  renderer.fit(grid, w, h);
  dirty = true;
}

function rebuild(): void {
  grid = new Grid(params.cols, params.rows);
  fit();
}

const units = (sub: number): string => (sub / SUB).toLocaleString(undefined, { maximumFractionDigits: 2 });

function updateScore(): void {
  const totals = grid.totals(TEAMS.length);
  const capacity = grid.size * params.cap * SUB;
  TEAMS.forEach((team, t) => {
    const el = document.getElementById(`score-${t}`)!;
    el.style.setProperty('--c', `rgb(${team.rich.join(',')})`);
    el.textContent = `${team.name} ${units(totals[t])}`;
  });
  netEl.textContent = `board capacity ${units(capacity)}`;
}

/** Debug pattern: each team's half ramps from empty at the centre to the top of the colour ramp at the edge. */
function rampTest(): void {
  grid.clear();
  const half = Math.floor(grid.cols / 2);
  const max = params.cap * params.brightAt * SUB;
  for (let y = 0; y < grid.rows; y++) {
    for (let x = 0; x < grid.cols; x++) {
      const team = x < half ? 0 : 1;
      const span = team === 0 ? half : grid.cols - half;
      const pos = team === 0 ? half - 1 - x : x - half;
      grid.add(grid.index(x, y), team, Math.round((max * (pos + 1)) / span));
    }
  }
  dirty = true;
}

function paint(cx: number, cy: number): void {
  const team = TEAMS.findIndex((t) => t.name === params.brushTeam);
  const r = params.brushRadius;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= grid.cols || y >= grid.rows) continue;
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r + 0.5) continue;
      grid.add(grid.index(x, y), team, Math.round(params.brushAmount * SUB));
    }
  }
  dirty = true;
}

// --- Debug panel ---
const gui = new GUI({ title: 'Debug', width: 250 });

const board = gui.addFolder('Board');
board.add(params, 'cols', 8, 120, 1).onFinishChange(rebuild);
board.add(params, 'rows', 8, 120, 1).onFinishChange(rebuild);
board.add(params, 'cap', 1, 20, 1).name('cell cap (units)').onChange(() => (dirty = true));

const view = gui.addFolder('View');
view.add(params, 'brightAt', 1.5, 10, 0.5).name('ramp top (× cap)').onChange(() => (dirty = true));
view.add(params, 'showGridLines').name('grid lines').onChange(() => (dirty = true));
view.add(params, 'showValues').name('cell values').onChange(() => (dirty = true));

const brush = gui.addFolder('Brush (click / drag)');
brush.add(params, 'brushTeam', TEAMS.map((t) => t.name)).name('team');
brush.add(params, 'brushRadius', 0, 8, 1).name('radius');
brush.add(params, 'brushAmount', 0.25, 20, 0.25).name('units per cell');

gui.add({ rampTest }, 'rampTest').name('Colour ramp test');
gui.add({ clear: () => { grid.clear(); dirty = true; } }, 'clear').name('Clear board');

// --- Pointer ---
let painting = false;
let lastCell = -1;

function handlePointer(e: PointerEvent): void {
  const c = renderer.cellAt(grid, e.clientX, e.clientY);
  if (!c) {
    hoverEl.textContent = '';
    return;
  }
  const i = grid.index(c.x, c.y);
  if (painting && i !== lastCell) {
    lastCell = i;
    paint(c.x, c.y);
  }
  const o = grid.owner[i];
  const who = o === NEUTRAL ? 'neutral' : `${TEAMS[o - 1].name} ${units(grid.amount[i])}`;
  hoverEl.textContent = `(${c.x}, ${c.y}) ${who}`;
}

canvas.addEventListener('pointerdown', (e) => {
  painting = true;
  lastCell = -1;
  canvas.setPointerCapture(e.pointerId);
  handlePointer(e);
});
canvas.addEventListener('pointermove', handlePointer);
canvas.addEventListener('pointerup', () => (painting = false));
canvas.addEventListener('pointerleave', () => (hoverEl.textContent = ''));

new ResizeObserver(fit).observe(stage);

function frame(): void {
  if (dirty) {
    dirty = false;
    renderer.draw(grid, params);
    updateScore();
  }
  requestAnimationFrame(frame);
}

fit();
requestAnimationFrame(frame);
