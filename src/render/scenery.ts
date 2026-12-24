/**
 * Everything around the animals, drawn from the generated art: sky, one backdrop per zone, the ground, and the
 * plants, corals and rocks standing on it. Where things stand comes from the terrain, so cover you can see is cover
 * you can hide in.
 */
import { SCENERY } from '../assets/atlas';
import type { ZoneDef } from '../data/schema';
import { VIEW_H, VIEW_W } from '../engine/camera';
import { clamp, lerp, smooth } from '../engine/math';
import type { DecorType, Terrain } from '../world/terrain';
import { image, mirror, sheet } from './images';
import { ART_SCALE as K, snap } from './screen';

const SWAY_FRAMES = 16;
const CHUNK = 128;
/** How far (world units) each zone's look fades into the next, either side of the boundary. */
const FADE = 110;
/** Share of the camera's movement the backdrops and the sky follow. */
const DRIFT = 0.3;
const SKY_DRIFT = 0.06;
/** How far the ground is drawn above the floor line, so feet and roots sink into it. */
const LIP = 3;
/** East of here the ground is the reef wall, with an outline of its own. */
const DROP_X = 4850;

/** How far each soft thing leans at its tip, in canvas pixels. Everything else stands still. */
const SOFT: Readonly<Record<string, number>> = {
  fan: 3, plume: 5, deepfan: 2, blackcoral: 2, seapen: 3, eelgrass: 9, sagittaria: 3, turtle: 6, turtlelow: 4, manateegrass: 7, seedling: 1,
};

/** What can stand where the terrain has put something: [behind the animals or not, pieces to rotate through]. */
const STANDS: Readonly<Record<string, Readonly<Partial<Record<DecorType, readonly string[]>>>>> = {
  spring: { rock: ['boulder', 'limeledge', 'knees', 'boulder'], vent: ['vent'], log: ['log'], grass: ['eelgrass'] },
  estuary: { rock: ['roots', 'darkrock', 'mudhole', 'driftwood'], mangrove: ['mangrove1', 'mangrove2'] },
  seagrass: { rock: ['algaerock', 'loggerhead'], grass: ['turtle', 'manateegrass', 'turtle', 'turtlelow'] },
  reef: { brainCoral: ['brain', 'star', 'tubes'], elkhorn: ['elkhorn', 'rods', 'tubes', 'plume'], seaFan: ['fan', 'plume', 'rods'] },
  dropoff: { seaFan: ['fan', 'plume', 'barrel'], rock: ['basalt', 'wallledge'] },
};
/** Small things scattered in between, and how often: one try every 24 units. */
const LITTER: Readonly<Record<string, readonly [number, readonly string[]]>> = {
  spring: [0.4, ['sagittaria', 'pebbles', 'sagittaria', 'pebbles']],
  estuary: [0.5, ['oysters', 'seedling', 'leaves', 'breathers']],
  seagrass: [0.32, ['starfish', 'turtlelow', 'conch', 'urchin', 'turtlelow']],
};
const WALL = ['barrel', 'blackcoral', 'yellowtubes', 'deepfan'];
const ABYSS = ['seapen', 'glass', 'basalt', 'seapen'];

const GROUND: Readonly<Record<string, string>> = { spring: 'spring', estuary: 'estuary', seagrass: 'seagrass', reef: 'reef', dropoff: 'wall' };
const BACK: Readonly<Record<string, string>> = { spring: 'spring', estuary: 'estuary', seagrass: 'seagrass', reef: 'reef', dropoff: 'blue' };

/** Everything named above, so a test can check that it exists. */
export const PIECES_USED: readonly string[] = [...Object.values(STANDS).flatMap((z) => Object.values(z).flat()), ...Object.values(LITTER).flatMap(([, ids]) => ids), ...WALL, ...ABYSS, ...Object.keys(SOFT), 'ledge'];
export const PICTURES_USED: readonly string[] = [...Object.values(GROUND), 'abyss'].map((g) => `ground-${g}`).concat([...Object.values(BACK), 'abyss'].map((b) => `back-${b}`));

interface Piece {
  id: string;
  x: number;
  base: number;
  flip: boolean;
  phase: number;
}

