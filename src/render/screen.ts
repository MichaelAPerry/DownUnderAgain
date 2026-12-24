/**
 * The three sizes the game is drawn in. The world is VIEW_W x VIEW_H units; the canvas holds ART_SCALE pixels per
 * unit (960x540, so 1080p shows it at exactly 2x); text and meters use the bitmap font at UI_SCALE.
 */
import { VIEW_H, VIEW_W } from '../engine/camera';
import { drawText } from './font';
import type { TextOpts } from './font';

export const ART_SCALE = 2.5;
export const SCREEN_W = VIEW_W * ART_SCALE;
export const SCREEN_H = VIEW_H * ART_SCALE;
export const UI_SCALE = 2;
export const UI_W = SCREEN_W / UI_SCALE;
export const UI_H = SCREEN_H / UI_SCALE;
/** World units to interface units. */
export const TO_UI = ART_SCALE / UI_SCALE;

export function worldSpace(ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(ART_SCALE, 0, 0, ART_SCALE, 0, 0);
}

export function uiSpace(ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(UI_SCALE, 0, 0, UI_SCALE, 0, 0);
}

/** Snap a world coordinate to a whole canvas pixel. */
export const snap = (v: number): number => Math.round(v * ART_SCALE) / ART_SCALE;

/** Text placed in world units but drawn at the interface's pixel size. */
export function worldText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, opts: TextOpts = {}): void {
  uiSpace(ctx);
  drawText(ctx, text, x * TO_UI, y * TO_UI, color, opts);
  worldSpace(ctx);
}
