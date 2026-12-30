import GUI from 'lil-gui';
import { NEUTRAL, SUB } from './sim/grid';
import { Flow, type Neighbors } from './sim/flow';
import { Game } from './sim/game';
import { hashGrid, parseReplay, type BattleParams, type LiveParams, type Replay, type ReplayEvent } from './sim/replay';
import { rasterize, type Shape, type ShapeName, type Stamp } from './sim/shapes';
import { presetNameOf, presetStyle, sanitizeStyle, STYLE_LIMITS, THROW_PRESETS } from './sim/throw';
import { cleanVolley, planVolley, projectileAt, projectileStamp, singleStampVolley, type Volley } from './sim/volley';
import { brightFrom, defaultTeams, NAME_MAX, setTeams, snapshotTeams, TEAMS, type Rgb, type Team } from './sim/teams';
import { glyphMask } from './render/glyph';
import { VideoRecorder, type HudState } from './render/recorder';
import { Renderer } from './render/renderer';

const TOOLS = ['Brush', 'Stamp shape'] as const;

// Custom teams are remembered between visits.
const TEAMS_KEY = 'flavorfight.teams';
try {
  const saved = localStorage.getItem(TEAMS_KEY);
  if (saved) setTeams(JSON.parse(saved));
} catch {
  // Unreadable or blocked storage: carry on with the built-in teams.
}

