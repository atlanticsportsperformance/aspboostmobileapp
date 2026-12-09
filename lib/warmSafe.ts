/**
 * Faint orange / amber / red over the app's near-black background reads as brown.
 * Warm colours are only ever drawn solid: their soft fills fall back to a neutral
 * tint, and their soft strokes become the solid colour. Cool colours are untouched.
 */

function rgb(color: unknown): [number, number, number] | null {
  if (typeof color !== 'string') return null; // e.g. a missing map entry: leave it as before
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Red through yellow (hue 0–62° or ≥330°) with real saturation. */
export function isWarm(color: string | undefined | null): boolean {
  const c = rgb(color);
  if (!c) return false;
  const [r, g, b] = c.map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return false;
  const l = (max + min) / 2;
  const s = d / (1 - Math.abs(2 * l - 1));
  if (s < 0.3) return false;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return h <= 62 || h >= 330;
}

/** `color` at a 2-digit hex alpha as a fill; warm colours get a neutral tint instead. */
export function softFill(color: string | undefined | null, alphaHex: string): string {
  if (!isWarm(color)) return `${color}${alphaHex}`;
  const a = parseInt(alphaHex, 16) / 255;
  return `rgba(255,255,255,${Math.min(0.06, a / 2).toFixed(3)})`;
}

/** `color` at a 2-digit hex alpha as a border/line/text; warm colours stay solid. */
export function softStroke(color: string | undefined | null, alphaHex: string): string {
  return isWarm(color) ? (color as string) : `${color}${alphaHex}`;
}

/** SVG soft paint (area fill, glow, gradient stop): warm colours become faint white. */
export function glowColor<T extends string | undefined | null>(color: T): T | string {
  return isWarm(color) ? '#ffffff' : color;
}

/** Opacity to pair with glowColor(): capped low for warm colours. */
export function glowOpacity(color: string | undefined | null, opacity: number): number {
  return isWarm(color) ? Math.min(0.06, opacity / 2) : opacity;
}

/** Coloured glow (shadowColor / textShadowColor): warm colours get no glow at all. */
export function glowShadow(color: string | undefined | null): string {
  return isWarm(color) ? 'transparent' : (color as string);
}
