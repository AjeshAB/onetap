"""Makes every gun's shots out of real ones (assets-src/audio/shots: who recorded what is in its License.txt), all of them in one
file (apps/client/public/audio/shots.mp3) with a list of what is where (apps/client/src/audio/shotTakes.ts).

Owner (2026-12-23), of the synthesised ones: "still arent very asmr-y / feel very toony". Of the KV-47 made this way: "I love them, you
can put them in the game for all guns (ofc they get their own version)". So the KV-47 here is that sample, and everything else goes
through the same steps:
  hit     cut 1.5 ms before the bang starts, some at another speed, so that no two shots in a row are the same
  colour  less mud, more crack. The KV-47's by hand; the others are brought towards it (recordings differ by 20 dB in places), each
          with its own lean (`lean`: more or less than the KV-47, in dB, at LEAN_HZ)
  body    what comes right behind the bang is pulled up to it (squash)
  short   then it goes quickly, the lows first, so that full auto stays clean
Nothing is made up: no tones, no noise. A suppressed shot is a real one too, over the same gun's own bang heard through a wall of steel.
Levels: `LEVEL` is how loud a shot is (`shotloud`): what the synthesised guns had, so the balance between guns (docs/design/ACOUSTICS.md)
is what it was.

Run from the repo root:  python scripts/gun-shots.py   (needs numpy, scipy, soundfile, ffmpeg). `--check` prints what came out,
`--wav <folder>` also writes every gun's takes there, one after the other.
"""
import math, os, subprocess, sys, tempfile
import numpy as np, soundfile as sf
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, fftconvolve, lfilter, resample_poly, sosfilt, sosfiltfilt

SRC, R = 'assets-src/audio/shots', 48000
OUT, TABLE = 'apps/client/public/audio/shots.mp3', 'apps/client/src/audio/shotTakes.ts'
rng = np.random.default_rng(5)
_files = {}


# ---- tools (everything is stereo: [samples, 2]) ------------------------------------------------------------------------
def load(path):
    if path not in _files:
        x, r = sf.read(path, always_2d=True)
        if r != R: x = resample_poly(x, R // math.gcd(R, r), r // math.gcd(R, r), axis=0)
        _files[path] = np.repeat(x, 2, 1) if x.shape[1] == 1 else x[:, :2]
    return _files[path]


def filt(x, hz, kind, order=2):
    return sosfiltfilt(butter(order, hz, kind, fs=R, output='sos'), x, axis=0)


def env(x, s):
    return np.sqrt(uniform_filter1d((x * x).mean(1), max(1, int(s * R)), mode='nearest') + 1e-14)


def rate(x, k):  # k > 1: higher and shorter
    if k == 1: return x
    up = resample_poly(x, 4, 1, axis=0)
    i = np.arange(int(len(x) / k)) * k * 4
    return np.stack([np.interp(i, np.arange(len(up)), up[:, c]) for c in (0, 1)], 1)


def follow(e, att, rel):
    a, b, out, p = math.exp(-1 / (att * R)), math.exp(-1 / (rel * R)), np.empty_like(e), e[0]
    for i, v in enumerate(e):
        k = a if v > p else b
        p = k * p + (1 - k) * v
        out[i] = p
    return out


def squash(x, thr, ratio, att, rel, most):  # brings the small sounds up to the big ones
    e = 20 * np.log10(follow(env(x, 0.001), att, rel) / np.abs(x).max() + 1e-9)
    return x * 10 ** (np.maximum(np.where(e > thr, (thr - e) * (1 - 1 / ratio), 0), -most) / 20)[:, None]


def ends(x, a, b):
    n, m, x = int(a * R), int(b * R), x.copy()
    x[:n] *= np.linspace(0, 1, n)[:, None]
    x[-m:] *= (np.cos(np.linspace(0, np.pi / 2, m)) ** 2)[:, None]
    return x


def shotloud(x):  # half how hard it hits (its loudest 40 ms), half how much of it there is (its loudest 0.4 s)
    return (loudness(x, 0.04) + loudness(x)) / 2


def loudness(x, w=0.4):  # K-weighted (BS.1770), the loudest `w` s, dB; both sides averaged
    e = 0
    f0, G, Q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    K = math.tan(math.pi * f0 / R); Vh = 10 ** (G / 20); Vb = Vh ** 0.4996667741545416; a0 = 1 + K / Q + K * K
    one = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0], [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]
    K = math.tan(math.pi * 38.13547087602444 / R); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K
    two = [1, -2, 1], [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]
    for c in (0, 1):
        y = lfilter(*two, lfilter(*one, np.pad(x[:, c], (0, int(w * R)))))
        e = e + y * y / 2
    s, n = np.cumsum(np.pad(e, (1, 0))), int(w * R)
    return 10 * math.log10((s[n:] - s[:-n]).max() / n + 1e-12)