const params = {
  cols: 50,
  rows: 50,
  cap: 4,
  seed: 1,
  teams: 2,
  delivery: 1000,
  shapeCells: 120,
  flyIn: 550,
  hold: 350,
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
  toolTeam: 0,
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

let game = new Game(params.cols, params.rows, params.seed, params.teams);
let flow = new Flow(game.grid, TEAMS.length, params.seed ^ FLOW_SEED_SALT);
let simSteps = 0;
/** Winning team once the battle is decided, otherwise -1. */
let winner = -1;
/** When the board last came to rest (ms), or -1 while it is flowing. */
let restSince = -1;
/** A round whose projectiles are still in the air. Overflow waits until they have all landed. */
let volley: { plan: Volley; start: number; stamps: Stamp[]; landed: boolean[]; remaining: number } | null = null;
/** Shapes that just landed, for their impact flashes. */
let flashes: Array<{ stamp: Stamp; left: number; top: number; start: number; ms: number }> = [];
/** Overflow is held until this time (ms) so a fresh stamp can be read before it melts. */
let holdUntil = 0;
const FLASH_MS = 300;
const SPLASH_FLASH_MS = 160;
let dirty = true;

const liveParams = (): LiveParams => ({
  cap: params.cap,
  flowRate: params.flowRate,
  neighbors: params.neighbors,
  leadToWin: params.leadToWin,
});
const battleParams = (): BattleParams => ({
  cols: params.cols,
  rows: params.rows,
  seed: params.seed,
  teams: params.teams,
  teamDefs: snapshotTeams(),
  ...liveParams(),
});
const newLog = (): Replay => ({ version: 1, params: battleParams(), events: [] });

/** Everything done to the board this battle, so it can be replayed. */
let log = newLog();
let lastLive = liveParams();
/** A replay being played back, and how it went. */
let playback: { data: Replay; index: number; status: 'playing' | 'verified' | 'mismatch' | 'done' } | null = null;
const replaying = (): boolean => playback?.status === 'playing';

function record(event: ReplayEvent): void {
  if (!replaying()) log.events.push(event);
}

function fit(): void {
  const style = getComputedStyle(stage);
  const w = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const h = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  renderer.fit(game.grid, w, h);
  dirty = true;
}

/** Start a fresh battle with the current board size and seed. */
function reset(): void {
  game = new Game(params.cols, params.rows, params.seed, params.teams);
  flow = new Flow(game.grid, TEAMS.length, params.seed ^ FLOW_SEED_SALT);
  simSteps = 0;
  winner = -1;
  restSince = -1;
  volley = null;
  flashes = [];
  holdUntil = 0;
  log = newLog();
  lastLive = liveParams();
  playback = null;
  fit();
}

const icons = new Map<number, string>();

/** A tiny pixel-art icon of a team's shape in its colour, as a data URL. */
function shapeIcon(team: number): string {
  let url = icons.get(team);
  if (!url) {
    const { size, cells } = rasterize(TEAMS[team].shape, 11);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    g.fillStyle = `rgb(${TEAMS[team].rich.join(',')})`;
    for (const [x, y] of cells) g.fillRect(x, y, 1, 1);
    url = c.toDataURL();
    icons.set(team, url);
  }
  return url;
}

const units = (sub: number): string => (sub / SUB).toLocaleString(undefined, { maximumFractionDigits: 2 });

const scoreEl = document.getElementById('score')!;
const activeTeams = () => TEAMS.slice(0, params.teams);

function updateStatus(): void {
  const totals = game.grid.totals(TEAMS.length);
  const active = activeTeams();
  if (scoreEl.childElementCount !== active.length) {
    scoreEl.replaceChildren(
      ...active.map(() => {
        const el = document.createElement('span');
        el.className = 'team';
        return el;
      }),
    );
  }
  active.forEach((team, t) => {
    const el = scoreEl.children[t] as HTMLElement;
    el.style.setProperty('--icon', `url(${shapeIcon(t)})`);
    el.textContent = `${team.name} ${units(totals[t])}`;
  });
  let leader: string;
  if (params.teams === 2) {
    const net = totals[0] - totals[1];
    leader = net === 0 ? 'net level' : `net ${TEAMS[net > 0 ? 0 : 1].name} +${units(Math.abs(net))}`;
  } else {
    const { team, rounds } = game.lead();
    leader = team < 0 ? 'lead tied' : `lead ${TEAMS[team].name} +${rounds} of ${params.leadToWin}`;
  }
  const capacity = game.grid.size * params.cap * SUB;
  const over = flow.overCap(params.cap * SUB);
  const full = flow.saturatedBy(params.cap * SUB);
  const state = full >= 0 ? `board full: ${TEAMS[full].name}` : over > 0 ? `flowing (${over} cells over cap)` : 'at rest';
  statusEl.textContent =
    `round ${game.round}${game.lastWinner >= 0 ? ` (${TEAMS[game.lastWinner].name})` : ''} · wins ${game.wins.slice(0, params.teams).join('–')} · ${leader} ` +
    `${game.conserved() ? '✓' : '✗ NOT CONSERVED'} · capacity ${units(capacity)} · step ${simSteps.toLocaleString()} · ${state}${playbackLabel()}`;
}

function playbackLabel(): string {
  if (!playback) return '';
  switch (playback.status) {
    case 'playing':
      return ` · REPLAY ${playback.index}/${playback.data.events.length}`;
    case 'verified':
      return ' · replay verified ✓';
    case 'mismatch':
      return ' · replay MISMATCH ✗';
    case 'done':
      return ' · replay finished';
  }
}

const flowOptions = () => ({ capSub: params.cap * SUB, rate: params.flowRate, neighbors: params.neighbors });

/** Advance the overflow by up to `count` steps. Returns false once the board is at rest. */
function advance(count: number): boolean {
  // Overflow waits while a volley is in the air, so a round always lands on one exact step.
  if (volley) return true;
  if (playback && replaying()) {
    // Never run past the step at which the next recorded event happened.
    const { data, index } = playback;
    const stop = index < data.events.length ? data.events[index].step : (data.final?.step ?? Infinity);
    count = Math.min(count, stop - simSteps);
  }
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
const toolTeam = (): number => params.toolTeam;

/** Start a round for a team: its volley flies in, then lands piece by piece. One round at a time. */
function winRound(team: number): void {
  if (winner >= 0 || volley || replaying()) return;
  startVolley(planVolley(game, team, TEAMS[team].style, deliverySub(), params.shapeCells), performance.now());
}

function coinFlip(): void {
  if (winner >= 0 || volley || replaying()) return;
  winRound(game.flipTeam());
}

function startVolley(plan: Volley, now: number): void {
  game.countRound(plan.team);
  record({ step: simSteps, type: 'round', team: plan.team, total: plan.total, shots: plan.shots });
  volley = {
    plan,
    start: now,
    stamps: plan.shots.map((p) => projectileStamp(game, plan.team, p)),
    landed: plan.shots.map(() => false),
    remaining: plan.shots.length,
  };
  dirty = true;
  if (params.flyIn <= 0 || plan.shots.length === 0) finishVolley(now);
}

/** Put one projectile's flavor on the board where it lands. */
function landShot(i: number, now: number): void {
  if (!volley || volley.landed[i]) return;
  const shot = volley.plan.shots[i];
  const stamp = volley.stamps[i];
  game.stamp(volley.plan.team, shot.land[0], shot.land[1], stamp, shot.amount);
  // game.stamp keeps the shape on the board, so flash where it really went.
  const left = Math.max(0, Math.min(game.grid.cols - stamp.size, shot.land[0]));
  const top = Math.max(0, Math.min(game.grid.rows - stamp.size, shot.land[1]));
  flashes.push({ stamp, left, top, start: now, ms: shot.splash ? SPLASH_FLASH_MS : FLASH_MS });
  volley.landed[i] = true;
  volley.remaining--;
  dirty = true;
}

/** Land everything still in the air and let the overflow resume after the hold. */
function finishVolley(now: number): void {
  if (!volley) return;
  volley.plan.shots.forEach((_, i) => landShot(i, now));
  volley = null;
  holdUntil = now + params.hold;
  dirty = true;
}

/** How far through the volley we are, in fly-in units. */
const volleyTime = (now: number): number => (volley ? (now - volley.start) / Math.max(1, params.flyIn) : 0);

function volleyTick(now: number): void {
  if (!volley) return;
  const t = volleyTime(now);
  volley.plan.shots.forEach((shot, i) => {
    if (t >= shot.launch + shot.flight) landShot(i, now);
  });
  if (volley.remaining <= 0) finishVolley(now);
}

function drawVolley(now: number): void {
  if (!volley) return;
  const t = volleyTime(now);
  const { plan, stamps, landed } = volley;
  plan.shots.forEach((shot, i) => {
    if (landed[i] || t < shot.launch) return;
    const p = (t - shot.launch) / Math.max(0.0001, shot.flight);
    const stamp = stamps[i];
    const [x, y] = projectileAt(shot, p, game.grid.cols - stamp.size, game.grid.rows - stamp.size);
    renderer.drawShape(stamp, x, y, plan.team, shot.splash ? 0.9 : 0.55 + 0.45 * p);
  });
}

/** Debug pattern: each team's half ramps from empty at the centre to the top of the colour ramp at the edge. */
function rampTest(): void {
  if (replaying()) return;
  reset();
  const max = params.cap * params.brightAt * SUB;
  record({ step: 0, type: 'ramp', max });
  doRamp(max);
}

function doRamp(max: number): void {
  const { grid } = game;
  const half = Math.floor(grid.cols / 2);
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
  if (replaying() || volley) return;
  const amount = Math.round(params.brushAmount * SUB);
  record({ step: simSteps, type: 'paint', team: toolTeam(), cx, cy, radius: params.brushRadius, amount });
  doPaint(toolTeam(), cx, cy, params.brushRadius, amount);
}

function doPaint(team: number, cx: number, cy: number, r: number, amount: number): void {
  const { grid } = game;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= grid.cols || y >= grid.rows) continue;
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r + 0.5) continue;
      game.add(grid.index(x, y), team, amount);
    }
  }
  dirty = true;
}

