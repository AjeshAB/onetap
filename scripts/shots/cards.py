"""
The pictures of the maps: map cards, loading screen art, the mode card and the README's map pictures.

    python scripts/shots/cards.py [saffron-day saffron-night onetap]     (dev server on :5174; needs numpy, opencv-python)

Everything in them is the real game (map, baked light, characters) seen by the photo studio in studio.js. What the
game doesn't have is the haze: a layer of light shafts, ray marched through the map's own shadows, added here together with a
little glow and darker corners. The canal at night has taller waves and a stronger
reflection than in a match.
The recipe is the Afterhours card, which the owner calls the standard: one thing in the middle, one colour with one accent, lines
leading in, and light shafts BEHIND the subject, never a veil over it. Go easy on saturation and contrast.
"""
import json, os, subprocess, sys, tempfile
import cv2, numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE)); PUB = ROOT + '/apps/client/public'
OUT = os.path.join(tempfile.gettempdir(), 'blockops-cards')
A = lambda *v: np.array(v, np.float32)

# ── Putting the layers together (linear light) ──
def rd(p): return cv2.imread(p, cv2.IMREAD_COLOR)[:, :, ::-1].astype(np.float32) / 255
def load(n):
    c = rd(f'{OUT}/{n}.color.png'); c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    d = rd(f'{OUT}/{n}.depth.png') * 255; d = (d[:, :, 0] + d[:, :, 1] / 255 + d[:, :, 2] / 65025) / 255 * 200
    return c.astype(np.float32), smooth(rd(f'{OUT}/{n}.vol.png') ** 2, d.astype(np.float32)), d
def reflection(c, d, shot, lens, level, k):
    """Strengthen what a warm light leaves on the water: only where the picture shows something below the water's level."""
    h, w = d.shape; y, x = np.mgrid[0:h, 0:w]; t = 18 / (shot['mm'] * lens); f = np.subtract(shot['to'], shot['pos']); f = f / np.linalg.norm(f)
    side = np.cross(f, [0, 1, 0]); up = np.cross(side / np.linalg.norm(side), f)
    under = shot['pos'][1] + d * (f[1] + (1 - (y + .5) / h * 2) * t * h / w * up[1]) < level
    m = cv2.GaussianBlur(under.astype(np.float32), (0, 0), 1.2)[:, :, None]; return c * (1 + m * np.clip((c[:, :, :1] - c[:, :, 2:]) * 22, 0, k))
def smooth(v, d, r=3):
    """The ray march is grainy: average it, but not across edges in depth."""
    ld = np.log(d + 1); acc = np.zeros_like(v); wt = np.zeros(d.shape, np.float32)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            w = np.exp(-((np.roll(ld, (dy, dx), (0, 1)) - ld) / .06) ** 2); acc += np.roll(v, (dy, dx), (0, 1)) * w[:, :, None]; wt += w
    return acc / wt[:, :, None]
def beams(v, k): return np.maximum(v - cv2.GaussianBlur(v, (0, 0), 110 * v.shape[1] / 1920) * k, 0)  # the shafts without the veil they sit in
def grade(c, exposure, contrast, sat, shadow, high, pivot):
    c = c * exposure; l = (c @ A(.2126, .7152, .0722))[:, :, None]; c = np.maximum(l + (c - l) * sat, 1e-6)
    t = np.clip(l / .5, 0, 1); return pivot * (c / pivot) ** contrast * (A(*shadow) * (1 - t) + A(*high) * t)
def finish(c, glow, corners):
    k = c.shape[1] / 1920; b = np.maximum(c - .62, 0); c = c + sum(cv2.GaussianBlur(b, (0, 0), s * k) for s in (6, 22, 60)) * glow
    h, w = c.shape[:2]; y, x = np.mgrid[0:h, 0:w]; r = ((x / w - .5) ** 2 + (y / h - .5) ** 2) * 2
    c = c * (1 - corners * 1.6 * np.clip(r, 0, 1)[:, :, None].astype(np.float32))
    c = np.where(c < .75, c, .75 + .25 * (1 - np.exp(-(c - .75) / .25))); c = np.where(c <= .0031308, c * 12.92, 1.055 * np.maximum(c, 1e-6) ** (1 / 2.4) - .055)
    return (np.clip(c, 0, 1) * 255 + .5).astype(np.uint8)[:, :, ::-1]
# Saffron stays close to the game's own colours (owner, 2026-12-22): by day only the shafts are added, at night a tad of contrast and colour.
def day(c, v): return finish(c + beams(v, .9) * .8 + v * .01, .06, .2)
def night(c, v): return finish(grade(c * 1.6 + v, 1, 1.12, 1.12, (1, 1, 1), (1, 1, 1), .12), .14, .35)

