import { isShape, type Shape } from './shapes';
import { presetStyle, sanitizeStyle, type ThrowStyle } from './throw';

export type Rgb = readonly [number, number, number];

export interface Team {
  name: string;
  /** Shape this team's flavor arrives in. */
  shape: Shape;
  /** Colour of a cell sitting exactly at the saturation cap. */
  rich: Rgb;
  /** Colour an oversaturated cell tends toward. */
  bright: Rgb;
  /** How this team throws its flavor onto the board. */
  style: ThrowStyle;
}

export const NAME_MAX = 16;

const DEFAULTS: readonly Team[] = [
  { name: 'Jelly', shape: 'heart', rich: [132, 44, 232], bright: [240, 224, 255], style: presetStyle('Splashy stamp') },
  { name: 'Marmalade', shape: 'bolt', rich: [255, 132, 20], bright: [255, 240, 214], style: presetStyle('Burst') },
  { name: 'Jam', shape: 'star', rich: [204, 22, 88], bright: [255, 222, 232], style: presetStyle('Big blob') },
];

const clone = (team: Team): Team => JSON.parse(JSON.stringify(team)) as Team;

export const defaultTeams = (): Team[] => DEFAULTS.map(clone);

/**
 * Every team that can take part. Teams are identified by index into this
 * list, and cells store `index + 1` as their owner so 0 can mean "neutral".
 * The entries can be edited (name, colour, shape, throw style); the list length is fixed.
 */
export const TEAMS: Team[] = defaultTeams();

/** A battle uses the first N of these. */
export const MIN_TEAMS = 2;
export const MAX_TEAMS = TEAMS.length;

/** The whitish colour an oversaturated cell tends toward, derived from a team's main colour. */
export function brightFrom(rich: Rgb): Rgb {
  const lift = (c: number): number => Math.round(c + (255 - c) * 0.84);
  return [lift(rich[0]), lift(rich[1]), lift(rich[2])];
}

const isRgb = (v: unknown): v is Rgb =>
  Array.isArray(v) && v.length === 3 && v.every((c) => typeof c === 'number' && c >= 0 && c <= 255);

/** Replace the team list from saved data, keeping the default for anything malformed. */
export function setTeams(saved: unknown): void {
  const list = Array.isArray(saved) ? saved : [];
  DEFAULTS.forEach((fallback, i) => {
    const t = (list[i] ?? {}) as Partial<Team>;
    const name = typeof t.name === 'string' ? t.name.trim().slice(0, NAME_MAX) : '';
    const rich = isRgb(t.rich) ? ([...t.rich].map(Math.round) as unknown as Rgb) : fallback.rich;
    TEAMS[i] = {
      name: name || fallback.name,
      shape: isShape(t.shape) ? clone({ ...fallback, shape: t.shape }).shape : fallback.shape,
      rich,
      bright: isRgb(t.bright) ? ([...t.bright].map(Math.round) as unknown as Rgb) : brightFrom(rich),
      style: sanitizeStyle(t.style, fallback.style),
    };
  });
}

/** A copy of the current team list, safe to store. */
export const snapshotTeams = (): Team[] => TEAMS.map(clone);