/** Stamp the tool team's shape centred on a cell (does not count as a round). */
function stampAt(cx: number, cy: number): void {
  if (replaying() || volley) return;
  const team = toolTeam();
  const half = Math.floor(game.stampFor(team, params.shapeCells).size / 2);
  const event = { team, left: cx - half, top: cy - half, cells: params.shapeCells, total: deliverySub() };
  record({ step: simSteps, type: 'stamp', ...event });
  doStamp(event.team, event.left, event.top, event.cells, event.total);
}

function doStamp(team: number, left: number, top: number, cells: number, total: number): void {
  game.stamp(team, left, top, game.stampFor(team, cells), total);
  dirty = true;
}

// --- Replay ---

const atRest = (): boolean => {
  const capSub = params.cap * SUB;
  return flow.saturatedBy(capSub) >= 0 || flow.overCap(capSub) === 0;
};

/** The battle so far as a replay, fingerprinted so playback can be verified. */
function currentReplay(): Replay {
  return { ...log, events: [...log.events], final: { step: simSteps, hash: hashGrid(game.grid) } };
}

function startReplay(data: Replay): void {
  const { teamDefs, ...settings } = data.params;
  Object.assign(params, settings);
  // Show the battle with the teams it was played with.
  applyTeams(teamDefs ?? defaultTeams());
  params.autoPlay = false;
  params.running = true;
  reset();
  log = { version: 1, params: data.params, events: [...data.events] };
  playback = { data, index: 0, status: 'playing' };
  syncTeamUi();
}

