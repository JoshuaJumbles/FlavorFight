import type { ShapeName } from './shapes';

export type Rgb = readonly [number, number, number];

export interface Team {
  name: string;
  /** Shape this team's flavor arrives in. */
  shape: ShapeName;
  /** Colour of a cell sitting exactly at the saturation cap. */
  rich: Rgb;
  /** Colour an oversaturated cell tends toward. */
  bright: Rgb;
}

/**
 * Every team that can take part. Teams are identified by index into this list. Cells store `index + 1` as
 * their owner so 0 can mean "neutral" — this keeps the door open for more
 * than two teams later.
 */
export const TEAMS: readonly Team[] = [
  { name: 'Jelly', shape: 'heart', rich: [132, 44, 232], bright: [240, 224, 255] },
  { name: 'Marmalade', shape: 'bolt', rich: [255, 132, 20], bright: [255, 240, 214] },
  { name: 'Jam', shape: 'star', rich: [204, 22, 88], bright: [255, 222, 232] },
];

/** A battle uses the first N of these. */
export const MIN_TEAMS = 2;
export const MAX_TEAMS = TEAMS.length;
