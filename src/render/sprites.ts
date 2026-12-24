/**
 * Every creature's picture, baked once into a swimming cycle. Species come from the generated sheets
 * (tools/art/cut.py); the player's own fish is coloured from a plain body of the shape they chose.
 */
import { CREATURES, MOLDS } from '../assets/atlas';
import { hexToRgb, PALETTE } from '../data/palette';
import type { FishLook, SpeciesDef } from '../data/schema';
import { clamp } from '../engine/math';
import { image, mirror, sheet } from './images';
import { ART_SCALE as K, snap } from './screen';

export const SWIM_FRAMES = 12;

export interface Sprite {
  /** Size in canvas pixels, ART_SCALE to a world unit. */
  w: number;
  h: number;
  /** One tail beat, facing right; a single frame for things that don't swim. */
  right: readonly HTMLCanvasElement[];
  left: readonly HTMLCanvasElement[];
  /** Only the parts that shine in the dark, for creatures that have them. */
  lights: { right: readonly HTMLCanvasElement[]; left: readonly HTMLCanvasElement[] } | null;
}

const cache = new Map<string, Sprite>();

/**
 * A fish bends sideways, toward and away from the viewer, so from the side its back half is seen shortening and
 * lengthening: more toward the tail, nothing at the head.
 */
function swim(src: HTMLCanvasElement, bend: number): HTMLCanvasElement[] {
  const { width: w, height: h } = src;
  const reach = w * 0.55;
  return Array.from({ length: SWIM_FRAMES }, (_, f) => {
    const [c, g] = sheet(w, h);
    const phase = (f / SWIM_FRAMES) * Math.PI * 2;
    let x = w;
    let prev = w;
    for (let sx = w - 1; sx >= 0; sx--) {
      const k = clamp((reach - sx) / reach, 0, 1);
      const slope = Math.sin(phase + k * 2.4) * bend * k;
      x -= Math.sqrt(1 - slope * slope);
      const dx = Math.round(x);
      if (dx >= prev) continue;
      g.drawImage(src, sx, 0, 1, h, dx, 0, prev - dx, h);
      // The side turned away from the light goes a little darker.
      if (slope < -0.1) {
        g.globalCompositeOperation = 'source-atop';
        g.fillStyle = `rgba(8,24,56,${(-slope * 0.3).toFixed(2)})`;
        g.fillRect(dx, 0, prev - dx, h);
        g.globalCompositeOperation = 'source-over';
      }
      prev = dx;
    }
    return c;
  });
}

function piece(name: 'creatures' | 'molds', at: readonly [number, number, number, number]): HTMLCanvasElement {
  const [c, g] = sheet(at[2], at[3]);
  g.drawImage(image(name), at[0], at[1], at[2], at[3], 0, 0, at[2], at[3]);
  return c;
}