function applyEvent(event: ReplayEvent, now: number): void {
  switch (event.type) {
    case 'round': {
      const team = Math.max(0, Math.min(TEAMS.length - 1, Math.round(event.team)));
      const plan = event.shots
        ? cleanVolley(team, event.total, event.shots, game.grid.size)
        : singleStampVolley(team, event.left ?? 0, event.top ?? 0, event.cells ?? params.shapeCells, event.total);
      startVolley(plan, now);
      break;
    }
    case 'stamp':
      doStamp(event.team, event.left, event.top, event.cells, event.total);
      break;
    case 'paint':
      doPaint(event.team, event.cx, event.cy, event.radius, event.amount);
      break;
    case 'ramp':
      doRamp(event.max);
      break;
    case 'teams':
      applyTeams(event.teams);
      break;
    case 'params':
      params.cap = event.cap;
      params.flowRate = event.flowRate;
      params.neighbors = event.neighbors;
      params.leadToWin = event.leadToWin;
      lastLive = liveParams();
      refreshGui();
      break;
  }
  dirty = true;
}

/** Feed recorded events back in at the steps they originally happened. */
function playbackTick(now: number): void {
  if (!playback || playback.status !== 'playing' || volley) return;
  const { data } = playback;
  const finish = (status: 'verified' | 'mismatch' | 'done'): void => {
    playback!.status = status;
    lastLive = liveParams();
    dirty = true;
  };
  while (playback.index < data.events.length) {
    const event = data.events[playback.index];
    if (event.step > simSteps) {
      // The board should still be flowing toward this event's step.
      if (params.running && performance.now() >= holdUntil && atRest()) finish('mismatch');
      return;
    }
    playback.index++;
    applyEvent(event, now);
    if (volley) return;
  }
  const { final } = data;
  if (!final) finish('done');
  else if (simSteps >= final.step) finish(hashGrid(game.grid) === final.hash ? 'verified' : 'mismatch');
  else if (params.running && performance.now() >= holdUntil && atRest()) finish('mismatch');
}

function download(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function saveReplay(): void {
  const data = playback && replaying() ? playback.data : currentReplay();
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `flavorfight-seed${data.params.seed}.json`);
}

const fileInput = document.createElement('input');
fileInput.type = 'file';
fileInput.accept = '.json,application/json';
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  try {
    startReplay(parseReplay(await file.text()));
  } catch (err) {
    alert(err instanceof Error ? err.message : 'Could not read that replay file');
  }
});

// --- Video ---

const recorder = new VideoRecorder();
/** Stop recording automatically shortly after a winner is declared. */
let recordUntilWin = false;
let stopTimer = 0;

