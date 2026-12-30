import type { Game } from './game';
import type { Rng } from './rng';
import type { Stamp } from './shapes';
import type { Body, ThrowStyle, Wall } from './throw';

/**
 * One piece of a round's delivery. Positions are the top-left corner of the
 * projectile's footprint, in cells (fractions allowed while in flight). Times
 * are fractions of the fly-in time, so a volley can be played at any speed.
 */
export interface Projectile {
  body: Body;
  /** Footprint size to aim for, in cells. */
  cells: number;
  /** Sub-units of flavor it carries. */
  amount: number;
  from: [number, number];
  /** Where it would end up with no walls in the way. */
  to: [number, number];
  /** Where it actually lands (whole cells, on the board). */
  land: [number, number];
  wall: Wall;
  launch: number;
  flight: number;
  /** True for a droplet thrown off by another projectile's impact. */
  splash: boolean;
}

/** Everything one round delivers. The projectile amounts add up to exactly `total`. */
export interface Volley {
  team: number;
  total: number;
  shots: Projectile[];
}

const SPLASH_FLIGHT = 0.7;

/** Split a whole number into parts in proportion to the weights, with nothing lost to rounding. */
export function splitExact(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0 || sum <= 0) return weights.map(() => 0);
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  let left = total - parts.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % parts.length, left--) parts[i]++;
  return parts;
}

/** Reflect a coordinate back and forth between 0 and max, like a ball between two walls. */
function fold(v: number, max: number): number {
  if (max <= 0) return 0;
  const period = max * 2;
  const m = ((v % period) + period) % period;
  return m > max ? period - m : m;
}

/** Two decimals is plenty for a flight path and keeps replay files small. */
const r2 = (v: number): number => Math.round(v * 100) / 100;

const clamp = (v: number, max: number): number => Math.max(0, Math.min(Math.max(0, max), v));

const bound = (v: number, max: number, wall: Wall): number => (wall === 'bounce' ? fold(v, max) : clamp(v, max));

/** The footprint a projectile stamps: the team's shape or a blob, sized for its share of the flavor. */
export function projectileStamp(game: Game, team: number, p: Pick<Projectile, 'body' | 'cells'>): Stamp {
  return p.body === 'blob' ? game.blobFor(p.cells) : game.stampFor(team, p.cells);
}

/** Where a projectile's top-left corner is at time t (0..1) through its flight. */
export function projectileAt(p: Projectile, t: number, maxX: number, maxY: number): [number, number] {
  const u = Math.max(0, Math.min(1, t));
  const dx = p.to[0] - p.from[0];
  const dy = p.to[1] - p.from[1];
  if (p.splash) {
    // Droplets leave fast and slow down, and obey the walls on the way.
    const ease = 1 - (1 - u) * (1 - u);
    return [bound(p.from[0] + dx * ease, maxX, p.wall), bound(p.from[1] + dy * ease, maxY, p.wall)];
  }
  // Main shots accelerate into the board on a shallow arc.
  const ease = u * u;
  const arc = Math.sin(Math.PI * u) * 5;
  const sideways = Math.abs(dx) >= Math.abs(dy);
  return [p.from[0] + dx * ease - (sideways ? 0 : arc), p.from[1] + dy * ease - (sideways ? arc : 0)];
}

/** When the last projectile lands, in fly-in units. */
export const volleyLength = (volley: Volley): number =>
  volley.shots.reduce((end, p) => Math.max(end, p.launch + p.flight), 0);

function landing(game: Game, stamp: Stamp, x: number, y: number, wall: Wall): [number, number] {
  const maxX = game.grid.cols - stamp.size;
  const maxY = game.grid.rows - stamp.size;
  return [Math.round(bound(x, maxX, wall)), Math.round(bound(y, maxY, wall))];
}

/**
 * Plan a round for a team in its throw style: pick an aim point, then lay out
 * the main shots and the droplets each one throws off. Uses the game's seeded
 * randomness, so the same battle plans the same volleys.
 */
