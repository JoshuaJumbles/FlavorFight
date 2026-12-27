/** Internal integer sub-units per displayed flavor unit. Integers keep conservation exact. */
export const SUB = 100;

export const NEUTRAL = 0;

/**
 * The board. Each cell holds one flavor at a time: an owner (0 = neutral,
 * otherwise team index + 1) and a non-negative amount in sub-units.
 */
export class Grid {
  readonly cols: number;
  readonly rows: number;
  readonly owner: Uint8Array;
  readonly amount: Int32Array;

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.owner = new Uint8Array(cols * rows);
    this.amount = new Int32Array(cols * rows);
  }

  get size(): number {
    return this.cols * this.rows;
  }

  index(x: number, y: number): number {
    return y * this.cols + x;
  }

  clear(): void {
    this.owner.fill(NEUTRAL);
    this.amount.fill(0);
  }

  /**
   * Add `amt` sub-units of a team's flavor to a cell. Matching or neutral
   * cells gain it directly; a different flavor is cancelled one-for-one, and
   * any remainder flips the cell to the incoming team.
   */
  add(i: number, team: number, amt: number): void {
    if (amt <= 0) return;
    const incoming = team + 1;
    const current = this.owner[i];
    if (current === NEUTRAL || current === incoming) {
      this.owner[i] = incoming;
      this.amount[i] += amt;
      return;
    }
    const left = this.amount[i] - amt;
    if (left > 0) {
      this.amount[i] = left;
    } else if (left === 0) {
      this.amount[i] = 0;
      this.owner[i] = NEUTRAL;
    } else {
      this.amount[i] = -left;
      this.owner[i] = incoming;
    }
  }

  /** Total sub-units held by each team. */
  totals(teamCount: number): number[] {
    const out = new Array<number>(teamCount).fill(0);
    for (let i = 0; i < this.size; i++) {
      const o = this.owner[i];
      if (o !== NEUTRAL) out[o - 1] += this.amount[i];
    }
    return out;
  }
}