function hudState(): HudState {
  const shares = boardShares();
  const { team, rounds } = game.lead();
  return {
    teams: activeTeams().map((t, i) => ({
      name: t.name,
      color: `rgb(${t.rich.join(',')})`,
      wins: game.wins[i],
      share: shares[i],
    })),
    round: game.round,
    leadTeam: team,
    leadShare: rounds / params.leadToWin,
    winner,
  };
}

async function stopRecording(): Promise<void> {
  clearTimeout(stopTimer);
  stopTimer = 0;
  recordUntilWin = false;
  if (!recorder.active) return;
  const blob = await recorder.stop();
  recordButton.name('Record video');
  download(blob, `flavorfight-seed${params.seed}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`);
}

function toggleRecording(): void {
  if (recorder.active) {
    void stopRecording();
  } else if (!VideoRecorder.supported) {
    alert('This browser cannot record video from a canvas.');
  } else {
    recorder.start(canvas);
    recordButton.name('■ Stop and save video');
  }
}

/** Reset, start recording and auto play; the video saves itself once a winner is declared. */
function recordFullBattle(): void {
  if (recorder.active) return;
  reset();
  toggleRecording();
  if (!recorder.active) return;
  recordUntilWin = true;
  params.running = true;
  params.autoPlay = true;
}

// --- Debug panel ---
const gui = new GUI({ title: 'Debug', width: 250 });

const round = gui.addFolder('Round');
round
  .add(params, 'teams', [2, 3])
  .name('teams')
  .onChange(() => {
    // A lead is harder to build against two rivals, so three-team battles need a shorter one.
    params.leadToWin = params.teams === 2 ? 10 : 5;
    reset();
    syncTeamUi();
  });
const winButtons = TEAMS.map((team, t) => round.add({ win: () => winRound(t) }, 'win').name(`${team.name} wins round`));
const flipButton = round.add({ coinFlip }, 'coinFlip');

/** Show the round buttons for the teams taking part. */
function syncTeamUi(): void {
  winButtons.forEach((button, t) => button.show(t < params.teams));
  winButtons.forEach((button, t) => button.name(`${TEAMS[t].name} wins round`));
  flipButton.name(params.teams === 2 ? 'Coin flip round' : 'Random winner round');
  teamFolders.forEach((folder, t) => {
    folder.title(TEAMS[t].name);
    folder.show(t < params.teams);
  });
  const names = TEAMS.map((t) => t.name).join('\n');
  if (names !== toolTeamNames) {
    toolTeamNames = names;
    toolTeamCtl = toolTeamCtl.options(teamOptions()).name('team');
  }
  colourNote.text = colourWarning();
  refreshGui();
}
round.add(params, 'autoPlay').name('auto play (A)').listen();
round.add(params, 'leadToWin', 1, 30, 1).name('round lead to win').onChange(() => (dirty = true));
round.add(params, 'roundPause', 0, 2000, 50).name('pause between rounds (ms)');
round.add(params, 'delivery', 50, 5000, 50).name('flavor per round');
round.add(params, 'shapeCells', 20, 400, 5).name('shape area (cells)');
round.add(params, 'flyIn', 0, 2000, 50).name('fly-in (ms)');
round.add(params, 'hold', 0, 2000, 50).name('hold before melt (ms)');
round.add(params, 'seed', 1, 9999, 1).onFinishChange(reset);
round.add({ reset }, 'reset').name('Reset battle');

// --- Team editor ---

const BUILTIN_STAMPS: Record<ShapeName, string> = { heart: 'Heart', bolt: 'Bolt', star: 'Star', blob: 'Blob' };
const CUSTOM_THROW = 'Custom';
const CUSTOM_STAMP = 'Custom (emoji or text)';
const NEUTRAL_RGB: Rgb = [58, 58, 66];

const toHex = (c: Rgb): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const fromHex = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
const colourGap = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** What the editor fields currently show for each team. */
const forms = TEAMS.map((team) => ({
  name: '',
  color: '#000000',
  stamp: BUILTIN_STAMPS.heart,
  custom: '',
  preset: CUSTOM_THROW,
  style: { ...team.style },
}));

