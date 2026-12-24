/** Loads the pictures in src/assets. The game starts once they are all in (see main.ts). */
const urls = import.meta.glob<string>('../assets/*.{png,webp}', { eager: true, query: '?url', import: 'default' });

/** Names of every picture that ships with the game. */
export const IMAGE_NAMES: readonly string[] = Object.keys(urls).map((p) => p.replace(/^.*\/|\.\w+$/g, ''));

const images = new Map<string, HTMLImageElement>();

export async function loadImages(): Promise<void> {
  await Promise.all(
    Object.values(urls).map(async (url, i) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      images.set(IMAGE_NAMES[i] ?? '', img);
    }),
  );
}

export function image(name: string): HTMLImageElement {
  const img = images.get(name);
  if (!img) throw new Error(`Picture ${name} is not loaded`);
  return img;
}

/** A blank canvas with hard-edged drawing. */
export function sheet(w: number, h: number, willReadFrequently = false): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const g = c.getContext('2d', { willReadFrequently });
  if (!g) throw new Error('2d context unavailable');
  g.imageSmoothingEnabled = false;
  return [c, g];
}

export function mirror(c: HTMLCanvasElement): HTMLCanvasElement {
  const [m, g] = sheet(c.width, c.height);
  g.translate(c.width, 0);
  g.scale(-1, 1);
  g.drawImage(c, 0, 0);
  return m;
}
