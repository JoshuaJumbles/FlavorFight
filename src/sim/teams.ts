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
 * Teams are identified by index into this list. Cells store `index + 1` as
 * their owner so 0 can mean "neutral" — this keeps the door open for more
 * than two teams later.
 */
export const TEAMS: readonly Team[] = [
  { name: 'Jelly', shape: 'heart', rich: [132, 44, 232], bright: [240, 224, 255] },
  { name: 'Marmalade', shape: 'bolt', rich: [255, 132, 20], bright: [255, 240, 214] },
];
