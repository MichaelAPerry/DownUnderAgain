import { VIEW_H, VIEW_W } from '../engine/camera';
import { SCREEN_W } from '../render/screen';

/**
 * Size the canvas to fill the window, stopping at a whole multiple of its own
 * pixels when one is close.
 * Also publishes the canvas box as CSS variables on `ui` (--cv-top, --cv-left,
 * --cv-w, --cv-h) so DOM screens can line up with what's drawn on the canvas.
 */
export function fitCanvas(canvas: HTMLCanvasElement, ui?: HTMLElement): void {
  const raw = Math.min(window.innerWidth / VIEW_W, window.innerHeight / VIEW_H);
  // The canvas holds SCREEN_W pixels: whole multiples stay hard-edged, anything between is smoothed.
  const zoom = (raw * VIEW_W) / SCREEN_W;
  const near = Math.round(zoom);
  const whole = near >= 1 && zoom >= near && zoom < near * 1.06;
  const scale = whole ? (near * SCREEN_W) / VIEW_W : raw;
  canvas.style.imageRendering = whole || zoom >= 2.5 ? 'pixelated' : 'auto';
  const w = Math.round(VIEW_W * scale);
  const h = Math.round(VIEW_H * scale);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  if (ui) {
    ui.style.setProperty('--cv-w', `${w}px`);
    ui.style.setProperty('--cv-h', `${h}px`);
    ui.style.setProperty('--cv-top', `${Math.round((window.innerHeight - h) / 2)}px`);
    ui.style.setProperty('--cv-left', `${Math.round((window.innerWidth - w) / 2)}px`);
  }
}
