/**
 * Draws the world: scenery, creatures, food-web cues, depth darkness, light organs and particles. Render-only state
 * (particles) lives here; the simulation is read, never written.
 */
import { PALETTE } from '../data/palette';
import { VIEW_H, VIEW_W } from '../engine/camera';
import type { Camera } from '../engine/camera';
import { yToMeters } from '../world/depth';
import type { World } from '../sim/world';
import type { Entity } from '../sim/types';
import { relation } from '../sim/foodWeb';
import { noticeRange } from '../sim/systems/ai';
import { sheet } from './images';
import { Scenery, darkness } from './scenery';
import { ART_SCALE, snap, worldSpace, worldText as drawText } from './screen';
import { drawSprite, spriteFor } from './sprites';

const P = PALETTE;
const PX = 1 / ART_SCALE;

interface Particle {
  kind: 'bubble' | 'puff' | 'text';
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  text?: string;
}

const hash = (n: number): number => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export interface DrawOptions {
  /** Show eat/danger cues around the player. */
  cues: boolean;
  /** Blink the player marker (e.g. at spawn). */
  markPlayer: boolean;
}

/** Tail beats so far: quicker with speed, slower for bigger animals. */
const beatOf = (e: Entity): number => e.age * (0.5 + Math.hypot(e.vx, e.vy) * 0.018) * Math.min(1.3, 5 / Math.sqrt(e.def.length)) + e.id * 0.37;

/** Reach of the light around the player in dark water. */
const LAMP = 84;

const isActor = (e: Entity): boolean => e.def.kind === 'fish' || e.def.kind === 'mammal';

export class WorldRenderer {
  private readonly particles: Particle[] = [];
  private readonly scratch: Entity[] = [];
  private readonly scenery: Scenery;
  private ventTimer = 0;
  private dark: [HTMLCanvasElement, CanvasRenderingContext2D] | null = null;

  constructor(private readonly world: World) {
    this.scenery = new Scenery(world.terrain, world.region.zones);
  }

  // ---- particles ---------------------------------------------------------

  bubbles(x: number, y: number, n: number): void {
    for (let i = 0; i < n; i++) {
      this.particles.push({ kind: 'bubble', x: x + (Math.random() - 0.5) * 6, y, vx: 0, vy: -12 - Math.random() * 14, life: 0, max: 3 + Math.random() * 2, color: P.white });
    }
  }

