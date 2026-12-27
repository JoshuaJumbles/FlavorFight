import { Grid, NEUTRAL } from './grid';
import { Rng } from './rng';

export type Neighbors = 4 | 8;

export interface FlowOptions {
  /** Saturation cap in sub-units. Only flavor above this moves. */
  capSub: number;
  /** 0..1 — fraction of the fastest stable flow speed. */
  rate: number;
  neighbors: Neighbors;
}

interface Stencil {
  n: number;
  dx: Int8Array;
  dy: Int8Array;
  /** Diagonals carry half weight so spread stays roundish. */
  w: Float64Array;
  weightSum: number;
}

function stencil(dx: number[], dy: number[], w: number[]): Stencil {
  return {
    n: dx.length,
    dx: Int8Array.from(dx),
    dy: Int8Array.from(dy),
    w: Float64Array.from(w),
    weightSum: w.reduce((a, b) => a + b, 0),
  };
}

const N4 = stencil([1, -1, 0, 0], [0, 0, 1, -1], [1, 1, 1, 1]);
const N8 = stencil([1, -1, 0, 0, 1, -1, 1, -1], [0, 0, 1, -1, 1, 1, -1, -1], [1, 1, 1, 1, 0.5, 0.5, 0.5, 0.5]);

/**
 * Overflow solver. Every cell above the cap pushes its excess toward lower
 * neighbours, in proportion to how much lower they are. "Lower" is judged
 * from the pushing flavor's point of view: a neutral cell counts as 0 and a
 * cell holding a different flavor counts as negative, so overflow presses
 * hardest against enemy territory.
 *
 * Leftovers too small to split by gradient are routed along the shortest path
 * to a cell with room, which keeps the tail of a settle short.
 *
 * All cells are read from the state at the start of the step and applied
 * together, so the result has no scan-order bias. Flavor only ever moves or
 * cancels against another flavor — nothing is created or lost.
 */
export class Flow {
  private readonly grid: Grid;
  private readonly rng: Rng;
  private readonly out: Int32Array;
  /** Incoming sub-units per team for the step being built. */
  private readonly inflow: Int32Array[];
  // Scratch space for one cell's neighbours.
  private readonly nIdx = new Int32Array(8);
  private readonly nDiff = new Float64Array(8);
  private readonly nGive = new Int32Array(8);
  private readonly nRaw = new Int32Array(8);
  /** Per team: steps from each cell to the nearest cell that can still absorb that team's flavor. */
  private readonly dist: Int32Array[];
  private readonly distReady: boolean[];
  private readonly queue: Int32Array;

  constructor(grid: Grid, teamCount: number, seed: number) {
    this.grid = grid;
    this.rng = new Rng(seed);
    this.out = new Int32Array(grid.size);
    this.inflow = Array.from({ length: teamCount }, () => new Int32Array(grid.size));
    this.dist = Array.from({ length: teamCount }, () => new Int32Array(grid.size));
    this.distReady = new Array<boolean>(teamCount).fill(false);
    this.queue = new Int32Array(grid.size);
  }