/** A repeatable 0..1 for a place in the world. */
const chance = (n: number): number => {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};

const frames = new Map<string, HTMLCanvasElement[]>();

function framesFor(id: string, flip: boolean): HTMLCanvasElement[] {
  const key = `${id}${flip ? '<' : '>'}`;
  const hit = frames.get(key);
  if (hit) return hit;
  const at = SCENERY[id];
  if (!at) throw new Error(`No scenery called ${id}`);
  const [ax, ay, w, h] = at;
  const bend = SOFT[id] ?? 0;
  const pad = bend + 1;
  const out = Array.from({ length: bend ? SWAY_FRAMES : 1 }, (_, f) => {
    const [c, g] = sheet(w + pad * 2, h);
    for (let y = 0; y < h; y++) {
      const up = clamp((h - 6 - y) / (h - 6), 0, 1);
      // The tip follows a little behind the base, as a blade does in a swell.
      const lean = Math.sin((f / SWAY_FRAMES) * Math.PI * 2 - up * 1.1) * bend * up ** 1.5;
      g.drawImage(image('scenery'), ax, ay + y, w, 1, pad + Math.round(lean), y, w, 1);
    }
    return flip ? mirror(c) : c;
  });
  frames.set(key, out);
  return out;
}

/** Bend every plant now rather than the first time it comes into view. */
export function warmScenery(): void {
  for (const id of PIECES_USED) for (const flip of [false, true]) framesFor(id, flip);
}

/** Average colour of a picture's last or first rows, to carry open water on from it. */
const edgeColors = new Map<string, string>();
function edgeColor(name: string, side: 'top' | 'bottom'): string {
  const key = name + side;
  let c = edgeColors.get(key);
  if (!c) {
    const img = image(name);
    const [, g] = sheet(1, 1);
    g.imageSmoothingEnabled = true;
    g.drawImage(img, 0, side === 'top' ? 0 : img.height - 2, img.width, 2, 0, 0, 1, 1);
    const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
    c = `rgb(${r},${gr},${b})`;
    edgeColors.set(key, c);
  }
  return c;
}

export class Scenery {
  private readonly zones: readonly ZoneDef[];
  private readonly back: Piece[] = [];
  private readonly mid: Piece[] = [];
  private readonly front: Piece[] = [];
  private readonly grounds = new Map<number, HTMLCanvasElement>();
  private readonly vents: Piece[] = [];

  constructor(private readonly terrain: Terrain, zones: readonly ZoneDef[]) {
    this.zones = zones.filter((z) => z.id !== 'deep').sort((a, b) => a.x[0] - b.x[0]);
    this.plant();
    for (const list of [this.back, this.mid, this.front]) list.sort((a, b) => a.x - b.x);
  }

  // ---- where things stand --------------------------------------------------

  private plant(): void {
    const t = this.terrain;
    const add = (list: Piece[], id: string, x: number, sink: number): Piece => {
      const p = { id, x, base: t.floorAt(x) + sink, flip: chance(x) < 0.5, phase: chance(x + 7) };
      list.push(p);
      return p;
    };
    for (const z of this.zones) {
      const kinds = STANDS[z.id] ?? {};
      const last = new Map<string, number>();
      // Of the pieces that suit a spot, the one used longest ago, so twins never stand together.
      const next = (from: readonly string[], x: number): string => {
        const id = [...from].sort((a, b) => (last.get(a) ?? -1e9 + from.indexOf(a)) - (last.get(b) ?? -1e9 + from.indexOf(b)))[0] ?? '';
        last.set(id, x);
        return id;
      };
      let grass = -Infinity;
      for (const d of t.decor.filter((d) => d.x >= z.x[0] && d.x < z.x[1]).sort((a, b) => a.x - b.x)) {
        const from = kinds[d.type];
        if (!from) continue;
        if (d.type === 'grass') {
          // The terrain sows single blades; a clump covers about nine units of them.
          if (d.x - grass < 9) continue;
          grass = d.x;
          add(chance(d.x + 5) < 0.3 ? this.front : this.mid, next(from, d.x), d.x + 3, 4 + chance(d.x + 9) * 5);
        } else if (d.type === 'mangrove') {
          const p = add(this.back, next(from, d.x), d.x + d.w / 2, 0);
          p.base = d.y + d.h;
        } else {
          const id = next(from, d.x);
          const p = add(id === 'plume' || id === 'elkhorn' || id === 'limeledge' || id === 'log' ? this.back : this.mid, id, d.x + d.w / 2, 6);
          if (id === 'vent') this.vents.push(p);
        }
      }
      // Ledges stand over the crevices small reef fish hide in (see Terrain: one every 120 units).
      if (z.id === 'reef') for (let x = z.x[0] + 60; x < z.x[1]; x += 120) if (chance(x + 3) < 0.6) add(this.back, 'ledge', x, 8);
      const [often, bits] = LITTER[z.id] ?? [0, []];
      for (let x = z.x[0] + 12; x < z.x[1] - 8; x += 24) if (chance(x + 11) < often) add(this.mid, next(bits, x), x + chance(x + 2) * 14, 3);
      if (z.id !== 'dropoff') continue;
      for (let x = z.x[0] + 30; x < z.x[1] - 20; x += 26) {
        const f = t.floorAt(x);
        if (f > t.height - 60) {
          if (chance(x + 1) < 0.3) add(this.mid, next(ABYSS, x), x, 4);
        } else if (f > 230 && chance(x + 1) < 0.62) add(this.mid, next(WALL, x), x, 7);
      }
    }
  }