function loadForms(): void {
  TEAMS.forEach((team, t) => {
    const form = forms[t];
    form.name = team.name;
    form.color = toHex(team.rich);
    Object.assign(form.style, team.style);
    form.preset = presetNameOf(team.style) ?? CUSTOM_THROW;
    if (typeof team.shape === 'string') {
      form.stamp = BUILTIN_STAMPS[team.shape];
    } else {
      form.stamp = CUSTOM_STAMP;
      form.custom = team.shape.label;
    }
  });
}
loadForms();

/** A plain-words warning when team colours would be hard to tell apart on the board. */
function colourWarning(): string {
  const active = activeTeams();
  for (let a = 0; a < active.length; a++) {
    if (colourGap(active[a].rich, NEUTRAL_RGB) < 45) return `${active[a].name} is hard to see on the empty board`;
    for (let b = a + 1; b < active.length; b++) {
      if (colourGap(active[a].rich, active[b].rich) < 70) return `${active[a].name} and ${active[b].name} look alike`;
    }
  }
  return 'colours are distinct';
}

/** Redraw everything that shows a team's name, colour or shape. */
function teamsChanged(): void {
  icons.clear();
  dirty = true;
  syncTeamUi();
}

/** Remember the teams for next visit and note the change in the battle log. */
function commitTeams(): void {
  try {
    localStorage.setItem(TEAMS_KEY, JSON.stringify(snapshotTeams()));
  } catch {
    // Storage unavailable: the teams still apply for this visit.
  }
  if (replaying()) return;
  if (log.events.length === 0 && simSteps === 0) log.params.teamDefs = snapshotTeams();
  else record({ step: simSteps, type: 'teams', teams: snapshotTeams() });
}

let commitTimer = 0;

/** Replace the teams wholesale (a replay's teams, or the defaults) without saving them. */
function applyTeams(teams: Team[]): void {
  setTeams(teams);
  loadForms();
  teamsChanged();
}

/** Apply one team's editor fields. `settling` is true while a colour is still being dragged. */
function editTeam(t: number, settling = false): void {
  if (replaying()) {
    loadForms();
    refreshGui();
    return;
  }
  const team = TEAMS[t];
  const form = forms[t];
  let shape: Shape = team.shape;
  if (form.stamp === CUSTOM_STAMP) {
    const mask = glyphMask(form.custom.slice(0, 8));
    if (mask) shape = mask;
  } else {
    shape = (Object.keys(BUILTIN_STAMPS) as ShapeName[]).find((k) => BUILTIN_STAMPS[k] === form.stamp) ?? team.shape;
  }
  // Anything already in the air was planned with the old stamp, so land it first.
  if (shape !== team.shape && volley) finishVolley(performance.now());
  const rich = fromHex(form.color);
  const recoloured = rich.join() !== team.rich.join();
  TEAMS[t] = {
    name: form.name.trim().slice(0, NAME_MAX) || defaultTeams()[t].name,
    shape,
    rich,
    bright: recoloured ? brightFrom(rich) : team.bright,
    style: team.style,
  };
  loadForms();
  teamsChanged();
  clearTimeout(commitTimer);
  if (settling) commitTimer = window.setTimeout(commitTeams, 300);
  else commitTeams();
}

/** Apply a team's throw controls: a whole preset, or the individual sliders. */
function editThrow(t: number, fromPreset: boolean): void {
  if (replaying()) {
    loadForms();
    refreshGui();
    return;
  }
  const form = forms[t];
  const style =
    fromPreset && form.preset !== CUSTOM_THROW ? presetStyle(form.preset) : sanitizeStyle(form.style, TEAMS[t].style);
  TEAMS[t] = { ...TEAMS[t], style };
  loadForms();
  refreshGui();
  // Throw style only shapes future rounds, so saving can wait until the slider settles.
  clearTimeout(commitTimer);
  commitTimer = window.setTimeout(commitTeams, 300);
}