export function planVolley(game: Game, team: number, style: ThrowStyle, total: number, shapeCells: number): Volley {
  const { grid } = game;
  const rng: Rng = game.rng;
  const shots: Projectile[] = [];

  // Aim as if throwing one full-size stamp, so every style covers the board evenly.
  const aim = game.stampFor(team, shapeCells);
  const aimX = rng.int(grid.cols - aim.size + 1) + aim.size / 2;
  const aimY = rng.int(grid.rows - aim.size + 1) + aim.size / 2;

  const splashes = style.splashCount > 0 && style.splashShare > 0;
  const splashTotal = splashes ? Math.round(total * style.splashShare) : 0;
  const count = Math.max(1, style.shots);
  const mainParts = splitExact(total - splashTotal, new Array<number>(count).fill(1));
  const splashParts = splitExact(splashTotal, new Array<number>(count).fill(1));
  const cellsFor = (amount: number): number => Math.max(1, Math.round((shapeCells * amount) / Math.max(1, total)));
  const side = team % 4;

  for (let s = 0; s < count; s++) {
    // Scatter burst shots in a disc around the aim point.
    const angle = rng.next() * Math.PI * 2;
    const radius = count > 1 ? Math.sqrt(rng.next()) * style.spread : 0;
    const main = { body: style.shotBody, cells: cellsFor(mainParts[s]) };
    const stamp = projectileStamp(game, team, main);
    const land = landing(
      game,
      stamp,
      aimX + Math.cos(angle) * radius - stamp.size / 2,
      aimY + Math.sin(angle) * radius - stamp.size / 2,
      'splat',
    );
    // Enter from the team's side of the board: left, right, top, bottom.
    const from: [number, number] = [land[0], land[1]];
    if (side === 0) from[0] = -stamp.size - 1;
    else if (side === 1) from[0] = grid.cols + 1;
    else if (side === 2) from[1] = -stamp.size - 1;
    else from[1] = grid.rows + 1;
    const launch = r2(s * style.stagger);
    shots.push({ ...main, amount: mainParts[s], from, to: land, land, wall: 'splat', launch, flight: 1, splash: false });

    if (splashParts[s] <= 0) continue;
    // Droplets fan out around the direction the shot was travelling.
    const heading = Math.atan2(land[1] - from[1], land[0] - from[0]);
    const cone = (style.splashCone * Math.PI) / 180;
    const weights = Array.from({ length: style.splashCount }, () => 0.5 + rng.next());
    splitExact(splashParts[s], weights).forEach((amount) => {
      const drop = { body: style.splashBody, cells: cellsFor(amount) };
      const dropStamp = projectileStamp(game, team, drop);
      const a = heading + (rng.next() - 0.5) * cone;
      const reach = style.splashReach * (0.35 + 0.65 * rng.next());
      const start: [number, number] = [
        r2(land[0] + stamp.size / 2 - dropStamp.size / 2),
        r2(land[1] + stamp.size / 2 - dropStamp.size / 2),
      ];
      const to: [number, number] = [r2(start[0] + Math.cos(a) * reach), r2(start[1] + Math.sin(a) * reach)];
      if (amount <= 0) return;
      shots.push({
        ...drop,
        amount,
        from: start,
        to,
        land: landing(game, dropStamp, to[0], to[1], style.wall),
        wall: style.wall,
        launch: r2(launch + 1),
        flight: SPLASH_FLIGHT,
        splash: true,
      });
    });
  }
  return { team, total, shots };
}

/** A volley that is just one stamp at a fixed spot, as rounds worked before throw styles. */
export function singleStampVolley(team: number, left: number, top: number, cells: number, total: number): Volley {
  return {
    team,
    total,
    shots: [
      {
        body: 'stamp',
        cells,
        amount: total,
        from: [left, top],
        to: [left, top],
        land: [left, top],
        wall: 'splat',
        launch: 0,
        flight: 1,
        splash: false,
      },
    ],
  };
}

const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const pair = (v: unknown): [number, number] => {
  const a = Array.isArray(v) ? v : [];
  return [finite(a[0], 0), finite(a[1], 0)];
};

/** Tidy a volley read from a replay file so odd values cannot break playback. */
export function cleanVolley(team: number, total: number, shots: unknown, cellLimit: number): Volley {
  const list = Array.isArray(shots) ? shots.slice(0, 2000) : [];
  return {
    team,
    total,
    shots: list.map((raw): Projectile => {
      const p = (raw ?? {}) as Partial<Projectile>;
      return {
        body: p.body === 'blob' ? 'blob' : 'stamp',
        cells: Math.max(1, Math.min(cellLimit, Math.round(finite(p.cells, 1)))),
        amount: Math.max(0, Math.round(finite(p.amount, 0))),
        from: pair(p.from),
        to: pair(p.to),
        land: pair(p.land).map(Math.round) as [number, number],
        wall: p.wall === 'bounce' ? 'bounce' : 'splat',
        launch: Math.max(0, Math.min(20, finite(p.launch, 0))),
        flight: Math.max(0, Math.min(20, finite(p.flight, 1))),
        splash: p.splash === true,
      };
    }),
  };
}