  /** Springs whose mouths are on or near the screen. */
  ventsNear(cx: number): readonly Piece[] {
    return this.vents.filter((v) => v.x > cx - 20 && v.x < cx + VIEW_W + 20);
  }

  // ---- drawing -------------------------------------------------------------

  /** The zone at x and how far it has faded into its neighbour: [zone, next zone, 0..1]. */
  private mix(x: number): [ZoneDef, ZoneDef | null, number] {
    let i = this.zones.findIndex((z) => x < z.x[1]);
    if (i < 0) i = this.zones.length - 1;
    const z = this.zones[i] as ZoneDef;
    const after = this.zones[i + 1];
    const before = this.zones[i - 1];
    if (after && x > z.x[1] - FADE) return [z, after, (x - z.x[1] + FADE) / (FADE * 2)];
    if (before && x < z.x[0] + FADE) return [before, z, (x - z.x[0] + FADE) / (FADE * 2)];
    return [z, null, 0];
  }

  private tiled(ctx: CanvasRenderingContext2D, name: string, at: number, y: number): void {
    const img = image(name);
    const w = img.width / K;
    for (let i = Math.floor(at / w); i * w < at + VIEW_W; i++) ctx.drawImage(img, snap(i * w - at), snap(y), w, img.height / K);
  }

  drawBack(ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number): void {
    if (cy < 0) this.tiled(ctx, 'sky', cx * SKY_DRIFT + time * 0.8, -cy - image('sky').height / K + 1);
    const [a, b, t] = this.mix(cx + VIEW_W / 2);
    this.drawWater(ctx, a.id, cx, cy);
    if (b) {
      ctx.globalAlpha = smooth(clamp(t, 0, 1));
      this.drawWater(ctx, b.id, cx, cy);
      ctx.globalAlpha = 1;
    }
    this.drawBeams(ctx, cx, cy, time);
  }

  private drawWater(ctx: CanvasRenderingContext2D, zone: string, cx: number, cy: number): void {
    // The reef's picture thins out at the bottom, where the drop-off's blue shows through.
    if (zone === 'reef') {
      this.drawWater(ctx, 'dropoff', cx, cy);
      if (cy < VIEW_H) this.tiled(ctx, 'back-reef', cx * DRIFT, -cy);
      return;
    }
    const name = `back-${BACK[zone]}`;
    const end = image(name).height / K;
    const y = end - cy;
    if (y > 0) this.tiled(ctx, name, cx * DRIFT, -cy);
    if (y >= VIEW_H) return;
    // Below the picture: open water, darkening all the way down to the sea floor's own backdrop.
    const H = this.terrain.height;
    const deep = image('back-abyss').height / K;
    const g = ctx.createLinearGradient(0, y, 0, H - deep - cy);
    g.addColorStop(0, edgeColor(name, 'bottom'));
    g.addColorStop(1, edgeColor('back-abyss', 'top'));
    ctx.fillStyle = g;
    ctx.fillRect(0, Math.max(0, y - 0.4), VIEW_W, VIEW_H - Math.max(0, y - 0.4));
    if (cy + VIEW_H > H - deep) this.tiled(ctx, 'back-abyss', cx * DRIFT, H - deep - cy);
  }