const teamsFolder = gui.addFolder('Teams');
const teamFolders = TEAMS.map((_, t) => {
  const folder = teamsFolder.addFolder(TEAMS[t].name);
  const form = forms[t];
  folder.add(form, 'name').onFinishChange(() => editTeam(t));
  folder.addColor(form, 'color').name('colour').onChange(() => editTeam(t, true));
  folder.add(form, 'stamp', [...Object.values(BUILTIN_STAMPS), CUSTOM_STAMP]).onChange(() => editTeam(t));
  folder
    .add(form, 'custom')
    .name('emoji or text')
    .onFinishChange(() => {
      if (form.custom.trim()) form.stamp = CUSTOM_STAMP;
      editTeam(t);
    });
  const toss = folder.addFolder('Throw');
  const change = (): void => editThrow(t, false);
  const L = STYLE_LIMITS;
  toss.add(form, 'preset', [...Object.keys(THROW_PRESETS), CUSTOM_THROW]).name('style').onChange(() => editThrow(t, true));
  toss.add(form.style, 'shots', L.shots[0], L.shots[1], 1).name('shots per round').onChange(change);
  toss.add(form.style, 'shotBody', ['stamp', 'blob']).name('shot shape').onChange(change);
  toss.add(form.style, 'spread', L.spread[0], L.spread[1], 1).name('burst spread (cells)').onChange(change);
  toss.add(form.style, 'stagger', L.stagger[0], L.stagger[1], 0.02).name('burst stagger').onChange(change);
  toss.add(form.style, 'splashShare', L.splashShare[0], L.splashShare[1], 0.05).name('splash share').onChange(change);
  toss.add(form.style, 'splashCount', L.splashCount[0], L.splashCount[1], 1).name('droplets per shot').onChange(change);
  toss.add(form.style, 'splashBody', ['stamp', 'blob']).name('droplet shape').onChange(change);
  toss.add(form.style, 'splashReach', L.splashReach[0], L.splashReach[1], 1).name('splash reach (cells)').onChange(change);
  toss.add(form.style, 'splashCone', L.splashCone[0], L.splashCone[1], 10).name('splash fan (degrees)').onChange(change);
  toss.add(form.style, 'wall', ['splat', 'bounce']).name('at the wall').onChange(change);
  folder.close();
  return folder;
});
const colourNote = { text: '' };
teamsFolder.add(colourNote, 'text').name('check').disable();
teamsFolder
  .add({ reset: () => { applyTeams(defaultTeams()); commitTeams(); } }, 'reset')
  .name('Reset teams to defaults');
teamsFolder.close();

const capture = gui.addFolder('Replay and video');
capture.add({ replay: () => startReplay(playback && replaying() ? playback.data : currentReplay()) }, 'replay').name('Replay this battle');
capture.add({ saveReplay }, 'saveReplay').name('Save replay file');
capture.add({ load: () => fileInput.click() }, 'load').name('Load replay file');
const recordButton = capture.add({ toggleRecording }, 'toggleRecording').name('Record video');
capture.add({ recordFullBattle }, 'recordFullBattle').name('Record a full battle');

const refreshGui = (): void => gui.controllersRecursive().forEach((c) => c.updateDisplay());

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

board.close();

const view = gui.addFolder('View');
view.add(params, 'brightAt', 1.5, 10, 0.5).name('ramp top (× cap)').onChange(() => (dirty = true));
view.add(params, 'showGridLines').name('grid lines').onChange(() => (dirty = true));
view.add(params, 'showValues').name('cell values').onChange(() => (dirty = true));
view.add(params, 'showOverflow').name('mark cells over cap').onChange(() => (dirty = true));
view.add({ rampTest }, 'rampTest').name('Colour ramp test');