  puff(x: number, y: number, color: string): void {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      this.particles.push({ kind: 'puff', x, y, vx: Math.cos(a) * 20, vy: Math.sin(a) * 20, life: 0, max: 0.35, color });
    }
  }

  floatText(x: number, y: number, text: string, color: string): void {
    this.particles.push({ kind: 'text', x, y, vx: 0, vy: -14, life: 0, max: 1.1, color, text });
  }

  // ---- main draw ---------------------------------------------------------

  draw(ctx: CanvasRenderingContext2D, cam: Camera, alpha: number, time: number, frameDt: number, opts: DrawOptions): void {
    worldSpace(ctx);
    const cx = snap(cam.x);
    const cy = snap(cam.y);
    this.ventTimer -= frameDt;
    if (this.ventTimer <= 0) {
      this.ventTimer = 0.2;
      for (const v of this.scenery.ventsNear(cx)) this.bubbles(v.x, v.base - 14, 1);
    }
    this.scenery.drawBack(ctx, cx, cy, time);
    this.scenery.drawPieces(ctx, cx, cy, time, false);
    this.drawEntities(ctx, cx, cy, alpha, time, opts);
    this.scenery.drawPieces(ctx, cx, cy, time, true);
    this.scenery.drawGround(ctx, cx, cy);
    this.scenery.drawSurface(ctx, cx, cy, time);
    this.drawDarkness(ctx, cx, cy, alpha);
    this.drawLights(ctx, cx, cy, alpha);
    this.drawSnow(ctx, cx, cy, time);
    this.updateParticles(ctx, cx, cy, frameDt, time);
    if (opts.cues) this.drawCues(ctx, cx, cy, alpha, time);
  }

  private drawEntities(ctx: CanvasRenderingContext2D, cx: number, cy: number, alpha: number, time: number, opts: DrawOptions): void {
    const list: Entity[] = [];
    for (const e of this.world.entities) {
      if (!e.alive) continue;
      if (e.x < cx - 60 || e.x > cx + VIEW_W + 60 || e.y < cy - 40 || e.y > cy + VIEW_H + 40) continue;
      list.push(e);
    }
    list.sort((p, q) => {
      const ap = isActor(p) ? 1 : 0;
      const aq = isActor(q) ? 1 : 0;
      if (ap !== aq) return ap - aq;
      if (p.isPlayer !== q.isPlayer) return p.isPlayer ? 1 : -1;
      return q.def.length - p.def.length;
    });
    for (const e of list) {
      const x = e.px + (e.x - e.px) * alpha - cx;
      const y = e.py + (e.y - e.py) * alpha - cy;
      const spr = spriteFor(e.def);
      const facing = isActor(e) ? e.facing : 1;
      if (e.isPlayer && e.hidden) ctx.globalAlpha = 0.55;
      // Food drifts by a pixel; anything with a foot on the ground keeps still.
      const bob = e.def.kind === 'plankton' ? Math.sin(time * 2.2 + e.id) * 0.5 : 0;
      drawSprite(ctx, spr, beatOf(e), x, y + bob, facing);
      ctx.globalAlpha = 1;
      if (e.stunTimer > 0) drawText(ctx, '*', x, y - spr.h * PX / 2 - 8, Math.floor(time * 8) % 2 ? P.yellow : P.white, { align: 'center' });
      if (e.isPlayer && (opts.markPlayer || e.hidden) && Math.floor(time * 4) % 2 === 0) {
        drawText(ctx, '▼', x, y - spr.h * PX / 2 - 9, P.yellow, { align: 'center', shadow: P.ink });
      }
    }
  }

  /** Night falls with depth, with a soft pool of light around the player so the twilight zone stays playable. */
  private drawDarkness(ctx: CanvasRenderingContext2D, cx: number, cy: number, alpha: number): void {
    if (darkness(yToMeters(cy + VIEW_H)) === 0) return;
    this.dark ??= sheet(VIEW_W, VIEW_H);
    const [c, d] = this.dark;
    d.globalCompositeOperation = 'copy';
    const g = d.createLinearGradient(0, 0, 0, VIEW_H);
    for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, `rgba(4,8,26,${darkness(yToMeters(cy + (i / 8) * VIEW_H)).toFixed(3)})`);
    d.fillStyle = g;
    d.fillRect(0, 0, VIEW_W, VIEW_H);
    const p = this.world.player;
    if (p?.alive) {
      const px = p.px + (p.x - p.px) * alpha - cx;
      const py = p.py + (p.y - p.py) * alpha - cy;
      const lamp = d.createRadialGradient(px, py, 14, px, py, LAMP);
      lamp.addColorStop(0, 'rgba(0,0,0,0.8)');
      lamp.addColorStop(1, 'rgba(0,0,0,0)');
      d.globalCompositeOperation = 'destination-out';
      d.fillStyle = lamp;
      d.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(c, 0, 0);
    ctx.imageSmoothingEnabled = false;
  }

  /** Light organs shine through the dark. */
  private drawLights(ctx: CanvasRenderingContext2D, cx: number, cy: number, alpha: number): void {
    for (const e of this.world.entities) {
      if (!e.alive || !e.def.look?.glow) continue;
      if (e.x < cx - 40 || e.x > cx + VIEW_W + 40 || e.y < cy - 20 || e.y > cy + VIEW_H + 20) continue;
      const x = e.px + (e.x - e.px) * alpha - cx;
      const y = e.py + (e.y - e.py) * alpha - cy;
      const dim = darkness(yToMeters(e.y));
      if (dim > 0.1) {
        const halo = ctx.createRadialGradient(x, y, 0, x, y, 15);
        halo.addColorStop(0, `rgba(110,220,255,${(dim * 0.6).toFixed(2)})`);
        halo.addColorStop(1, 'rgba(110,220,255,0)');
        ctx.fillStyle = halo;
        ctx.fillRect(x - 15, y - 15, 30, 30);
      }
      drawSprite(ctx, spriteFor(e.def), beatOf(e), x, y, e.facing, 'lights');
    }
  }

  /** Marine snow, sinking past the camera. */
  private drawSnow(ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number): void {
    if (cy < 260) return;
    ctx.fillStyle = 'rgba(178,204,220,0.5)';
    for (let i = 0; i < 70; i++) {
      const near = 0.5 + hash(i + 600);
      const x = (((hash(i) * VIEW_W + Math.sin(time * 0.5 + i) * 3 - cx * near) % VIEW_W) + VIEW_W) % VIEW_W;
      const y = (((hash(i + 200) * VIEW_H + time * (3 + near * 4) - cy * near) % VIEW_H) + VIEW_H) % VIEW_H;
      const size = near > 1.2 ? PX * 2 : PX;
      ctx.fillRect(snap(x), snap(y), size, size);
    }
  }

  private updateParticles(ctx: CanvasRenderingContext2D, cx: number, cy: number, dt: number, time: number): void {
    const ps = this.particles;
    let w = 0;
    for (const p of ps) {
      p.life += dt;
      if (p.life >= p.max) continue;
      if (p.kind === 'bubble') {
        p.x += Math.sin(time * 6 + p.max * 10) * 6 * dt;
        if (p.y <= 2) continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ps[w++] = p;
      const sx = snap(p.x - cx);
      const sy = snap(p.y - cy);
      if (sx < -40 || sx > VIEW_W + 40 || sy < -10 || sy > VIEW_H + 10) continue;
      if (p.kind === 'text' && p.text) {
        drawText(ctx, p.text, sx, sy, p.color, { align: 'center', shadow: P.ink });
      } else if (p.kind === 'bubble') {
        // A ring with a glint; the bigger ones last longer.
        const r = p.max > 4 ? 4 : 3;
        ctx.fillStyle = 'rgba(214,244,255,0.75)';
        ctx.fillRect(sx + PX, sy, PX * (r - 2), PX);
        ctx.fillRect(sx + PX, sy + PX * (r - 1), PX * (r - 2), PX);
        ctx.fillRect(sx, sy + PX, PX, PX * (r - 2));
        ctx.fillRect(sx + PX * (r - 1), sy + PX, PX, PX * (r - 2));
        ctx.fillStyle = P.white;
        ctx.fillRect(sx + PX, sy + PX, PX, PX);
      } else {
        ctx.fillStyle = p.color;
        ctx.fillRect(sx, sy, PX * 2, PX * 2);
      }
    }
    ps.length = w;
  }

  /** Food-web cues: green marks on things the player can eat, red on threats that have noticed them. */
  private drawCues(ctx: CanvasRenderingContext2D, cx: number, cy: number, alpha: number, time: number): void {
    const p = this.world.player;
    if (!p || !p.alive) return;
    const blink = Math.floor(time * 3) % 2 === 0;
    for (const o of this.world.near(p.x, p.y, 150, this.scratch)) {
      if (o === p || !o.alive) continue;
      const actor = isActor(o);
      const rel = relation(p, o);
      const x = o.px + (o.x - o.px) * alpha - cx;
      const y = o.py + (o.y - o.py) * alpha - cy - (spriteFor(o.def).h * PX) / 2 - 1;
      if (rel === 'flee' && actor) {
        const dx = o.x - p.x;
        const dy = o.y - p.y;
        if (dx * dx + dy * dy < noticeRange(o, p) ** 2 && blink) drawText(ctx, '!', x, y - 6, P.red, { align: 'center', shadow: P.ink });
      } else if (rel === 'eat' && actor) {
        drawText(ctx, '▼', x, y - 5, P.lime, { align: 'center', shadow: P.ink });
      } else if (o.def.behavior.cleaner && p.parasites > 0.3 && blink) {
        drawText(ctx, '+', x, y - 6, P.cyan, { align: 'center', shadow: P.ink });
      }
    }
  }
}