  /** Slow shafts of light over the painted ones, so the water is never still. */
  private drawBeams(ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number): void {
    if (cy > 140) return;
    const top = Math.max(0, -cy);
    const reach = 150 - Math.max(0, cy);
    const g = ctx.createLinearGradient(0, top, 0, top + reach);
    g.addColorStop(0, 'rgba(255,255,240,0.09)');
    g.addColorStop(1, 'rgba(255,255,240,0)');
    ctx.fillStyle = g;
    for (let i = 0; i < 6; i++) {
      const x = ((((i * 97 + time * 3 - cx * 0.5) % 560) + 560) % 560) - 60;
      const w = 12 + chance(i + 40) * 26;
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 0.5 + i * 2.1);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x + w, top);
      ctx.lineTo(x + w * 1.7 - 34, top + reach);
      ctx.lineTo(x - 44, top + reach);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** The surface itself: a bright line that lifts and falls. */
  drawSurface(ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number): void {
    if (cy > 3) return;
    const px = 1 / K;
    ctx.fillStyle = 'rgba(240,252,255,0.85)';
    for (let sx = 0; sx < VIEW_W; sx += px * 2) {
      const wx = cx + sx;
      const y = Math.sin(wx * 0.11 + time * 1.7) * 0.7 + Math.sin(wx * 0.27 - time * 1.1) * 0.5;
      ctx.fillRect(sx, snap(y - cy), px * 2, y < -0.5 ? px * 2 : px);
    }
  }

  drawPieces(ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number, front: boolean): void {
    for (const list of front ? [this.front] : [this.back, this.mid]) {
      for (const p of list) {
        if (p.x < cx - 50) continue;
        if (p.x > cx + VIEW_W + 50) break;
        if (p.base < cy - 4 || p.base > cy + VIEW_H + 120) continue;
        const all = framesFor(p.id, p.flip);
        const c = all[Math.floor((time * 0.24 + p.phase) * all.length) % all.length];
        if (c) ctx.drawImage(c, snap(p.x - cx - c.width / K / 2), snap(p.base - cy - c.height / K), c.width / K, c.height / K);
      }
    }
  }

  drawGround(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    // Lay one stretch ahead per frame, before it scrolls into view.
    for (const i of [Math.floor((cx + VIEW_W) / CHUNK) + 1, Math.floor(cx / CHUNK) - 1]) {
      if (i < 0 || i * CHUNK >= this.terrain.width || this.grounds.has(i)) continue;
      this.ground(i);
      break;
    }
    for (let i = Math.floor(cx / CHUNK); i * CHUNK < cx + VIEW_W && i * CHUNK < this.terrain.width; i++) {
      const top = this.top(i);
      if (top > cy + VIEW_H) continue;
      const c = this.ground(i);
      ctx.drawImage(c, snap(i * CHUNK - cx), snap(top - cy), CHUNK, c.height / K);
    }
  }

  private top(i: number): number {
    let t = Infinity;
    for (let x = i * CHUNK - 8; x <= (i + 1) * CHUNK + 8; x += 4) t = Math.min(t, this.terrain.floorAt(x));
    return Math.floor(t) - LIP - 6;
  }

