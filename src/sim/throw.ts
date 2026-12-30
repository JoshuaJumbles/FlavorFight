/** What a projectile looks like: the team's own stamp, or a round blob. */
export type Body = 'stamp' | 'blob';

/** What a splash droplet does at the edge of the board. */
export type Wall = 'splat' | 'bounce';

/**
 * How a team delivers a round's flavor. The total is always the same; a style
 * only changes how it is divided up and where the pieces land.
 */
export interface ThrowStyle {
  /** Main projectiles per round. 1 is a single big hit; more is a burst. */
  shots: number;
  shotBody: Body;
  /** How far burst shots scatter around the aim point, in cells. */
  spread: number;
  /** Delay between burst shots, as a fraction of the fly-in time. */
  stagger: number;
  /** Fraction of the flavor (0..0.8) that splashes off on impact instead of landing with the shot. */
  splashShare: number;
  /** Splash droplets per shot. */
  splashCount: number;
  splashBody: Body;
  /** How far droplets travel, in cells. */
  splashReach: number;
  /** Width of the splash fan in degrees: narrow follows the shot's direction, 360 goes all around. */
  splashCone: number;
  wall: Wall;
}

export const THROW_PRESETS: Record<string, ThrowStyle> = {
  'Classic stamp': {
    shots: 1,
    shotBody: 'stamp',
    spread: 0,
    stagger: 0,
    splashShare: 0,
    splashCount: 0,
    splashBody: 'blob',
    splashReach: 12,
    splashCone: 120,
    wall: 'splat',
  },
  'Splashy stamp': {
    shots: 1,
    shotBody: 'stamp',
    spread: 0,
    stagger: 0,
    splashShare: 0.3,
    splashCount: 8,
    splashBody: 'blob',
    splashReach: 16,
    splashCone: 100,
    wall: 'splat',
  },
  Burst: {
    shots: 4,
    shotBody: 'stamp',
    spread: 9,
    stagger: 0.18,
    splashShare: 0.15,
    splashCount: 3,
    splashBody: 'blob',
    splashReach: 8,
    splashCone: 120,
    wall: 'bounce',
  },
  'Big blob': {
    shots: 1,
    shotBody: 'blob',
    spread: 0,
    stagger: 0,
    splashShare: 0.4,
    splashCount: 12,
    splashBody: 'blob',
    splashReach: 16,
    splashCone: 360,
    wall: 'splat',
  },
  Spray: {
    shots: 14,
    shotBody: 'blob',
    spread: 12,
    stagger: 0.06,
    splashShare: 0,
    splashCount: 0,
    splashBody: 'blob',
    splashReach: 8,
    splashCone: 120,
    wall: 'splat',
  },
  'Mini stamps': {
    shots: 1,
    shotBody: 'stamp',
    spread: 0,
    stagger: 0,
    splashShare: 0.45,
    splashCount: 4,
    splashBody: 'stamp',
    splashReach: 14,
    splashCone: 140,
    wall: 'bounce',
  },
};

export const STYLE_LIMITS = {
  shots: [1, 24],
  spread: [0, 30],
  stagger: [0, 0.5],
  splashShare: [0, 0.8],
  splashCount: [0, 24],
  splashReach: [1, 40],
  splashCone: [10, 360],
} as const;

const cloneStyle = (style: ThrowStyle): ThrowStyle => ({ ...style });

export const presetStyle = (name: string): ThrowStyle => cloneStyle(THROW_PRESETS[name] ?? THROW_PRESETS['Classic stamp']);

/** The preset a style exactly matches, if any. */
export function presetNameOf(style: ThrowStyle): string | undefined {
  return Object.keys(THROW_PRESETS).find((name) => {
    const preset = THROW_PRESETS[name];
    return (Object.keys(preset) as Array<keyof ThrowStyle>).every((k) => preset[k] === style[k]);
  });
}

/** Read a style from saved data, falling back field by field. */
export function sanitizeStyle(saved: unknown, fallback: ThrowStyle): ThrowStyle {
  const s = (typeof saved === 'object' && saved !== null ? saved : {}) as Partial<Record<keyof ThrowStyle, unknown>>;
  const num = (key: keyof typeof STYLE_LIMITS, whole: boolean): number => {
    const v = s[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) return fallback[key];
    const [lo, hi] = STYLE_LIMITS[key];
    const clamped = Math.max(lo, Math.min(hi, v));
    return whole ? Math.round(clamped) : clamped;
  };
  const body = (v: unknown, d: Body): Body => (v === 'stamp' || v === 'blob' ? v : d);
  return {
    shots: num('shots', true),
    shotBody: body(s.shotBody, fallback.shotBody),
    spread: num('spread', false),
    stagger: num('stagger', false),
    splashShare: num('splashShare', false),
    splashCount: num('splashCount', true),
    splashBody: body(s.splashBody, fallback.splashBody),
    splashReach: num('splashReach', false),
    splashCone: num('splashCone', false),
    wall: s.wall === 'bounce' || s.wall === 'splat' ? s.wall : fallback.wall,
  };
}
