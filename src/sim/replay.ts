import type { Neighbors } from './flow';
import type { Grid } from './grid';
import type { Team } from './teams';
import type { Projectile } from './volley';

/** Settings that can change mid-battle and affect the simulation. */
export interface LiveParams {
  cap: number;
  flowRate: number;
  neighbors: Neighbors;
  leadToWin: number;
}

/** Settings fixed for a whole battle; changing any of them starts a new one. */
export interface BattleParams extends LiveParams {
  cols: number;
  rows: number;
  seed: number;
  /** How many teams take part. */
  teams: number;
  /** Names, colours and shapes at the start of the battle. Absent in older replays, which used the built-in teams. */
  teamDefs?: Team[];
}

/**
 * Everything that was done to the board, keyed by the overflow step count at
 * which it happened. Overflow itself is deterministic, so replaying these
 * events at the same steps reproduces the battle exactly.
 */
export type ReplayEvent =
  | {
      step: number;
      type: 'round';
      team: number;
      total: number;
      /** Every projectile of the round. Absent in older replays, which give one stamp's position instead. */
      shots?: Projectile[];
      left?: number;
      top?: number;
      cells?: number;
    }
  | { step: number; type: 'stamp'; team: number; left: number; top: number; cells: number; total: number }
  | { step: number; type: 'paint'; team: number; cx: number; cy: number; radius: number; amount: number }
  | { step: number; type: 'ramp'; max: number }
  | { step: number; type: 'teams'; teams: Team[] }
  | ({ step: number; type: 'params' } & LiveParams);

export interface Replay {
  version: 1;
  params: BattleParams;
  events: ReplayEvent[];
  /** Board fingerprint at the moment the replay was saved, to verify playback. */
  final?: { step: number; hash: string };
}

/** FNV-1a fingerprint of the whole board. */
export function hashGrid(grid: Grid): string {
  let h = 0x811c9dc5;
  const mix = (v: number): void => {
    for (let b = 0; b < 4; b++) {
      h ^= (v >>> (b * 8)) & 0xff;
      h = Math.imul(h, 0x01000193);
    }
  };
  for (let i = 0; i < grid.size; i++) {
    mix(grid.owner[i]);
    mix(grid.amount[i]);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Parse and sanity-check a saved replay. Throws with a readable message if it is not one. */
export function parseReplay(text: string): Replay {
  const data = JSON.parse(text) as Partial<Replay>;
  if (data.version !== 1 || !data.params || !Array.isArray(data.events)) {
    throw new Error('Not a FlavorFight replay file');
  }
  const p = data.params;
  // Replays saved before team count was configurable are two-team battles.
  p.teams ??= 2;
  for (const key of ['cols', 'rows', 'seed', 'teams', 'cap', 'flowRate', 'neighbors', 'leadToWin'] as const) {
    if (typeof p[key] !== 'number' || !Number.isFinite(p[key])) throw new Error(`Replay is missing "${key}"`);
  }
  if (p.cols < 1 || p.rows < 1 || p.cols > 500 || p.rows > 500) throw new Error('Replay board size is out of range');
  return data as Replay;
}
