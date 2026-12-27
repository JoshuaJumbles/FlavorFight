import { Grid } from './grid';
import { Rng } from './rng';
import { stampForArea, type Stamp } from './shapes';
import { TEAMS } from './teams';

/** A round that has been decided but not yet stamped onto the board. */
export interface RoundPlan {
  team: number;
  stamp: Stamp;
  left: number;
  top: number;
}

/** One battle: the board plus the bookkeeping for rounds and conservation. */
export class Game {
  readonly grid: Grid;
  readonly rng: Rng;
  /** Rounds won by each team. */
  readonly wins: number[] = TEAMS.map(() => 0);
  /** Sub-units each team has ever put on the board (rounds and debug brush). */
  readonly delivered: number[] = TEAMS.map(() => 0);
  round = 0;
  /** Winner of the most recent round, or -1 before the first. */
  lastWinner = -1;

  constructor(cols: number, rows: number, seed: number) {
    this.grid = new Grid(cols, rows);
    this.rng = new Rng(seed);
  }

  /** Add flavor to a single cell, keeping the conservation ledger in step. */
  add(i: number, team: number, amt: number): void {
    if (amt <= 0) return;
    this.grid.add(i, team, amt);
    this.delivered[team] += amt;
  }

  /**
   * Stamp a shape with its top-left corner at (left, top), spreading exactly
   * `total` sub-units evenly over the covered cells. The position is clamped
   * so the whole shape stays on the board and nothing is lost.
   */
  stamp(team: number, left: number, top: number, stamp: Stamp, total: number): void {
    const { grid } = this;
    const { cells, size } = stamp;
    if (cells.length === 0) return;
    const x0 = Math.max(0, Math.min(grid.cols - size, left));
    const y0 = Math.max(0, Math.min(grid.rows - size, top));
    const base = Math.floor(total / cells.length);
    const extra = total - base * cells.length;
    cells.forEach(([dx, dy], n) => {
      this.add(grid.index(x0 + dx, y0 + dy), team, base + (n < extra ? 1 : 0));
    });
  }

  /** The team's shape, sized to cover about `targetCells` cells and to fit the board. */
  stampFor(team: number, targetCells: number): Stamp {
    return stampForArea(TEAMS[team].shape, targetCells, Math.min(this.grid.cols, this.grid.rows));
  }

  /** Decide where a round winner's shape will land (seeded random), without stamping yet. */
  planRound(team: number, targetCells: number): RoundPlan {
    const stamp = this.stampFor(team, targetCells);
    const left = this.rng.int(this.grid.cols - stamp.size + 1);
    const top = this.rng.int(this.grid.rows - stamp.size + 1);
    return { team, stamp, left, top };
  }

  /** Land a planned round: stamp the flavor and record the win. */
  commitRound(plan: RoundPlan, total: number): void {
    this.stamp(plan.team, plan.left, plan.top, plan.stamp, total);
    this.wins[plan.team]++;
    this.round++;
    this.lastWinner = plan.team;
  }

  /** 50/50 coin flip for the next round's winner. */
  flipTeam(): number {
    return this.rng.int(TEAMS.length);
  }

  /** Which team is ahead on rounds and by how many (team is -1 when level). Two-team for now. */
  lead(): { team: number; rounds: number } {
    const diff = this.wins[0] - this.wins[1];
    return { team: diff === 0 ? -1 : diff > 0 ? 0 : 1, rounds: Math.abs(diff) };
  }

  /**
   * Two-team conservation check: flavor is only ever removed by cancelling
   * against the other team, so the difference in what is on the board must
   * equal the difference in what was delivered.
   */
  conserved(): boolean {
    const t = this.grid.totals(TEAMS.length);
    return t[0] - t[1] === this.delivered[0] - this.delivered[1];
  }
}
