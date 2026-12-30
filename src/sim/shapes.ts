export type ShapeName = 'heart' | 'bolt' | 'star' | 'blob';
export const SHAPE_NAMES: readonly ShapeName[] = ['heart', 'bolt', 'star', 'blob'];

/**
 * A custom shape stored as an n × n bitmap ('1' = inside), e.g. the outline
 * of an emoji. Stored as data rather than re-drawn so it looks the same on
 * every machine and travels inside replay files.
 */
export interface MaskShape {
  /** What the mask was made from, for display. */
  label: string;
  n: number;
  rows: string[];
}

export type Shape = ShapeName | MaskShape;

export const MASK_MIN = 4;
export const MASK_MAX = 96;

/** Is this value a well-formed shape? Used when reading saved data. */
export function isShape(value: unknown): value is Shape {
  if (typeof value === 'string') return (SHAPE_NAMES as readonly string[]).includes(value);
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Partial<MaskShape>;
  return (
    typeof m.label === 'string' &&
    typeof m.n === 'number' &&
    Number.isInteger(m.n) &&
    m.n >= MASK_MIN &&
    m.n <= MASK_MAX &&
    Array.isArray(m.rows) &&
    m.rows.length === m.n &&
    m.rows.every((row) => typeof row === 'string' && row.length === m.n && /^[01]+$/.test(row)) &&
    m.rows.some((row) => row.includes('1'))
  );
}

/** Is the point (u, v) inside the shape? Both run 0..1 across the bounding box, v pointing down. */
type Inside = (u: number, v: number) => boolean;

const heart: Inside = (u, v) => {
  const x = (u - 0.5) * 2.3;
  const y = 1.24 - v * 2.26;
  const a = x * x + y * y - 1;
  return a * a * a - x * x * y * y * y <= 0;
};

const BOLT: ReadonlyArray<readonly [number, number]> = [
  [0.62, 0.0],
  [0.08, 0.56],
  [0.42, 0.56],
  [0.24, 1.0],
  [0.92, 0.4],
  [0.58, 0.4],
  [0.86, 0.0],
];

const bolt: Inside = (u, v) => {
  let inside = false;
  for (let i = 0, j = BOLT.length - 1; i < BOLT.length; j = i++) {
    const [xi, yi] = BOLT[i];
    const [xj, yj] = BOLT[j];
    if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

function polygon(points: ReadonlyArray<readonly [number, number]>): Inside {
  return (u, v) => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
}

/** Five-pointed star, point up. */
const star = polygon(
  Array.from({ length: 10 }, (_, n) => {
    const r = n % 2 === 0 ? 0.52 : 0.23;
    const a = (Math.PI * n) / 5 - Math.PI / 2;
    return [0.5 + r * Math.cos(a), 0.54 + r * Math.sin(a)] as const;
  }),
);

/** A plain round drop. */
const blob: Inside = (u, v) => (u - 0.5) ** 2 + (v - 0.5) ** 2 <= 0.25;

const SHAPES: Record<ShapeName, Inside> = { heart, bolt, star, blob };

/** A rasterized shape: which cells of a size × size box it covers. */
export interface Stamp {
  size: number;
  /** Offsets (dx, dy) of covered cells from the box's top-left corner. */
  cells: Array<readonly [number, number]>;
}

const SAMPLES = 4;

/** Rasterize a shape into a size × size box; a cell is covered when at least half of it is inside. */
function insideOf(shape: Shape): Inside {
  if (typeof shape === 'string') return SHAPES[shape];
  const { n, rows } = shape;
  return (u, v) => rows[Math.min(n - 1, Math.floor(v * n))][Math.min(n - 1, Math.floor(u * n))] === '1';
}

const shapeKey = (shape: Shape): string => (typeof shape === 'string' ? shape : `mask:${shape.n}:${shape.rows.join('')}`);

export function rasterize(shape: Shape, size: number): Stamp {
  const inside = insideOf(shape);
  const cells: Array<readonly [number, number]> = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hits = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          if (inside((x + (sx + 0.5) / SAMPLES) / size, (y + (sy + 0.5) / SAMPLES) / size)) hits++;
        }
      }
      if (hits * 2 >= SAMPLES * SAMPLES) cells.push([x, y]);
    }
  }
  return { size, cells };
}

const areaCache = new Map<string, Stamp>();

/**
 * Rasterize a shape at whichever box size covers closest to `targetCells`
 * cells. Shapes fill their boxes very differently (a heart is chunky, a bolt
 * is thin), so sizing by area keeps every team's stamp at the same density.
 */
export function stampForArea(shape: Shape, targetCells: number, maxSize: number): Stamp {
  const key = `${shapeKey(shape)}:${targetCells}:${maxSize}`;
  let best = areaCache.get(key);
  if (best) return best;
  for (let size = 1; size <= Math.max(1, maxSize); size++) {
    const candidate = rasterize(shape, size);
    if (candidate.cells.length === 0) continue;
    if (!best || Math.abs(candidate.cells.length - targetCells) < Math.abs(best.cells.length - targetCells)) {
      best = candidate;
    }
  }
  // A shape too thin to cover any cell at any size falls back to a solid block.
  best ??= { size: 3, cells: [0, 1, 2].flatMap((y) => [0, 1, 2].map((x) => [x, y] as const)) };
  areaCache.set(key, best);
  return best;
}
