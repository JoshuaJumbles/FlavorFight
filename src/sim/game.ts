import { Grid } from './grid';
import { Rng } from './rng';
import { stampForArea, type Stamp } from './shapes';
import { MAX_TEAMS, MIN_TEAMS, TEAMS } from './teams';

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

  /** How many teams (the first N of TEAMS) take part in rounds. */
  readonly teamCount: number;

  constructor(cols: number, rows: number, seed: number, teamCount = 2) {
    this.teamCount = Math.max(MIN_TEAMS, Math.min(MAX_TEAMS, teamCount));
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

  /** Pick the next round's winner at random: a coin flip for two teams, an even draw for more. */
  flipTeam(): number {
    return this.rng.int(this.teamCount);
  }

  /**
   * Which team is ahead on rounds, and by how many over the runner-up.
   * Team is -1 when the top spot is tied.
   */
  lead(): { team: number; rounds: number } {
    let best = 0;
    let second = -1;
    for (let t = 1; t < this.teamCount; t++) {
      if (this.wins[t] > this.wins[best]) {
        second = best;
        best = t;
      } else if (second < 0 || this.wins[t] > this.wins[second]) {
        second = t;
      }
    }
    const rounds = this.wins[best] - this.wins[second];
    return { team: rounds === 0 ? -1 : best, rounds };
  }

  /**
   * Conservation check. Flavor is only ever removed by cancelling against
   * another flavor, never created. With two flavors on the board that means
   * the difference between them must equal the difference in what was
   * delivered. With three or more, cancellation is no longer one-for-one in a
   * three-way clash, so the check is only that no team holds more than it was given.
   */
  conserved(): boolean {
    const t = this.grid.totals(TEAMS.length);
    const used = TEAMS.map((_, i) => i).filter((i) => this.delivered[i] > 0);
    if (used.length > 2) return t.every((total, i) => total <= this.delivered[i]);
    const a = used[0] ?? 0;
    const b = used[1] ?? (a === 0 ? 1 : 0);
    return t.every((total, i) => i === a || i === b || total === 0) && t[a] - t[b] === this.delivered[a] - this.delivered[b];
  }
}