/** Keep only the pale blue light organs. */
function lightsOf(c: HTMLCanvasElement): HTMLCanvasElement {
  const [o, g] = sheet(c.width, c.height);
  g.drawImage(c, 0, 0);
  const img = g.getImageData(0, 0, o.width, o.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const [r = 0, gr = 0, b = 0] = [d[i], d[i + 1], d[i + 2]];
    if (!(b > 110 && gr > 85 && b - r > 35)) d[i + 3] = 0;
    else {
      d[i] = Math.min(255, r + 90);
      d[i + 1] = Math.min(255, gr + 110);
      d[i + 2] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return o;
}

/** Is this spot of a body (u from tail to snout, v from back to belly) covered by the pattern? */
function patterned(pattern: FishLook['pattern'], u: number, v: number, x: number, y: number): boolean {
  switch (pattern) {
    case 'bars':
      return u > 0.12 && u < 0.86 && (u * 6.5) % 1 < 0.42;
    case 'stripe':
      return Math.abs(v - 0.46) < 0.085;
    case 'stripes-thin':
      return v > 0.2 && v < 0.8 && (v * 7) % 1 < 0.34;
    case 'spots': {
      const cx = (x + (Math.floor(y / 9) % 2) * 5) % 10;
      return Math.hypot(cx - 5, (y % 9) - 4.5) < 2.6;
    }
    case 'mottled':
      return Math.sin(x * 0.31 + Math.sin(y * 0.4) * 2) + Math.sin(y * 0.47 + x * 0.13) > 0.75;
    case 'eyespot':
      return Math.hypot((u - 0.2) * 2.6, v - 0.42) < 0.13;
    case 'saddle':
      return v < 0.36 && (u * 3.6) % 1 < 0.5;
    default:
      return false;
  }
}

function custom(look: FishLook, length: number): HTMLCanvasElement {
  const at = MOLDS[look.shape] ?? MOLDS['fusiform'];
  if (!at) throw new Error('No body to colour');
  const mold = piece('molds', at);
  const w = Math.round(length * K);
  const [c, g] = sheet(w, (mold.height * w) / mold.width);
  g.imageSmoothingEnabled = w < mold.width;
  g.imageSmoothingQuality = 'high';
  g.drawImage(mold, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const [body, belly, fin, accent] = (['body', 'belly', 'fin', 'accent'] as const).map((k) => hexToRgb(PALETTE[look.colors[k]])) as [Rgb, Rgb, Rgb, Rgb];
  for (let x = 0; x < c.width; x++) {
    // The body's own top and bottom in this column, so belly and pattern follow its outline.
    let top = -1;
    let bottom = 0;
    for (let y = 0; y < c.height; y++) {
      const i = (y * c.width + x) * 4;
      if ((d[i + 3] ?? 0) > 100 && (d[i + 1] ?? 0) > 110) {
        if (top < 0) top = y;
        bottom = y;
      }
    }
    for (let y = 0; y < c.height; y++) {
      const i = (y * c.width + x) * 4;
      if ((d[i + 3] ?? 0) <= 100) {
        d[i + 3] = 0;
        continue;
      }
      const light = (d[i] ?? 0) / 255;
      const v = bottom > top ? (y - top) / (bottom - top) : 0.5;
      const inBody = (d[i + 1] ?? 0) > 110;
      const under = clamp((v - 0.58) / 0.2, 0, 1);
      const base = !inBody ? fin : patterned(look.pattern, x / c.width, v, (x / c.width) * 150, (y / c.width) * 150) ? accent : (body.map((n, k) => n + ((belly[k] ?? 0) - n) * under) as unknown as Rgb);
      for (let k = 0; k < 3; k++) {
        const n = base[k] ?? 0;
        d[i + k] = light < 0.55 ? n * (0.22 + light * 1.42) : n + (255 - n) * (light - 0.55) * 0.75;
      }
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

type Rgb = [number, number, number];

export function spriteFor(def: SpeciesDef): Sprite {
  const at = CREATURES[def.look ? def.id : (def.sprite ?? '')];
  const key = at ? (def.look ? def.id : `food:${def.sprite}`) : JSON.stringify([def.length, def.look]);
  const hit = cache.get(key);
  if (hit) return hit;
  if (!at && !def.look) throw new Error(`${def.id} has no picture`);
  const src = at ? piece('creatures', at) : custom(def.look as FishLook, def.length);
  // Manatees and hard-bodied things don't whip their tails.
  const right = def.look ? swim(src, def.kind === 'mammal' ? 0.5 : 0.88) : [src];
  const left = right.map(mirror);
  const glows = def.look?.glow ? right.map(lightsOf) : null;
  const s: Sprite = { w: src.width, h: src.height, right, left, lights: glows && { right: glows, left: glows.map(mirror) } };
  cache.set(key, s);
  return s;
}

/** Draw a sprite centred on (x, y) in world units. `beat` counts tail beats. */
export function drawSprite(ctx: CanvasRenderingContext2D, s: Sprite, beat: number, x: number, y: number, facing: 1 | -1, only: 'all' | 'lights' = 'all'): void {
  const set = only === 'lights' ? s.lights : s;
  const frames = set && (facing === 1 ? set.right : set.left);
  if (!frames) return;
  const n = frames.length;
  const c = frames[((Math.floor(beat * n) % n) + n) % n];
  if (c) ctx.drawImage(c, snap(x - s.w / K / 2), snap(y - s.h / K / 2), s.w / K, s.h / K);
}

/** A still picture for the menus, at most `width` CSS pixels wide and small ones enlarged up to `most` times. */
export function portrait(def: SpeciesDef, width: number, most = 3): HTMLCanvasElement {
  const src = spriteFor(def).right[0];
  const [c, g] = sheet(src?.width ?? 1, src?.height ?? 1);
  if (src) g.drawImage(src, 0, 0);
  const zoom = Math.min(most, width / c.width);
  c.style.width = `${Math.round(c.width * (zoom >= 1 ? Math.floor(zoom) : zoom))}px`;
  c.style.height = 'auto';
  if (zoom >= 1) c.className = 'pixelated';
  return c;
}
