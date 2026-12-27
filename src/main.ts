import GUI from 'lil-gui';
import { NEUTRAL, SUB } from './sim/grid';
import { Flow, type Neighbors } from './sim/flow';
import { Game } from './sim/game';
import { TEAMS } from './sim/teams';
import { Renderer } from './render/renderer';

const TOOLS = ['Brush', 'Stamp shape'] as const;

const params = {
  cols: 50,
  rows: 50,
  cap: 4,
  seed: 1,
  delivery: 1000,
  shapeSize: 13,
  autoPlay: false,
  leadToWin: 10,
  roundPause: 400,
  running: true,
  stepsPerFrame: 4,
  flowRate: 1,
  neighbors: 8 as Neighbors,
  brightAt: 4,
  showGridLines: true,
  showValues: false,
  showOverflow: false,
  tool: TOOLS[0] as (typeof TOOLS)[number],
  toolTeam: TEAMS[0].name,
  brushRadius: 2,
  brushAmount: 2,
};

const canvas = document.getElementById('board') as HTMLCanvasElement;
const stage = document.getElementById('stage')!;
const hoverEl = document.getElementById('hover')!;
const statusEl = document.getElementById('status')!;
const renderer = new Renderer(canvas);

const FLOW_SEED_SALT = 0x9e3779b9;
/** Safety limit for "Settle now" so a bad parameter set cannot hang the page. */
const SETTLE_LIMIT = 500_000;

let game = new Game(params.cols, params.rows, params.seed);
let flow = new Flow(game.grid, TEAMS.length, params.seed ^ FLOW_SEED_SALT);
let simSteps = 0;
/** Winning team once the battle is decided, otherwise -1. */
let winner = -1;
/** When the board last came to rest (ms), or -1 while it is flowing. */
let restSince = -1;
let dirty = true;

function fit(): void {
  const style = getComputedStyle(stage);
  const w = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const h = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  renderer.fit(game.grid, w, h);
  dirty = true;
}

/** Start a fresh battle with the current board size and seed. */
function reset(): void {
  game = new Game(params.cols, params.rows, params.seed);
  flow = new Flow(game.grid, TEAMS.length, params.seed ^ FLOW_SEED_SALT);
  simSteps = 0;
  winner = -1;
  restSince = -1;
  fit();
}

const units = (sub: number): string => (sub / SUB).toLocaleString(undefined, { maximumFractionDigits: 2 });

function updateStatus(): void {
  const totals = game.grid.totals(TEAMS.length);
  TEAMS.forEach((team, t) => {
    const el = document.getElementById(`score-${t}`)!;
    el.style.setProperty('--c', `rgb(${team.rich.join(',')})`);
    el.textContent = `${team.name} ${units(totals[t])}`;
  });
  const net = totals[0] - totals[1];
  const leader = net === 0 ? 'level' : `${TEAMS[net > 0 ? 0 : 1].name} +${units(Math.abs(net))}`;
  const capacity = game.grid.size * params.cap * SUB;
  const over = flow.overCap(params.cap * SUB);
  const full = flow.saturatedBy(params.cap * SUB);
  const state = full >= 0 ? `board full: ${TEAMS[full].name}` : over > 0 ? `flowing (${over} cells over cap)` : 'at rest';
  statusEl.textContent =
    `round ${game.round}${game.lastWinner >= 0 ? ` (${TEAMS[game.lastWinner].name})` : ''} · wins ${game.wins.join('–')} · net ${leader} ` +
    `${game.conserved() ? '✓' : '✗ NOT CONSERVED'} · capacity ${units(capacity)} · step ${simSteps.toLocaleString()} · ${state}`;
}

const flowOptions = () => ({ capSub: params.cap * SUB, rate: params.flowRate, neighbors: params.neighbors });

/** Advance the overflow by up to `count` steps. Returns false once the board is at rest. */
function advance(count: number): boolean {
  for (let n = 0; n < count; n++) {
    if (flow.step(flowOptions()) === 0) return false;
    simSteps++;
    dirty = true;
  }
  return true;
}