const tool = gui.addFolder('Click tool');
tool.add(params, 'tool', TOOLS);
/** Dropdown entries for picking a team; duplicate names get a number so each stays selectable. */
function teamOptions(): Record<string, number> {
  const options: Record<string, number> = {};
  TEAMS.forEach((team, t) => {
    options[team.name in options ? `${team.name} (${t + 1})` : team.name] = t;
  });
  return options;
}
let toolTeamNames = TEAMS.map((t) => t.name).join('\n');
let toolTeamCtl = tool.add(params, 'toolTeam', teamOptions()).name('team');
tool.add(params, 'brushRadius', 0, 8, 1).name('brush radius');
tool.add(params, 'brushAmount', 0.25, 20, 0.25).name('brush units per cell');
tool.close();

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
/** Fraction of the board's capacity each active team holds. */
function boardShares(): number[] {
  const totals = game.grid.totals(TEAMS.length);
  const capacity = game.grid.size * params.cap * SUB;
  return activeTeams().map((_, t) => Math.min(1, totals[t] / capacity));
}

const teamCss = (team: number): string => `rgb(${TEAMS[team].rich.join(',')})`;

const tugEl = document.getElementById('tug')!;

function updateLead(): void {
  if (params.teams === 2) {
    // Tug-of-war: team 0 pulls left, team 1 pulls right.
    if (tugEl.firstElementChild !== tugFill) tugEl.replaceChildren(tugFill);
    tugEl.classList.remove('shares');
    const { team, rounds } = game.lead();
    const share = Math.min(1, rounds / params.leadToWin) * 50;
    tugFill.style.left = team === 0 ? `${50 - share}%` : '50%';
    tugFill.style.width = team < 0 ? '0' : `${share}%`;
    if (team >= 0) tugFill.style.background = teamCss(team);
  } else {
    // Each team's share of the board's capacity, side by side.
    if (!tugEl.classList.contains('shares') || tugEl.childElementCount !== params.teams) {
      tugEl.classList.add('shares');
      tugEl.replaceChildren(...activeTeams().map(() => document.createElement('div')));
    }
    boardShares().forEach((share, t) => {
      const el = tugEl.children[t] as HTMLElement;
      el.style.width = `${share * 100}%`;
      el.style.background = teamCss(t);
    });
  }

  bannerEl.hidden = winner < 0;
  if (winner >= 0) {
    bannerEl.style.setProperty('--c', teamCss(winner));
    bannerEl.innerHTML = '<strong></strong><span></span>';
    bannerEl.children[0].textContent = `${TEAMS[winner].name} wins!`;
    bannerEl.children[1].textContent = `${game.round} rounds · ${game.wins.slice(0, params.teams).join('–')}`;
  }
}

/**
 * The battle loop: while the board flows, do nothing. Once it is at rest,
 * check for a winner; otherwise (in auto play) pause briefly, flip, and stamp.
 */
function battleTick(now: number): void {
  if (volley) {
    restSince = -1;
    return;
  }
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
  volleyTick(now);
  if (flashes.length > 0) {
    flashes = flashes.filter((f) => now - f.start < f.ms);
    dirty = true;
  }
  playbackTick(now);
  if (!replaying()) {
    const live = liveParams();
    if ((Object.keys(live) as Array<keyof LiveParams>).some((k) => live[k] !== lastLive[k])) {
      record({ step: simSteps, type: 'params', ...live });
      lastLive = live;
    }
  }
  if (params.running && now >= holdUntil) advance(params.stepsPerFrame);
  battleTick(now);
  if (recordUntilWin && winner >= 0 && !stopTimer) stopTimer = window.setTimeout(() => void stopRecording(), 2500);
  if (volley) dirty = true;
  if (dirty) {
    dirty = false;
    renderer.draw(game.grid, params);
    for (const f of flashes) renderer.drawFlash(f.stamp, f.left, f.top, 1 - (now - f.start) / f.ms);
    drawVolley(now);
    updateStatus();
    updateLead();
  }
  if (recorder.active) recorder.frame(canvas, hudState());
  requestAnimationFrame(frame);
}

// Handle for poking at the sim from the browser console.
Object.assign(window, { flavorfight: { currentReplay, startReplay, recorder, params } });

syncTeamUi();
fit();
requestAnimationFrame(frame);