# ── The scenes ──
SUN = [-.5, 1, .38]; MOON = [.55, .8, -.35]
sunlight = dict(sunDir=SUN, sun=[1, .84, .56], gain=.07, ext=0, hg=.35, far=40, hk=.05, center=[0, 2, 0], size=34, box=[-8, 8.2, -11.8, 11.8])
LAMP = [-25.4, 2.35, -22.97]  # on the corner above the canal's north ramp

SCENES = {
    # Low by the crates in the middle of the bazaar, looking west: the sun comes through the gap in the cloth right behind them.
    'saffron-day': dict(map=('saffron', 'day'), look=day, shot=dict(pos=[7.2, .9, -1.2], to=[-3, 2.75, .2], mm=20, vol=sunlight)),
    # Standing in the canal, looking past the north boat at the lamp on the corner and its light on the water. Waves 1.7 times as tall.
    'saffron-night': dict(map=('saffron', 'night'), look=night, water=(-1.86, 1.7),
        shot=dict(pos=[-36.4, -1.05, -5.7], to=[-32.9, -.33, -17], mm=20, water=dict(wave=1.7, t=40),
            vol=dict(sunDir=MOON, sun=[.4, .66, 1], ext=0, hg=.5, far=60, hk=.12, h0=-1.6, gain=.0016, center=[-34, 0, -14], size=40, pts=[[LAMP, [190, 90, 29], 7]]))),
    # At the top of a jump over the west street, the Longbow already up: sky behind them, a gable leading in from the left.
    'onetap': dict(map=('saffron', 'day'), look=day, mode=True,
        cast=[op('sas', 'longbow', [-31, 2, 0], 30, pitch=-.2, pose=dict(ads=True, grounded=False, speed=4))],
        shot=dict(pos=[-31, 1.4, -2.75], to=[-31, 2.95, 0], mm=30, hemi=4, rim=3, rimC=0xffd9a0, rimDir=[-.5, 1, .38], vol=dict(sunlight, center=[-31, 2, 0], box=[-47, 8.2, -16, -15]))),
}
# Every shape is its own shot (a longer lens on the taller ones), so nothing is cropped: name → rendered size, lens factor.
SHAPES = {'art': (2880, 1260, 1), 'thumb': (1920, 1200, 1.22), 'readme': (1920, 1080, 1.12), 'mode': (1896, 998, 1)}

def main(names):
    unknown = set(names) - set(SCENES); assert not unknown, f'no scene called {unknown}'
    steps = []
    for n in names:
        s = SCENES[n]; steps.append({'eval': f"S.map({', '.join(map(repr, s['map']))})"})
        steps.append({'eval': '(async () => {' + ''.join(f"await S.op({json.dumps(o)});" for o in s.get('cast', [])) + '})()'})
        for k in (['mode'] if s.get('mode') else ['art', 'thumb', 'readme']):
            w, h, lens = SHAPES[k]; steps += [{'eval': f"S.shot({json.dumps(dict(s['shot'], w=w, h=h, mm=s['shot']['mm'] * lens))})"}, {'save': f'{n}.{k}'}]
    os.makedirs(OUT, exist_ok=True); json.dump(steps, open(OUT + '/steps.json', 'w'))
    subprocess.run(['node', HERE + '/studio.mjs', OUT, OUT + '/steps.json'], check=True)
    jpg = [cv2.IMWRITE_JPEG_QUALITY, 88]
    for n in names:
        s = SCENES[n]; f = s.get('file', n)
        def pic(k, size):
            c, v, d = load(f'{n}.{k}')
            if 'water' in s: c = reflection(c, d, s['shot'], SHAPES[k][2], *s['water'])
            return cv2.resize(s['look'](c, v), size, interpolation=cv2.INTER_AREA)
        if s.get('mode'): cv2.imwrite(f'{PUB}/modes/{n}.jpg', pic('mode', (1264, 665)), jpg); continue
        cv2.imwrite(f'{PUB}/maps/art/{f}.webp', pic('art', (1600, 700)), [cv2.IMWRITE_WEBP_QUALITY, 88])
        cv2.imwrite(f'{PUB}/maps/thumbs/{f}.jpg', pic('thumb', (640, 400)), jpg)
        cv2.imwrite(f'{ROOT}/docs/media/map-{n}.jpg', pic('readme', (1280, 720)), jpg)

if __name__ == '__main__': main(sys.argv[1:] or list(SCENES))