# ---- colour ------------------------------------------------------------------------------------------------------------
LEAN_HZ = (60, 120, 250, 500, 1000, 2000, 4000, 8000, 14000)
GRID = np.geomspace(45, 16000, 60)


def colour(x, secs=0.2):  # its spectrum over the first `secs`, an octave at a time, dB, on GRID
    n = int(secs * R)
    P = (np.abs(np.fft.rfft(x[:n] * np.hanning(2 * n)[n:, None], 1 << 16, axis=0)) ** 2).mean(1)
    f = np.fft.rfftfreq(1 << 16, 1 / R)
    d = np.array([10 * np.log10(P[(f > g / 1.35) & (f < g * 1.35)].mean() + 1e-15) for g in GRID])
    return d - d[(GRID > 300) & (GRID < 5000)].mean()


def bend(x, db):  # an EQ curve (dB on GRID), minimum phase: nothing sounds before the bang
    N = 1 << 14
    f = np.maximum(np.fft.rfftfreq(N, 1 / R), 1)
    H = np.interp(np.log(f), np.log(GRID), db) * math.log(10) / 20
    c = np.fft.irfft(H, N)
    c[1:N // 2] *= 2; c[N // 2 + 1:] = 0
    h = np.fft.irfft(np.exp(np.fft.rfft(c, N)), N)[:4096]
    h[-1024:] *= np.linspace(1, 0, 1024)
    return np.stack([fftconvolve(x[:, k], h)[:len(x)] for k in (0, 1)], 1)


def widen(x, much):  # a recording with one channel: what comes behind the bang is off to the sides, as it would be outdoors
    n = int(0.045 * R)
    m = x.mean(1)
    side = 0
    for t in np.sort(rng.uniform(0.004, 0.045, 18)):
        o = int(t * R)
        side = side + rng.choice([-1, 1]) * math.exp(-t / 0.03) * np.pad(m, (o, 0))[:len(m)]
    side = filt(np.stack([side, side], 1), 260, 'high', 1)[:, 0]
    k = much * math.sqrt((m[:n * 4] ** 2).mean() / ((side[:n * 4] ** 2).mean() + 1e-12))
    return np.stack([m + side * k, m - side * k], 1)


# ---- one shot ----------------------------------------------------------------------------------------------------------
def cut(src, hit, k, secs, until=None):
    """From just before the bang at `hit` s. until: the next thing in the recording is this long after it: fade out before."""
    x = load(f'{SRC}/{src}.ogg')
    a = max(0, int((hit - 0.006) * R))
    x = x[a:a + int((secs * k + 0.3) * R)]
    e = env(x[:int(0.05 * R)], 0.0008)
    on = max(0, int(np.argmax(e > e.max() * 0.2)) - int(0.0015 * R))
    x = x[on:]
    if until:
        n, m = int(until * R), int(until * 0.45 * R)
        x = x[:n].copy(); x[-m:] *= (np.cos(np.linspace(0, np.pi / 2, m)) ** 2)[:, None]
    x = rate(x, k)[:int(secs * R)]
    return np.pad(x, ((0, int(secs * R) - len(x)), (0, 0)))


def finish(x, rest, low, side=0.5, drive=1.7, fall=0.5, fade=0.2, body=(-15, 2.6, 11)):
    """rest: (how long it's all there, how much stays, how fast it goes); low: the same under 170 Hz (how long, how fast), s."""
    x = x / np.abs(x).max()
    x = squash(x, body[0], body[1], 0.004, 0.11, body[2])
    t = np.arange(len(x)) / R
    lo = filt(x, 170, 'low')
    hold, stays, off = rest
    x = (x - lo) * np.where(t < hold, 1, stays + (1 - stays) * np.exp(-(t - hold) / off))[:, None] * np.exp(-t / fall)[:, None]
    x = x + lo * np.where(t < low[0], 1, np.exp(-(t - low[0]) / low[1]))[:, None]
    mid = x.mean(1, keepdims=True)
    x = mid + side * (x - mid)
    x /= np.abs(x).max()
    return ends(np.tanh(drive * x) / math.tanh(drive), 0.0004, fade)


def crack(x):  # the KV-47's colour, by hand: less mud, more crack
    x = sosfilt(butter(4, 42, 'high', fs=R, output='sos'), x, axis=0)
    return x - 0.35 * filt(x, (220, 480), 'bandpass', 1) + 0.75 * filt(x, (1800, 6500), 'bandpass', 1) + 0.5 * filt(x, 6500, 'high', 1)


guns, KV = {}, None


def gun(name, hits, secs, rest, low, lean=None, much=0.75, most=11, behind=None, **more):
    """hits: (recording, where its bang is, speed[, the next one after how long]). lean None: coloured by hand (the KV-47).
    behind: what a bang recorded too close has no body without: another one like it (recording, bangs, speed, how much of it)."""
    global KV
    out = []
    cuts = [cut(h[0], h[1], h[2], secs, h[3] if len(h) > 3 else None) for h in hits]
    for h, x in zip(hits, cuts):
        if lean is None: x = crack(x)
        else:
            if behind:
                b = cut(behind[0], behind[1][len(out) % len(behind[1])], behind[2], secs)
                x = x / np.abs(x).max() + behind[3] * b / np.abs(b).max()
            x = sosfilt(butter(4, 38, 'high', fs=R, output='sos'), x, axis=0)
            want = KV + 1.5 * np.interp(np.log(GRID), np.log(LEAN_HZ), lean)
            x = bend(x, np.clip((want - colour(x)) * much, -most, most))
            if np.abs(x[:, 0] - x[:, 1]).max() < 1e-6: x = widen(x, 0.5)
        out.append(finish(x, rest, low, **more))
    if lean is None: KV = np.mean([colour(crack(c)) for c in cuts], 0)
    guns[name] = out


SAIGA, AR, SCAR, BMG, R65, G20, FOUR, HUNT = 'saiga', 'ar15', 'scar', 'bmg50', 'rifle_65', 'shotgun_20', 'shotgun_four', 'hunting_rifle'
CLOSE, PS90, RANGE, P9, R38, EAGLE, SIX, QUIET = 'pistol_close', 'ps90', 'pistol_9mm_range', 'pistol_9mm', 'revolver_38', 'desert_eagle', 'revolver', 'silenced_rifle'
# ---- rifles ------------------------------------------------------------------------------------------------------------
# KV-47: a Saiga, the AK in its own calibre. The owner's sample
gun('kv47', [(SAIGA, 0.089, 1), (SAIGA, 4.348, 1), (SAIGA, 9.759, 1), (SAIGA, 4.348, 0.965), (SAIGA, 0.089, 1.03)], 1.05, (0.07, 0.12, 0.13), (0.06, 0.06))
# R4: an AR-15; tighter, higher, gone sooner
gun('r4', [(AR, 0.078, 1), (AR, 0.078, 1.05), (AR, 0.078, 0.96), (AR, 0.078, 1.02)], 0.95, (0.04, 0.09, 0.07), (0.045, 0.045), lean=(-3, -2, -1, 0, 0.5, 1.5, 1.5, 1, 0))
# BX: a SCAR indoors, a little quicker; hollow, a bullpup's, close to the ear
gun('bx', [(SCAR, 0.647, 1.06), (SCAR, 5.968, 1.06), (SCAR, 8.012, 1.06), (SCAR, 8.012, 1.1)], 0.95, (0.03, 0.08, 0.065), (0.04, 0.04), lean=(-1, 0, 1.5, 1.5, 0.5, 0, -0.5, -1, -1), most=12)
# ---- snipers -----------------------------------------------------------------------------------------------------------
gun('sparrow', [(R65, 0.587, 1), (R65, 0.587, 1.04), (R65, 0.587, 0.965)], 1.7, (0.09, 0.3, 0.2), (0.07, 0.07), lean=(-1, -0.5, 0, 0, 1, 1.5, 1, 0, -1), fall=0.6, fade=0.5)
# ---- shotguns ----------------------------------------------------------------------------------------------------------
gun('breacher', [(G20, 0.057, 0.88), (G20, 0.057, 0.92), (G20, 0.057, 0.85)], 1.3, (0.07, 0.14, 0.13), (0.075, 0.065), lean=(3, 3, 2, 1, 0, -1, -2, -3, -3), fade=0.35)
gun('auto12', [(FOUR, 0.245, 1, 0.54), (FOUR, 0.797, 1, 0.56), (FOUR, 1.371, 1, 0.46), (FOUR, 1.842, 1)], 0.9, (0.07, 0.2, 0.13), (0.065, 0.06), lean=(2, 2, 1, 0.5, 0, 0, -1, -1.5, -2))
# ---- SMGs --------------------------------------------------------------------------------------------------------------
gun('buzz5', [(CLOSE, 0.283, 1), (CLOSE, 3.54, 1), (CLOSE, 10.106, 1), (CLOSE, 14.79, 1), (CLOSE, 18.692, 1)], 0.75, (0.045, 0.12, 0.075), (0.04, 0.035), lean=(-5, -4, -1, 0.5, 1.5, 1.5, 1, 0, -1), fall=0.35, behind=(RANGE, (3.724, 5.591, 0.806), 1.05, 0.42))
gun('hornet', [(PS90, 0.464, 1), (PS90, 0.34, 1, 0.122), (PS90, 0.464, 1.06), (PS90, 0.34, 1.05, 0.122)], 0.65, (0.035, 0.1, 0.055), (0.03, 0.03), lean=(-7, -6, -3, -0.5, 1, 1.5, 2.5, 2.5, 1.5), fall=0.35)
# ---- pistols -----------------------------------------------------------------------------------------------------------
gun('service', [(RANGE, 0.806, 1), (RANGE, 3.724, 1), (RANGE, 5.591, 1), (RANGE, 8.189, 1), (RANGE, 9.393, 1)], 0.8, (0.05, 0.12, 0.09), (0.045, 0.04), lean=(-4, -3, -1, 0.5, 1.5, 1, 1, 0.5, 0), fall=0.4)
gun('twins', [(CLOSE, 6.929, 1.08), (CLOSE, 12.644, 1.08), (CLOSE, 16.692, 1.08), (CLOSE, 22.222, 1.08)], 0.7, (0.04, 0.12, 0.07), (0.035, 0.035), lean=(-6, -5, -2, 0, 1, 1.5, 2, 1.5, 0.5), fall=0.35, behind=(RANGE, (8.189, 9.393), 1.12, 0.34))
gun('g18', [(P9, 0.124, 1.06), (P9, 0.124, 1.1), (P9, 0.124, 1.03), (P9, 0.124, 1.08)], 0.65, (0.04, 0.12, 0.07), (0.035, 0.03), lean=(-6, -6, -2, 0, 0.5, 1, 2.5, 2.5, 1), fall=0.35)
gun('whisper', [(R38, 0.502, 0.97), (R38, 2.386, 0.97), (R38, 0.502, 0.93), (R38, 2.386, 0.94)], 0.8, (0.035, 0.11, 0.075), (0.05, 0.045), lean=(-1, 0, 1.5, 2, 1, 0, -1, -2, -2), most=14, fall=0.4)
gun('handcannon', [(EAGLE, 1.062, 1), (EAGLE, 1.062, 0.96), (EAGLE, 1.062, 1.04)], 1.15, (0.045, 0.12, 0.105), (0.065, 0.06), lean=(3, 3, 2, 0.5, 0, 0, 0, -1, -1), most=12, fade=0.3)
gun('sixer', [(SIX, 1.004, 1), (SIX, 1.946, 1), (SIX, 2.96, 1), (SIX, 3.922, 1), (SIX, 4.954, 1), (SIX, 5.996, 1)], 0.85, (0.075, 0.2, 0.13), (0.06, 0.05), lean=(0, 0.5, 1, 0, 0.5, 1, 0.5, 0, -1))


# ---- the Longbow -------------------------------------------------------------------------------------------------------
# The cannon. Owner: "people should hear it and be scared"; "a big boom and then a wind down"; then, of the first one made of recordings:
# "it needs a louder bang and a rumble, real, make everyone fear it, a distinct sound of death". Three real rifles at once: a .50's crack; a big
# hunting rifle up close, slowed down, coming in right behind it as the blow; and the same two slower still, rolling away like thunder
def longbow(k, hit):
    n = int(3.6 * R)
    t = np.arange(n) / R
    fit = lambda x: np.pad(x, ((0, n - len(x)), (0, 0)))
    x = sosfilt(butter(4, 30, 'high', fs=R, output='sos'), fit(cut(BMG, 0.017, 0.86 * k, 0.45)), axis=0)
    x = bend(x, np.clip((KV + np.interp(np.log(GRID), np.log(LEAN_HZ), (6, 5, 3, 2, 1, 0.5, 0, -1, -3)) - colour(x)) * 0.8, -11, 11))
    if np.abs(x[:, 0] - x[:, 1]).max() < 1e-6: x = widen(x, 0.4)
    x = squash(x / np.abs(x).max(), -11, 2.2, 0.01, 0.12, 6) * np.where(t < 0.04, 1, np.exp(-(t - 0.04) / 0.08))[:, None]
    blow = fit(cut(HUNT, hit, 0.6 * k, 1.0, 0.6))
    blow = filt(filt(blow, 34, 'high'), 1500, 'low', 1) + 0.9 * filt(blow, (45, 170), 'bandpass')
    blow = blow / np.abs(blow).max() * (np.minimum(1, t / 0.006) * np.where(t < 0.09, 1, np.exp(-(t - 0.09) / 0.12)))[:, None]
    blow = np.tanh(1.6 * blow)
    near, far = fit(cut(HUNT, hit, 0.34 * k, 1.75, 0.6)), cut(R65, 0.587, 0.42 * k, 3.6)
    near, far = near / env(near, 0.3)[:, None], far / env(far, 0.3)[:, None]  # (how it falls is ours; how it shudders is theirs)
    w = np.clip((t - 0.7) / 0.7, 0, 1)[:, None]
    roll = near * np.sqrt(1 - w) + far * np.sqrt(w)
    rumble = 0
    for a, b, much, tau in ((34, 85, 1.0, 0.85), (85, 280, 1.0, 0.8), (280, 750, 0.5, 0.36), (750, 2400, 0.22, 0.16)):  # the higher, the sooner it's gone
        y = filt(roll, (a, b), 'bandpass')
        rumble = rumble + much * y / np.sqrt((y[:R] ** 2).mean()) * np.exp(-t / tau)[:, None]
    rumble *= np.minimum(1, np.maximum(0, t - 0.03) / 0.14)[:, None]
    x = 1.0 * x + 0.62 * blow + RUMBLE * rumble / env(rumble, 0.1).max()
    mid = x.mean(1, keepdims=True)
    x = mid + 0.7 * (x - mid)
    x /= np.abs(x).max()
    return ends(np.tanh(2.1 * x) / math.tanh(2.1), 0.0004, 0.9)


RUMBLE = 0.16
guns['longbow'] = [longbow(1, 1.196), longbow(0.97, 3.402), longbow(1.03, 1.196)]


# ---- suppressed --------------------------------------------------------------------------------------------------------
# The gas getting out of a real one (a rifle with a can on, close by), and the gun's own bang behind it, dull and short
def quiet(name, k, own, dull, secs=0.42, air=0):
    out = []
    for i, (hit, until) in enumerate(((1.014, None), (5.994, 0.095), (3.024, 0.11), (8.002, 0.095))):
        x = cut(QUIET, hit, k * (1, 1.02, 0.98, 1.03)[i], secs, until)
        x = sosfilt(butter(2, 70, 'high', fs=R, output='sos'), x, axis=0)
        want = np.interp(np.log(GRID), np.log(LEAN_HZ), (-9, -1, 3, 4, 3, 1, -3 + air, -9 + air, -16 + air))
        x = bend(x, np.clip((want - colour(x, 0.06)) * 0.75, -10, 10))
        if np.abs(x[:, 0] - x[:, 1]).max() < 1e-4: x = widen(x, 0.35)
        x = squash(x / np.abs(x).max(), -20, 2.2, 0.003, 0.08, 9)
        x /= np.abs(x).max()
        t = np.arange(len(x)) / R
        b = guns[name][i % len(guns[name])][:len(x)]
        b = filt(np.pad(b, ((0, len(x) - len(b)), (0, 0))), dull, 'low', 1)
        b = b * np.exp(-t / 0.07)[:, None]
        x = x * np.where(t < 0.03, 1, np.exp(-(t - 0.03) / 0.075))[:, None] + own * b / np.abs(b).max()
        x /= np.abs(x).max()
        out.append(ends(np.tanh(1.2 * x) / math.tanh(1.2), 0.0006, 0.12))
    guns[name + '_quiet'] = out


quiet('kv47', 0.86, 0.5, 700)
quiet('r4', 1.0, 0.42, 850)
quiet('bx', 0.93, 0.46, 780)
quiet('buzz5', 1.12, 0.36, 800, 0.36, 1)
quiet('hornet', 1.24, 0.3, 950, 0.34, 2)
quiet('service', 1.08, 0.34, 850, 0.36, 1)
quiet('whisper', 0.94, 0.42, 700, 0.38, -1)
quiet('g18', 1.2, 0.3, 950, 0.34, 1.5)

# ---- the big ones: the dug-in machine guns and the helicopter's door gun (Zombies) ---------------------------------------
# Owner (2026-12-23): "machine gun and helicopter deserves its heavy ammo fire". One real round for the bang, a far bigger gun's under it for
# the weight, and behind them the end of a real burst rolling away. The rounds come ten a second: the game lets each one's roll go when the
# next one fires (GunShots), so only the last is heard to the end
def heavy(name, rounds, under, roll, secs, lean, hold, most=11, side=0.6, drive=2.0):
    """rounds: (recording, where its bang is, speed, the next one after how long). under: (recording, bangs, speed, how much, dull above, how
    fast it goes). roll: (recording, where, speed, how much, how fast it goes), from the middle of an echo on. hold: how long the bang is all there."""
    n = int(secs * R)
    t = np.arange(n) / R
    fit = lambda x: np.pad(x[:n], ((0, max(0, n - len(x))), (0, 0)))
    out = []
    for i, (src, hit, k, until) in enumerate(rounds):
        x = sosfilt(butter(4, 34, 'high', fs=R, output='sos'), fit(cut(src, hit, k, 0.3, until)), axis=0)
        want = KV + np.interp(np.log(GRID), np.log(LEAN_HZ), lean)
        x = bend(x, np.clip((want - colour(x, 0.1)) * 0.8, -most, most))
        if np.abs(x[:, 0] - x[:, 1]).max() < 1e-3: x = widen(x, 0.45)
        x = squash(x / np.abs(x).max(), -13, 2.2, 0.004, 0.09, 8)
        x = x / np.abs(x).max() * np.where(t < hold, 1, np.exp(-(t - hold) / 0.05))[:, None]
        u, bangs, uk, much, dull, goes = under
        b = fit(cut(u, bangs[i % len(bangs)], uk * k, 0.45, 0.27))
        b = filt(filt(b, 36, 'high'), dull, 'low', 1)
        b = np.tanh(1.5 * b / np.abs(b).max()) * (np.minimum(1, t / 0.002) * np.where(t < 0.05, 1, np.exp(-(t - 0.05) / goes)))[:, None]
        e, at, ek, loud, off = roll
        y = rate(load(f'{SRC}/{e}.ogg')[int(at[i % len(at)] * R):], ek * k)
        y = fit(filt(y, 45, 'high'))
        y = y / env(y, 0.25)[:, None]  # (how it falls is ours; how it shudders is theirs)
        y = y / np.sqrt((y[:n // 2] ** 2).mean()) * (np.minimum(1, t / 0.09) * np.exp(-t / off) * np.sin(np.pi / 2 * np.clip((secs - t) / 0.8, 0, 1)) ** 2)[:, None]
        x = x + much * b + loud * y
        mid = x.mean(1, keepdims=True)
        x = mid + side * (x - mid)
        x /= np.abs(x).max()
        out.append(ends(np.tanh(drive * x) / math.tanh(drive), 0.0004, 0.3))
    guns[name] = out


MG, M2, BUSH = 'machine_gun', 'bmg50_bursts', 'autocannon'
heavy('mg', [(MG, 2.015, 0.94, 0.116), (MG, 3.219, 0.95, 0.097), (MG, 3.788, 0.93, 0.103), (MG, 4.758, 0.94, 0.105), (MG, 6.088, 0.95, 0.103)],
      (BUSH, (0.281, 0.556, 0.005), 1.0, 0.75, 900, 0.045), (M2, (1.86, 0.62, 3.36), 0.9, 0.05, 0.3), 1.2, (3, 4, 3, 1.5, 0.5, 2, 4, 4, 3), 0.045)
heavy('door', [(M2, 1.269, 0.9, 0.114), (M2, 1.385, 0.92, 0.109), (M2, 1.61, 0.89, 0.13), (M2, 2.856, 0.9, 0.109), (M2, 3.106, 0.91, 0.13)],
      (BUSH, (0.556, 0.281, 0.005), 0.8, 0.85, 650, 0.07), (M2, (1.86, 0.62, 3.36), 0.7, 0.085, 0.45), 1.7, (4, 4, 3.5, 3, 1.5, 3, 5, 4, 0), 0.055, most=14, side=0.7)

# ---- how loud ----------------------------------------------------------------------------------------------------------
LEVEL = {
    'kv47': -19.2, 'r4': -18.7, 'bx': -18.8, 'longbow': -8, 'sparrow': -19, 'breacher': -17.4, 'auto12': -17.2, 'buzz5': -19.3, 'hornet': -19.6,
    'service': -20.1, 'twins': -21.4, 'whisper': -19.5, 'g18': -20.2, 'handcannon': -18.4, 'sixer': -16.4,
    'mg': -15.5, 'door': -14.5,
}
SOFT = -30.6  # every gun with a suppressor on (owner: "make sure all suppressed guns are roughly the same volume")

# ---- all into one file -------------------------------------------------------------------------------------------------
GAP, HEAD = 0.06, 0.3
parts, at, rows, made = [np.zeros((int(HEAD * R), 2))], HEAD, {}, {}
parts[0][int(0.1 * R)] = 0.9  # a click at 0.1 s: where this browser's decoder put it says by how much it shifted the rest
for name, xs in guns.items():
    L = [shotloud(x) for x in xs]
    xs = [x * 10 ** ((np.mean(L) - l) / 20) for x, l in zip(xs, L)]  # every take as loud as the others
    top = 0.93 / max(np.abs(x).max() for x in xs)
    level = 10 ** (((SOFT if name.endswith('_quiet') else LEVEL[name]) - np.mean(L)) / 20)
    made[name] = [x * level for x in xs]
    rows[name] = level / top, []
    for x in xs:
        rows[name][1].append((round(at, 4), round(len(x) / R, 3)))
        parts += [x * top, np.zeros((int(GAP * R), 2))]
        at += (len(x) + int(GAP * R)) / R
all_ = np.concatenate(parts)
with tempfile.TemporaryDirectory() as d:
    sf.write(f'{d}/a.wav', all_, R)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', f'{d}/a.wav', '-codec:a', 'libmp3lame', '-b:a', '192k', OUT], check=True)
with open(TABLE, 'w', encoding='utf8', newline='\n') as f:
    f.write('// Made by scripts/gun-shots.py: what is where in /audio/shots.mp3.\n')
    f.write('/** Every gun: how loud, and its takes: [from, how long] (s). `<gun>_quiet`: with a suppressor on. */\n')
    f.write('export const SHOT_TAKES: Record<string, { level: number; takes: readonly (readonly [number, number])[] }> = {\n')
    for n, (level, r) in rows.items(): f.write(f'  {n}: {{ level: {level:.3f}, takes: [{", ".join(f"[{a:g}, {b:g}]" for a, b in r)}] }},\n')
    f.write('};\n')
print(sum(len(r) for _, r in rows.values()), 'takes,', round(at, 1), 's,', os.path.getsize(OUT) // 1024, 'KB')
if '--wav' in sys.argv:
    to = sys.argv[sys.argv.index('--wav') + 1]
    os.makedirs(to, exist_ok=True)
    for n, xs in made.items(): sf.write(f'{to}/{n}.wav', np.concatenate([np.pad(x, ((int(0.25 * R), 0), (0, 0))) for x in xs]) * 2, R, subtype='FLOAT')
if '--check' in sys.argv:
    print('gun              0.4 s   40 ms  peak  -10 -20 -30 dB after (ms)   60  120  250  500   1k   2k   4k   8k  14k (dB)')
    for n, xs in made.items():
        x = xs[0]
        e = 20 * np.log10(env(x, 0.01)); p = int(e.argmax())
        off = [int((np.where(e[p:] > e[p] - d)[0][-1]) / R * 1000) for d in (10, 20, 30)]
        c = np.interp(np.log(LEAN_HZ), np.log(GRID), colour(np.pad(x, ((0, R // 4), (0, 0)))))
        print(f'{n:15s} {np.mean([loudness(y) for y in xs]):6.1f}  {np.mean([loudness(y, 0.04) for y in xs]):6.1f}  {max(np.abs(y).max() for y in xs):.2f}  {off[0]:4d}{off[1]:4d}{off[2]:4d}                {" ".join(f"{v:4.0f}" for v in c)}')