  /**
   * Breadth-first distance from every cell to the nearest "hole" for a team:
   * a cell that is neutral, enemy-held, or below the cap. Lets small leftovers
   * head straight for room instead of wandering through saturated territory.
   */
  private distanceToRoom(team: number, capSub: number, st: Stencil): Int32Array {
    const dist = this.dist[team];
    if (this.distReady[team]) return dist;
    this.distReady[team] = true;
    const { cols, rows, owner, amount, size } = this.grid;
    const queue = this.queue;
    const code = team + 1;
    let tail = 0;
    for (let i = 0; i < size; i++) {
      if (owner[i] !== code || amount[i] < capSub) {
        dist[i] = 0;
        queue[tail++] = i;
      } else {
        dist[i] = -1;
      }
    }
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      const x = i % cols;
      const y = (i - x) / cols;
      for (let s = 0; s < st.n; s++) {
        const nx = x + st.dx[s];
        const ny = y + st.dy[s];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const j = ny * cols + nx;
        if (dist[j] === -1) {
          dist[j] = dist[i] + 1;
          queue[tail++] = j;
        }
      }
    }
    return dist;
  }

  /** Number of cells currently above the cap. */
  overCap(capSub: number): number {
    let n = 0;
    const { amount, size } = this.grid;
    for (let i = 0; i < size; i++) if (amount[i] > capSub) n++;
    return n;
  }

  /** The team that has filled every cell to the cap, or -1. A saturated board has nowhere left to flow. */
  saturatedBy(capSub: number): number {
    const { owner, amount, size } = this.grid;
    const first = owner[0];
    if (first === NEUTRAL) return -1;
    for (let i = 0; i < size; i++) {
      if (owner[i] !== first || amount[i] < capSub) return -1;
    }
    return first - 1;
  }

  /** Advance one step. Returns the sub-units moved; 0 means the board is at rest. */
  step(opts: FlowOptions): number {
    const { grid, out, inflow, nIdx, nDiff, nGive, nRaw } = this;
    this.distReady.fill(false);
    const { cols, rows, owner, amount } = grid;
    const { capSub } = opts;
    if (this.saturatedBy(capSub) >= 0) return 0;

    const st = opts.neighbors === 8 ? N8 : N4;
    // Giving each neighbour at most diff / (weightSum + 1) keeps the step from overshooting.
    const k = Math.max(0, Math.min(1, opts.rate)) / (st.weightSum + 1);

    let moved = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const level = amount[i];
        if (level <= capSub) continue;
        const me = owner[i];
        const excess = level - capSub;

        let count = 0;
        let want = 0;
        for (let s = 0; s < st.n; s++) {
          const nx = x + st.dx[s];
          const ny = y + st.dy[s];
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const j = ny * cols + nx;
          const other = owner[j] === me ? amount[j] : -amount[j];
          const diff = (level - other) * st.w[s];
          if (diff <= 0) continue;
          nRaw[count] = level - other;
          nIdx[count] = j;
          nDiff[count] = diff;
          nGive[count] = Math.floor(diff * k);
          want += nGive[count];
          count++;
        }
        if (count === 0) continue;

        let given = 0;
        if (want > excess) {
          for (let n = 0; n < count; n++) {
            nGive[n] = Math.floor((nGive[n] * excess) / want);
            given += nGive[n];
          }
        } else {
          given = want;
        }

        if (given === 0) {
          // Too little to split by gradient: send it one cell along the
          // shortest route to room. If that neighbour is not lower yet (it is
          // carrying its own leftover), wait — it drains first.
          const dist = this.distanceToRoom(me - 1, capSub, st);
          let bestDist = dist[i];
          let bestDiff = 0;
          let ties = 0;
          for (let n = 0; n < count; n++) {
            const d = dist[nIdx[n]];
            if (d < bestDist || (d === bestDist && ties > 0 && nDiff[n] > bestDiff)) {
              bestDist = d;
              bestDiff = nDiff[n];
              ties = 1;
            } else if (d === bestDist && ties > 0 && nDiff[n] === bestDiff) {
              ties++;
            }
          }
          if (ties > 0) {
            let pick = ties > 1 ? this.rng.int(ties) : 0;
            for (let n = 0; n < count; n++) {
              nGive[n] = 0;
              if (given === 0 && dist[nIdx[n]] === bestDist && nDiff[n] === bestDiff && pick-- === 0) {
                given = Math.max(1, Math.min(excess, nRaw[n] >> 1));
                nGive[n] = given;
              }
            }
          }
        }
        if (given === 0) continue;

        const into = inflow[me - 1];
        for (let n = 0; n < count; n++) {
          if (nGive[n] > 0) into[nIdx[n]] += nGive[n];
        }
        out[i] = given;
        moved += given;
      }
    }

    if (moved === 0) return 0;

    for (let i = 0; i < grid.size; i++) {
      if (out[i] > 0) {
        amount[i] -= out[i];
        out[i] = 0;
      }
    }
    const teams = inflow.length;
    for (let i = 0; i < grid.size; i++) {
      let arriving = 0;
      let only = -1;
      for (let t = 0; t < teams; t++) {
        if (inflow[t][i] > 0) {
          arriving++;
          only = t;
        }
      }
      if (arriving === 0) continue;
      if (arriving === 1) {
        grid.add(i, only, inflow[only][i]);
        inflow[only][i] = 0;
        continue;
      }
      // Several flavors arrive at once. Resolve them together so the result
      // does not depend on team order: every flavor in the cell loses equally
      // until one is left, i.e. the largest survives with its margin over the
      // runner-up. For two flavors this is plain one-for-one cancellation.
      let best = -1;
      let bestAmt = 0;
      let secondAmt = 0;
      for (let t = 0; t < teams; t++) {
        const amt = inflow[t][i] + (owner[i] === t + 1 ? amount[i] : 0);
        inflow[t][i] = 0;
        if (amt > bestAmt) {
          secondAmt = bestAmt;
          bestAmt = amt;
          best = t;
        } else if (amt > secondAmt) {
          secondAmt = amt;
        }
      }
      amount[i] = bestAmt - secondAmt;
      owner[i] = amount[i] > 0 ? best + 1 : NEUTRAL;
    }
    return moved;
  }
}