function settle(): void {
  if (advance(SETTLE_LIMIT)) console.warn(`Settle stopped after ${SETTLE_LIMIT} steps without coming to rest`);
}

const deliverySub = (): number => Math.round(params.delivery * SUB);
const toolTeam = (): number => TEAMS.findIndex((t) => t.name === params.toolTeam);

function winRound(team: number): void {
  if (winner >= 0) return;
  game.playRound(team, params.shapeSize, deliverySub());
  dirty = true;
}

function coinFlip(): void {
  if (winner >= 0) return;
  game.flipRound(params.shapeSize, deliverySub());
  dirty = true;
}

/** Debug pattern: each team's half ramps from empty at the centre to the top of the colour ramp at the edge. */
function rampTest(): void {
  reset();
  const { grid } = game;
  const half = Math.floor(grid.cols / 2);
  const max = params.cap * params.brightAt * SUB;
  for (let y = 0; y < grid.rows; y++) {
    for (let x = 0; x < grid.cols; x++) {
      const team = x < half ? 0 : 1;
      const span = team === 0 ? half : grid.cols - half;
      const pos = team === 0 ? half - 1 - x : x - half;
      game.add(grid.index(x, y), team, Math.round((max * (pos + 1)) / span));
    }
  }
  dirty = true;
}

function paint(cx: number, cy: number): void {
  const { grid } = game;
  const team = toolTeam();
  const r = params.brushRadius;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= grid.cols || y >= grid.rows) continue;
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r + 0.5) continue;
      game.add(grid.index(x, y), team, Math.round(params.brushAmount * SUB));
    }
  }
  dirty = true;
}

/** Stamp the tool team's shape centred on a cell (does not count as a round). */
function stampAt(cx: number, cy: number): void {
  const half = Math.floor(params.shapeSize / 2);
  game.stamp(toolTeam(), cx - half, cy - half, params.shapeSize, deliverySub());
  dirty = true;
}

// --- Debug panel ---
const gui = new GUI({ title: 'Debug', width: 250 });

const round = gui.addFolder('Round');
TEAMS.forEach((team, t) => {
  round.add({ win: () => winRound(t) }, 'win').name(`${team.name} wins round`);
});
round.add({ coinFlip }, 'coinFlip').name('Coin flip round');
round.add(params, 'autoPlay').name('auto play (A)').listen();
round.add(params, 'leadToWin', 1, 30, 1).name('round lead to win').onChange(() => (dirty = true));
round.add(params, 'roundPause', 0, 2000, 50).name('pause between rounds (ms)');
round.add(params, 'delivery', 50, 5000, 50).name('flavor per round');
round.add(params, 'shapeSize', 5, 40, 1).name('shape size (cells)');
round.add(params, 'seed', 1, 9999, 1).onFinishChange(reset);
round.add({ reset }, 'reset').name('Reset battle');

const sim = gui.addFolder('Overflow');
sim.add(params, 'running').name('run (space)').listen();
sim.add({ step: () => advance(1) }, 'step').name('Step once (→)');
sim.add({ settle }, 'settle').name('Settle now');
sim.add(params, 'stepsPerFrame', 1, 200, 1).name('steps per frame');
sim.add(params, 'flowRate', 0.05, 1, 0.05).name('flow rate');
sim.add(params, 'neighbors', [4, 8]).name('neighbours');

const board = gui.addFolder('Board');
board.add(params, 'cols', 8, 120, 1).onFinishChange(reset);
board.add(params, 'rows', 8, 120, 1).onFinishChange(reset);
board.add(params, 'cap', 1, 20, 1).name('cell cap (units)').onChange(() => (dirty = true));

