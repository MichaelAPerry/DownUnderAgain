"""Cuts the generated sheets in art/sheets into the game's art (src/assets).

The game draws at 960x540, 2.5 canvas pixels to one world unit, so each piece is reduced once, here, to the size it
is shown at, and is only ever blitted 1:1 in the game. Run: python3 tools/art/cut.py (needs Pillow and numpy).
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
SHEETS, OUT = ROOT / 'art/sheets', ROOT / 'src/assets'
K = 2.5
# (sheet, columns, rows, pieces): a piece is (name, width in world units) or (name, 'h', height); None skips a cell.
CREATURES = [
    ('reef-fish-1', 2, 3, [('great_barracuda', 44), ('goliath_grouper', 56), ('stoplight_parrotfish', 22), ('hogfish', 22), ('blue_tang', 14), ('lionfish', 16)]),
    ('reef-fish-2', 2, 3, [('sergeant_major', 12), ('neon_goby', 7), ('gray_snapper', 22), None, None, ('striped_mullet', 18)]),
    ('fish-3', 2, 3, [('mosquitofish', 6), ('lanternfish', 8), ('bluegill', 13), ('sheepshead', 18), ('largemouth_bass', 26), ('red_drum', 28)]),
    ('fish-4', 2, 3, [('common_snook', 32), ('florida_gar', 36), ('bull_shark', 64), ('swordfish', 72), ('manatee', 70), ('great_hammerhead', 76)]),
    ('food', 5, 2, [('algae', 8), ('seagrass', 7), ('coral', 10), ('plankton', 5), ('shrimp', 7), ('crab', 10), ('worm', 6), ('clam', 7), ('krill', 6), ('larva', 4)]),
]
SCENERY = [
    ('reef-props', 4, 2, [('elkhorn', 44), ('fan', 28), ('brain', 30), ('rods', 34), ('plume', 26), ('tubes', 30), ('ledge', 58), ('star', 36)]),
    ('spring-props', 4, 2, [('boulder', 20), ('vent', 28), ('eelgrass', 'h', 21), ('log', 46), ('knees', 22), ('sagittaria', 'h', 10), ('pebbles', 13), ('limeledge', 46)]),
    ('estuary-props', 4, 2, [('oysters', 17), ('seedling', 'h', 15), ('driftwood', 22), ('mudhole', 20), ('roots', 32), ('leaves', 13), ('darkrock', 17), ('breathers', 'h', 9)]),
    ('seagrass-props', 4, 2, [('turtle', 'h', 20), ('turtlelow', 'h', 13), ('manateegrass', 'h', 18), ('conch', 9), ('starfish', 8), ('urchin', 7), ('loggerhead', 22), ('algaerock', 19)]),
    ('wall-props', 4, 2, [('barrel', 22), ('blackcoral', 30), ('yellowtubes', 24), ('deepfan', 27), ('wallledge', 44), ('seapen', 'h', 20), ('glass', 'h', 16), ('basalt', 26)]),
    ('mangrove', 2, 1, [('mangrove1', 116), ('mangrove2', 116)]),
]
# Bodies for the Custom Fish Sandbox: brightness in red, body (rather than fin) in green.
MOLDS = [('reef-fish-2', 2, 3, {2: 'fusiform'}), ('reef-fish-1', 2, 3, {4: 'deep', 0: 'elongate', 5: 'lionfish'}), ('fish-4', 2, 3, {2: 'shark', 3: 'billfish'})]
# Backdrops: the height in world units they fill from the surface down (the sea floor hides the last stretch), and how
# much water to put in front of the nearest plants, so the ones you swim among stand out.
BACKS = {'spring': ('spring-back', 176, .5), 'estuary': ('estuary-back', 178, .46), 'seagrass': ('seagrass-back', 186, .42), 'reef': ('reef-back', 216, 0), 'blue': ('blue-back', 216, 0), 'abyss': ('abyss-back', 216, 0)}
GROUNDS = {'shallow-ground': ['spring', 'estuary', 'seagrass'], 'deep-ground': ['wall', 'abyss']}
# How magenta a piece may really be (most are not at all): anything beyond this is background showing through.
PINK = {'fan': 78, 'plume': 38, 'tubes': 58, 'lionfish': 45, 'stoplight_parrotfish': 45, 'blue_tang': 40, 'hogfish': 20, 'clam': 70, 'shrimp': 45, 'gray_snapper': 25,
        'rods': 14, 'ledge': 10, 'star': 8, 'coral': 20, 'krill': 20, 'worm': 20, 'conch': 60, 'lanternfish': 20, 'swordfish': 30, 'urchin': 25, 'glass': 12, 'seapen': 20}


def sheet(name): return Image.open(SHEETS / f'{name}.jpg').convert('RGB')


def calm(px, cap):
    over = np.clip(np.minimum(px[..., 0], px[..., 2]) - px[..., 1] - cap, 0, None)
    px = px.copy(); px[..., 0] -= over; px[..., 2] -= over; px[..., 1] += over * .25
    return px


def weather(im):
    """The first ledge was painted up to its cell's edge; break that straight side into a sloping, ragged one."""
    a = np.asarray(im).copy(); h, w = a.shape[:2]; rough = np.repeat(np.random.default_rng(7).integers(0, 5, h // 3 + 1), 3)[:h]
    for y in range(h):
        cut = max(0, int(26 * (1 - y / h) ** 1.5 + rough[y] + 3 * np.sin(y / 6)))
        if cut: a[y, w - cut:, 3] = 0
        a[y, w - cut - 2:w - cut, :3] = a[y, w - cut - 2:w - cut, :3] * .55
    return Image.fromarray(a, 'RGBA')


def tree(px, w):
    """Leaves above the water, and the roots drawn out to reach 90 units down, ending unevenly."""
    px = calm(px, 0); thick = (px[..., 3] > 128).sum(1); mid = slice(int(len(px) * .3), int(len(px) * .6)); neck = mid.start + int(np.argmin(thick[mid]))
    top, roots = shrink(px[:neck], w), np.asarray(shrink(px[neck:], w, round(92 * K))).copy(); rng = np.random.default_rng(w + neck)
    ends = np.interp(np.arange(w), np.arange(0, w + 9, 9), rng.uniform(0, 46, w // 9 + 1 + (w % 9 > 0))[:len(np.arange(0, w + 9, 9))])
    for x in range(w): roots[len(roots) - int(ends[x]):, x, 3] = 0
    im = Image.new('RGBA', (w, top.height + len(roots))); im.paste(top, (0, 0)); im.paste(Image.fromarray(roots, 'RGBA'), (0, top.height)); return im


def key(im):
    """Magenta to alpha, taking the background's colour back out of the pixels next to it."""
    a = np.asarray(im).astype(np.float32); r, g, b = a[..., 0], a[..., 1], a[..., 2]
    clear = np.sqrt((255 - r) ** 2 + g ** 2 + (255 - b) ** 2) < 70
    near = np.asarray(Image.fromarray(clear).convert('L').filter(ImageFilter.MaxFilter(11 if im.width < 2000 else 21))) > 0
    mix = np.clip((np.minimum(r, b) - g - 12) / 243, 0, .95) * near
    return np.dstack([np.clip(np.stack([(r - 255 * mix) / (1 - mix), g / (1 - mix), (b - 255 * mix) / (1 - mix)], -1), 0, 255), np.where(clear, 0, 255 * (1 - mix))])


def cells(name, cols, rows):
    im = sheet(name); W, H = im.size; px = key(im)
    for i in range(cols * rows):
        c, r = i % cols, i // cols; cell = px[r * H // rows:(r + 1) * H // rows, c * W // cols:(c + 1) * W // cols]; solid = cell[..., 3] > 128
        ys, xs = np.nonzero(solid.sum(1) > 3)[0], np.nonzero(solid.sum(0) > 3)[0]
        yield cell[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1]


def shrink(px, w, h=0):
    """Reduce with premultiplied alpha, then a hard edge so it stays pixel art."""
    h = h or max(1, round(px.shape[0] * w / px.shape[1])); al = px[..., 3:] / 255; pre = np.dstack([px[..., :3] * al, px[..., 3]]).astype(np.float32)
    f = np.dstack([np.asarray(Image.fromarray(pre[..., k]).resize((w, h), Image.BOX)) for k in range(4)]); a = f[..., 3:] / 255
    rgb = np.where(a > .02, f[..., :3] / np.maximum(a, .02), 0)
    return Image.fromarray(np.dstack([np.clip(rgb, 0, 255), (a[..., 0] > .42) * 255]).astype(np.uint8), 'RGBA')


def pack(art, name, W=640):
    x = y = row = 0; at = {}
    for k, im in sorted(art.items(), key=lambda t: -t[1].height):
        if x + im.width > W: x, y, row = 0, y + row + 1, 0
        at[k] = (x, y, im.width, im.height); x += im.width + 1; row = max(row, im.height)
    atlas = Image.new('RGBA', (W, y + row))
    for k, im in art.items(): atlas.paste(im, at[k][:2])
    atlas.save(OUT / f'{name}.png', optimize=True); print(name, atlas.size, len(art))
    return f'export const {name.upper()}: Atlas = {{\n' + ''.join(f"  {k}: [{', '.join(map(str, v))}],\n" for k, v in sorted(at.items())) + '};\n'


def cut(groups):
    art = {}
    for name, cols, rows, pieces in groups:
        if not (SHEETS / f'{name}.jpg').exists(): print('missing', name); continue
        for p, px in zip(pieces, cells(name, cols, rows)):
            if not p: continue
            w = round(p[1] * K) if p[1] != 'h' else round(p[2] * K * px.shape[1] / px.shape[0])
            art[p[0]] = tree(px, w) if 'mangrove' in p[0] else shrink(calm(px, PINK.get(p[0], 0)), w, round(p[2] * K) if p[1] == 'h' else 0)
    if 'ledge' in art: art['ledge'] = weather(art['ledge'])
    return art


def molds():
    art = {}
    for name, cols, rows, want in MOLDS:
        if not (SHEETS / f'{name}.jpg').exists(): continue
        for i, px in enumerate(cells(name, cols, rows)):
            if i not in want: continue
            im = shrink(px, 150); a = np.asarray(im).astype(np.float32); on = a[..., 3] > 0; L = a[..., :3] @ [.3, .59, .11]; lo, hi = np.percentile(L[on], (4, 96))
            solid = Image.fromarray((on * 255).astype(np.uint8)); r = max(3, im.height // 3 | 1)   # fins are what a thick brush can't reach
            body = np.asarray(solid.filter(ImageFilter.MinFilter(r)).filter(ImageFilter.MaxFilter(r)).filter(ImageFilter.GaussianBlur(1)))
            body = np.where(np.arange(150) > 120, a[..., 3], body)   # the snout is not a fin
            art[want[i]] = Image.fromarray(np.dstack([np.clip((L - lo) / (hi - lo), 0, 1) * 255, body, body * 0, a[..., 3]]).astype(np.uint8), 'RGBA')
    return art


def loop(a, n):
    """Dissolve the last n columns into the first, so the picture repeats sideways."""
    t = np.linspace(0, 1, n)[None, :, None]; t = t * t * (3 - 2 * t); a = a.astype(np.float32).copy()
    a[:, :n] = a[:, :n] * t + a[:, -n:] * (1 - t)
    return a[:, :-n]


def main():
    OUT.mkdir(exist_ok=True)
    text = '/** Written by tools/art/cut.py: x, y, width, height of each piece. */\nexport type Atlas = Readonly<Record<string, readonly [number, number, number, number]>>;\n'
    text += pack(cut(CREATURES), 'creatures') + pack(cut(SCENERY), 'scenery', 900) + pack(molds(), 'molds')
    (OUT / 'atlas.ts').write_text(text)
    for k, (name, units, haze) in BACKS.items():
        if not (SHEETS / f'{name}.jpg').exists(): print('missing', name); continue
        h = round(units * K); im = sheet(name).resize((round(h * 16 / 9), h), Image.LANCZOS)
        a = np.asarray(im).astype(np.float32)
        if k == 'abyss': a = np.clip(a * 1.7 + np.array([0, 3, 12]), 0, 255)                      # it is painted for a darker room than most
        water = np.median(a[int(h * .5):int(h * .56)], axis=(0, 1)); t = np.clip((np.linspace(0, 1, h) - .45) / .5, 0, 1)[:, None, None] * haze
        a = a * (1 - t) + water * t
        if k == 'reef': a = np.dstack([a, np.repeat(np.clip((h - np.arange(h)) / (h * .16), 0, 1)[:, None] * 255, a.shape[1], 1)])   # it ends in open water at the drop-off
        Image.fromarray(loop(a, round(im.width / 6)).astype(np.uint8)).save(OUT / f'back-{k}.webp', quality=90)
    s = np.asarray(sheet('reef-sand')).astype(np.float32)[24:, :672]; dry = (s.min(axis=2) > 236) & (np.arange(len(s))[:, None] < 26)   # white above the crests
    top = np.array([np.nonzero(~dry[:, x])[0].min() + 2 for x in range(672)])
    shrink(np.dstack([s, (np.arange(len(s))[:, None] >= top) * 255]), 480).crop((0, 0, 480, 220)).save(OUT / 'ground-reef.webp', quality=92)
    for name, kinds in GROUNDS.items():
        if not (SHEETS / f'{name}.jpg').exists(): print('missing', name); continue
        px = key(sheet(name)); full = (px[..., 3] > 128).mean(1) > .5; edge = np.flatnonzero(np.diff(np.r_[0, full.astype(int), 0]))
        bands = [(a, b) for a, b in zip(edge[::2], edge[1::2]) if b - a > 100]; print(name, bands)
        for kind, (a, b) in zip(kinds, bands):
            band = calm(px[max(0, a - 40):b - 8], 0); band[..., :3] *= band[..., 3:] / 255; tile = loop(band, band.shape[1] // 8)
            tile[..., :3] /= np.maximum(tile[..., 3:], 8) / 255
            if kind == 'wall': tile[..., :3] = tile[..., :3] * .62 + np.array([14, 34, 66]) * .38      # seen through open water
            if kind == 'wall':                                                  # below its crust the rock face repeats downward too
                n = round(50 * tile.shape[1] / 800); face = loop(tile[n:].transpose(1, 0, 2), (len(tile) - n) // 4).transpose(1, 0, 2); tile = np.concatenate([tile[:n], face])
            shrink(tile, 800).save(OUT / f'ground-{kind}.webp', quality=92)
    sky = SHEETS / 'sky.jpg'
    if sky.exists():
        im = Image.open(sky).convert('RGB').resize((720, 405), Image.LANCZOS); Image.fromarray(loop(np.asarray(im)[-150:], 120).astype(np.uint8)).save(OUT / 'sky.webp', quality=92)


if __name__ == '__main__':
    main()