  /** One stretch of ground, laid along the floor's outline a canvas column at a time, once. */
  private ground(i: number): HTMLCanvasElement {
    const hit = this.grounds.get(i);
    if (hit) return hit;
    const top = this.top(i);
    const wall = (i + 1) * CHUNK > DROP_X;
    // On the flats the camera never sees more than a little of what is underfoot.
    const [c, g] = sheet(CHUNK * K, Math.min(this.terrain.height - top + 4, wall ? Infinity : 80) * K, wall);
    for (let px = 0; px < c.width; px++) {
      const x = i * CHUNK + px / K;
      const [a, b, t] = this.mix(x);
      if (b?.id === 'dropoff') {
        // A drift of sand over the rock, thinning toward the edge.
        this.column(g, b.id, x, px, top, c.height);
        g.globalAlpha = clamp(1 - t * 1.5, 0, 1);
        this.column(g, a.id, x, px, top, 0);
        g.globalAlpha = 1;
        continue;
      }
      this.column(g, a.id, x, px, top, c.height);
      if (!b) continue;
      g.globalAlpha = clamp(t, 0, 1);
      this.column(g, b.id, x, px, top, c.height);
      g.globalAlpha = 1;
    }
    if (wall) this.carve(c, g, i, top);
    this.grounds.set(i, c);
    if (this.grounds.size > 14) this.grounds.delete(this.grounds.keys().next().value as number);
    return c;
  }

  /** The wall's own outline: the terrain's, broken up by knobs and hollows a few units deep. */
  private wallTop(x: number, y: number): number {
    return this.terrain.floorAt(x + Math.sin(y * 0.21) * 2.2 + Math.sin(y * 0.083 + 1) * 3.2 + Math.sin(y * 0.67 + x * 0.3) * 0.9) + Math.sin(x * 0.45) * 0.9 + Math.sin(x * 0.17 + 2) * 1.3;
  }

  private carve(c: HTMLCanvasElement, g: CanvasRenderingContext2D, i: number, top: number): void {
    const img = g.getImageData(0, 0, c.width, c.height);
    const d = new Uint32Array(img.data.buffer);
    const solid = (x: number, y: number): boolean => y >= this.wallTop(x, y) - LIP;
    const px1 = 1 / K;
    for (let px = 0; px < c.width; px++) {
      const x = i * CHUNK + px / K;
      if (x < DROP_X || this.terrain.floorAt(x - 8) > this.terrain.height - 60) continue;
      const end = Math.min(c.height, (Math.max(this.terrain.floorAt(x - 8), this.terrain.floorAt(x + 8)) + 6 - top) * K);
      for (let py = 0; py < end; py++) {
        const y = top + py / K;
        const at = py * c.width + px;
        if (!solid(x, y)) d[at] = 0;
        else if (d[at] === 0) continue;
        else if (!solid(x + px1 * 2, y) || !solid(x, y - px1 * 2)) d[at] = 0xff241408;
        else if (!solid(x + px1 * 5, y) || !solid(x, y - px1 * 5)) d[at] = 0xff6a5038;
      }
    }
    g.putImageData(img, 0, 0);
  }

  private column(g: CanvasRenderingContext2D, zone: string, x: number, px: number, top: number, bottom: number): void {
    let floor = this.terrain.floorAt(x);
    if (zone === 'dropoff' && x > DROP_X) for (const n of [-6, -3, 3, 6]) floor = Math.min(floor, this.terrain.floorAt(x + n));
    const abyss = zone === 'dropoff' && floor > this.terrain.height - 60;
    const img = image(`ground-${abyss ? 'abyss' : GROUND[zone]}`);
    const sx = Math.floor(x * K) % img.width;
    const y = Math.round((floor - LIP - top) * K);
    if (zone !== 'dropoff' || abyss) {
      g.drawImage(img, sx, 0, 1, img.height, px, y, 1, img.height);
      if (y + img.height < bottom) g.drawImage(img, sx, img.height - 1, 1, 1, px, y + img.height, 1, bottom - y - img.height);
      return;
    }
    // Rock: a crusted lip along the outline, then the face of the wall, which stays put however steep the outline is.
    // Its painted crest is uneven; start above it, so the outline is cut from solid rock.
    const lip = 50;
    const crest = 14;
    const face = img.height - lip;
    for (let at = y + lip - crest; at < bottom; ) {
      const off = (Math.floor(top * K) + at) % face;
      const n = Math.min(face - off, bottom - at);
      g.drawImage(img, sx, lip + off, 1, n, px, at, 1, n);
      at += n;
    }
    g.drawImage(img, sx, crest, 1, lip - crest, px, y, 1, lip - crest);
  }
}

/** Darkness below the sunlit water, 0..1 for a depth in metres. */
export const darkness = (metres: number): number => lerp(0, 0.52, clamp((metres - 20) / 260, 0, 1) ** 0.7);