const view = gui.addFolder('View');
view.add(params, 'brightAt', 1.5, 10, 0.5).name('ramp top (× cap)').onChange(() => (dirty = true));
view.add(params, 'showGridLines').name('grid lines').onChange(() => (dirty = true));
view.add(params, 'showValues').name('cell values').onChange(() => (dirty = true));
view.add(params, 'showOverflow').name('mark cells over cap').onChange(() => (dirty = true));
view.add({ rampTest }, 'rampTest').name('Colour ramp test');

const tool = gui.addFolder('Click tool');
tool.add(params, 'tool', TOOLS);
tool.add(params, 'toolTeam', TEAMS.map((t) => t.name)).name('team');
tool.add(params, 'brushRadius', 0, 8, 1).name('brush radius');
tool.add(params, 'brushAmount', 0.25, 20, 0.25).name('brush units per cell');

// --- Pointer ---
let painting = false;
let lastCell = -1;

function handlePointer(e: PointerEvent): void {
  const { grid } = game;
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
  if (params.tool === 'Stamp shape') {
    const c = renderer.cellAt(game.grid, e.clientX, e.clientY);
    if (c) stampAt(c.x, c.y);
  } else {
    painting = true;
    lastCell = -1;
    canvas.setPointerCapture(e.pointerId);
  }
  handlePointer(e);
});
canvas.addEventListener('pointermove', handlePointer);
canvas.addEventListener('pointerup', () => (painting = false));
canvas.addEventListener('pointerleave', () => (hoverEl.textContent = ''));

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === 'Space') {
    params.running = !params.running;
    e.preventDefault();
  } else if (e.code === 'KeyA') {
    params.autoPlay = !params.autoPlay;
  } else if (e.code === 'ArrowRight') {
    advance(1);
    e.preventDefault();
  }
});

new ResizeObserver(fit).observe(stage);

const tugFill = document.getElementById('tug-fill')!;
const bannerEl = document.getElementById('banner')!;
const teamCss = (team: number): string => `rgb(${TEAMS[team].rich.join(',')})`;

function updateLead(): void {
  const { team, rounds } = game.lead();
  const share = Math.min(1, rounds / params.leadToWin) * 50;
  // Team 0 pulls left, team 1 pulls right.
  tugFill.style.left = team === 0 ? `${50 - share}%` : '50%';
  tugFill.style.width = team < 0 ? '0' : `${share}%`;
  if (team >= 0) tugFill.style.background = teamCss(team);

  bannerEl.hidden = winner < 0;
  if (winner >= 0) {
    bannerEl.style.setProperty('--c', teamCss(winner));
    bannerEl.innerHTML = '<strong></strong><span></span>';
    bannerEl.children[0].textContent = `${TEAMS[winner].name} wins!`;
    bannerEl.children[1].textContent = `${game.round} rounds · ${game.wins.join('–')}`;
  }
}

/**
 * The battle loop: while the board flows, do nothing. Once it is at rest,
 * check for a winner; otherwise (in auto play) pause briefly, flip, and stamp.
 */
function battleTick(now: number): void {
  const capSub = params.cap * SUB;
  const full = flow.saturatedBy(capSub);
  if (full < 0 && flow.overCap(capSub) > 0) {
    restSince = -1;
    return;
  }
  if (restSince < 0) restSince = now;
  if (winner >= 0) return;

  const { team, rounds } = game.lead();
  const decided = full >= 0 ? full : rounds >= params.leadToWin ? team : -1;
  if (decided >= 0) {
    winner = decided;
    params.autoPlay = false;
    dirty = true;
    return;
  }
  if (params.autoPlay && params.running && now - restSince >= params.roundPause) {
    coinFlip();
    restSince = -1;
  }
}

function frame(now: number): void {
  if (params.running) advance(params.stepsPerFrame);
  battleTick(now);
  if (dirty) {
    dirty = false;
    renderer.draw(game.grid, params);
    updateStatus();
    updateLead();
  }
  requestAnimationFrame(frame);
}

fit();
requestAnimationFrame(frame);
