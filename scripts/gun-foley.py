"""Makes the sounds of hands on guns and knives out of CC0 recordings (assets-src/audio/guns, see License.txt there), all of
them into one file (apps/client/public/audio/guns.mp3) with a list of what is where (apps/client/src/audio/gunTakes.ts).

Names go <set>_<what the hands do>, or just what they do when every gun makes the same sound (GunFoley.ts puts them together).

Owner (2026-12-22): no "amethyst like" sounds on anything, "gun reload asmr vibe". What rang like glass were the metal
clinks underneath everything (Kenney's impactMetal_light: single tones at 3 to 6 kHz that sing for a quarter of a second).
So here every take is a real gun's own mechanism, close to the microphone, and:
  dry      single tones that sing on are pressed down to what is around them, and whatever dies away slowly dies faster
  a thock  a short, low, damped knock right under the part that hits: the weight a small microphone loses (made up, per gun)
  warm     a little off the very top, so it is crisp and never sharp
A take can start before its hit (the magazine sliding up before it seats): `lead` says by how much, and the game starts it
that much early, so that the hit lands on the frame where the animation has it.

Run from the repo root:  python scripts/gun-foley.py   (needs numpy, scipy, soundfile, ffmpeg). `--check` prints how long each
take rings above 2 kHz next to the clinks it replaced.
"""
import os, subprocess, sys, tempfile
import numpy as np, soundfile as sf
from scipy.ndimage import maximum_filter1d, median_filter, uniform_filter1d
from scipy.signal import butter, fftconvolve, istft, lfilter, resample_poly, sosfiltfilt, stft

SRC, OUT, TABLE, R = 'assets-src/audio/guns', 'apps/client/public/audio/guns.mp3', 'apps/client/src/audio/gunTakes.ts', 44100
rng = np.random.default_rng(12)
_files = {}


def load(name):
    if name not in _files:
        x, r = sf.read(f'{SRC}/{name}.mp3')
        x = x.mean(1) if x.ndim > 1 else x
        x = resample_poly(x, R, r) if r != R else x
        _files[name] = x / np.abs(x).max()
    return _files[name]


def filt(x, hz, kind, order=2):
    return sosfiltfilt(butter(order, hz, kind, fs=R, output='sos'), x)


def env(x, s=0.002):
    return np.sqrt(uniform_filter1d(x * x, max(1, int(R * s)), mode='constant') + 1e-12)


def release(e, tau):  # follows it up at once, and down no faster than this
    k, out, p = np.exp(-1 / (tau * R)), np.empty_like(e), 0.0
    for i, v in enumerate(e):
        p = v if v > p * k else p * k
        out[i] = p
    return out


def pitched(x, k):  # k > 1: higher and shorter
    if k == 1: return x
    n = int(len(x) / k)
    return np.interp(np.arange(n) * k, np.arange(len(x)), x)


def deaden(x, tones=6.0, snap=1.0):
    """No singing: a tone standing out of its surroundings (by more than `tones` dB) comes down to them; then the tail of
    every hit is shortened (`snap`: how much), the highs more than the lows."""
    f, t, Z = stft(np.pad(x, 1024), R, nperseg=512, noverlap=384)
    A = np.abs(Z) + 1e-9
    around = median_filter(A, size=(15, 1), mode='nearest') * 10 ** (tones / 20)
    k = np.where(f[:, None] > 700, np.minimum(1, around / A), 1)
    _, y = istft(Z * k, R, nperseg=512, noverlap=384)
    y = y[1024:1024 + len(x)]
    y = np.pad(y, (0, len(x) - len(y)))
    hi = filt(y, 2200, 'high')
    lo = y - hi
    for part, fast, slow, much in ((hi, 0.008, 0.05, 0.8 * snap), (lo, 0.014, 0.08, 0.6 * snap)):
        e = env(part, 0.0015)
        part *= uniform_filter1d((release(e, fast) / release(e, slow)) ** much, int(R * 0.001))
    return lo + hi


def thock(hz, secs, n):
    """The knock: three damped modes of something solid and a dab of dull noise."""
    t = np.arange(n) / R
    x = np.zeros(n)
    for k, a, d in ((1, 1, 1), (1.83, 0.5, 0.6), (3.1, 0.28, 0.32)):
        f = hz * k * (1 + 0.35 * np.exp(-t / 0.004))
        x += a * np.sin(2 * np.pi * np.cumsum(f) / R) * np.exp(-t / (secs * d))
    x += 0.5 * filt(rng.standard_normal(n), 900, 'low') * np.exp(-t / 0.006)
    x[:44] *= np.linspace(0, 1, 44)
    return x / np.abs(x).max()


def loud(x):  # the loudest 40 ms of it, as an ear has it
    y = lfilter([1, -0.86], 1, filt(x, 9000, 'low', 1))
    return float(env(y, 0.04).max())


takes, table = [], {}


def take(name, src, a, b, hit=None, level=1.0, rate=1.0, knock=None, warm=6500, snap=1.0, plus=(), tones=6.0, low=70, keep=None):
    """`src` from a to b (s); hit: where in the recording the part lands (found exactly nearby). knock: (Hz, s, how much of it).
    plus: more pieces (source, a, b, when after the hit, gain, rate). keep: cut everything `keep` s after the hit."""
    x = load(src)[int(a * R):int(b * R)].copy()
    x = pitched(x, rate)
    e = env(x, 0.003)
    if hit is None: at = int(e.argmax())
    else:
        m = int((hit - a) / rate * R); w = int(0.03 * R)
        at = max(0, m - w) + int(e[max(0, m - w):m + w].argmax())
    # (a hit starts where it starts, not at its loudest)
    while at > 0 and e[at] > 0.3 * e[int(max(0, at - 1)):at + 400].max(): at -= 1
    x = deaden(filt(x, low, 'high'), tones, snap)
    x /= np.abs(x).max()
    for s, pa, pb, when, g, r in plus:
        y = deaden(filt(pitched(load(s)[int(pa * R):int(pb * R)], r), low, 'high'), tones, snap)
        i = at + int(when * R)
        if i < 0: y, i = y[-i:], 0
        if i + len(y) > len(x): x = np.pad(x, (0, i + len(y) - len(x)))
        n = min(200, len(y)); y[:n] *= np.linspace(0, 1, n); y[-n:] *= np.linspace(1, 0, n)
        x[i:i + len(y)] += y * g / np.abs(y).max()
    if warm:
        x = 0.35 * x + 0.65 * filt(x, warm, 'low', 1)
    if knock:
        hz, secs, much = knock
        n = int(secs * 7 * R)
        if at + n > len(x): x = np.pad(x, (0, at + n - len(x)))
        x[at:at + n] += thock(hz, secs, n) * much * np.abs(x).max()
    if keep: x = x[:at + int(keep * R)]
    n, m = min(int(0.004 * R), at + 1), min(int(0.03 * R), len(x) // 3)
    x[:n] *= np.linspace(0, 1, n)
    x[-m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    x *= 0.07 * level / loud(x)
    x = np.tanh(x / 0.92) * 0.92  # (a hard hit is rounded off, never clipped)
    table.setdefault(name, []).append((len(x) / R, at / R))
    takes.append((name, x))


def put(name, level, knock, cuts, **more):
    for c in cuts:
        src, a, b = c[:3]
        o = dict(more)
        if len(c) > 3 and c[3]: o['hit'] = c[3]
        if len(c) > 4: o.update(c[4])
        take(name, src, a, b, level=level, knock=knock, **o)


# ---- rifles ----------------------------------------------------------------------------------------------------------
AK, RPK, M16, AR, ARMAG = 'ak47', 'rpk_charge', 'm16', 'ar15', 'ar15_magazine'
# KV-47: stamped steel, the magazine rocked in
put('ak_magout', 0.75, (150, 0.022, 0.55), [(AK, 0.17, 0.40, 0.29), (AK, 0.05, 0.33, 0.295, {'rate': 0.94})])
put('ak_magin', 1.0, (118, 0.03, 0.95), [(AK, 0.84, 1.24, 1.11), (AK, 0.93, 1.24, 1.11, {'rate': 0.94})])
put('ak_back', 0.85, (150, 0.02, 0.5), [(RPK, 0.17, 0.315, 0.232), (RPK, 0.17, 0.315, 0.232, {'rate': 0.94})])
put('ak_home', 1.1, (112, 0.03, 0.9), [(RPK, 0.315, 0.52, 0.378), (RPK, 0.32, 0.52, 0.378, {'rate': 0.93})])
# R4: the bolt let go off its catch, by a palm
put('ar_magout', 0.85, (175, 0.02, 0.5), [(M16, 0.42, 0.72, 0.575), (ARMAG, 0.98, 1.3, 1.1), (ARMAG, 1.36, 1.56, 1.4)])
put('ar_magin', 0.95, (140, 0.028, 0.85), [(M16, 2.36, 2.78, 2.62), (ARMAG, 6.8, 7.15, 6.95), (ARMAG, 5.4, 5.7, 5.54)])
put('ar_back', 0.8, (170, 0.02, 0.45), [(M16, 4.12, 4.5, 4.32), (AR, 2.2, 2.45, 2.28)])
put('ar_home', 1.25, (132, 0.028, 0.85), [(M16, 3.11, 3.34, 3.135), (AR, 1.53, 1.78, 1.57), (AR, 2.84, 3.08, 2.88)])
# BX: the same trade, a bullpup's: closer to the ear, hollow
put('bx_magout', 0.75, (190, 0.024, 0.6), [('rifle_reload', 0.02, 0.34, 0.125), ('rifle_reload', 0.03, 0.3, 0.125, {'rate': 1.07})])
put('bx_magin', 1.0, (150, 0.032, 0.9), [('rifle_reload', 0.57, 0.93, 0.76), ('rifle_reload', 0.6, 0.93, 0.76, {'rate': 0.94})])
put('bx_back', 1.05, (180, 0.02, 0.5), [('rifle_reload', 1.34, 1.56, 1.45), ('rifle_reload', 1.36, 1.56, 1.45, {'rate': 0.95})])
put('bx_home', 1.35, (140, 0.03, 0.85), [('rifle_reload', 1.64, 1.86, 1.715), ('rifle_reload', 1.65, 1.86, 1.715, {'rate': 0.95})])
# ---- SMGs ------------------------------------------------------------------------------------------------------------
UZI = 'uzi'
put('smg_magout', 0.9, (210, 0.018, 0.45), [(UZI, 0.2, 0.5, 0.39), (UZI, 0.02, 0.2, 0.1)])
put('smg_magin', 0.95, (165, 0.026, 0.8), [(UZI, 1.78, 2.22, 2.06), (UZI, 1.84, 2.22, 2.06, {'rate': 1.05})])
put('smg_back', 1.0, (200, 0.018, 0.45), [(UZI, 3.0, 3.24, 3.145), (UZI, 3.04, 3.24, 3.145, {'rate': 1.05})])
put('smg_home', 1.2, (160, 0.026, 0.8), [(UZI, 3.4, 3.72, 3.525), (UZI, 3.41, 3.72, 3.525, {'rate': 1.05})])
# Hornet: a long clear magazine laid along the top and pressed down till it snaps in; plastic, so everything a little higher
put('p90_magout', 0.7, (260, 0.018, 0.5), [('glock_magazine', 3.46, 3.7, 3.53, {'rate': 0.92}), ('glock_magazine', 0.22, 0.45, 0.295, {'rate': 0.88})])
put('p90_magin', 0.95, (205, 0.026, 0.85), [('glock_magazine', 1.76, 2.14, 2.0, {'rate': 0.9}), ('glock_magazine', 4.72, 5.0, 4.87, {'rate': 0.86})])
put('p90_back', 0.95, (240, 0.018, 0.4), [(UZI, 3.0, 3.24, 3.145, {'rate': 1.25}), (UZI, 3.05, 3.24, 3.145, {'rate': 1.32})])
put('p90_home', 1.05, (190, 0.024, 0.75), [(UZI, 3.42, 3.7, 3.525, {'rate': 1.25}), (UZI, 3.42, 3.7, 3.525, {'rate': 1.32})])
# ---- pistols ---------------------------------------------------------------------------------------------------------
GLOCK, MAG, SLIDE = 'glock_magazine', 'pistol_magazine', 'pistol_slide'
put('pistol_magout', 0.8, (260, 0.016, 0.45), [(GLOCK, 0.26, 0.48, 0.295), (GLOCK, 3.49, 3.7, 3.53), (GLOCK, 6.38, 6.55, 6.42)])
put('pistol_magin', 0.9, (205, 0.022, 0.8), [(GLOCK, 1.76, 2.14, 2.0), (GLOCK, 4.76, 5.0, 4.87), (MAG, 8.06, 8.5, 8.3, {'keep': 0.16}), (MAG, 12.05, 12.55, 12.31, {'keep': 0.16})])
put('pistol_back', 0.95, (240, 0.016, 0.45), [(SLIDE, 2.18, 2.42, 2.25), (SLIDE, 3.7, 3.95, 3.83), (SLIDE, 0.1, 0.42, 0.26)])
put('pistol_home', 1.2, (190, 0.022, 0.75), [(SLIDE, 0.63, 0.9, 0.73), (SLIDE, 2.64, 2.95, 2.74), (SLIDE, 4.93, 5.2, 5.03)])
# Hand Cannon: the same parts, twice the steel
BIG = 'pistol_big'
put('deagle_magout', 0.8, (170, 0.024, 0.65), [(GLOCK, 3.49, 3.7, 3.53, {'rate': 0.8}), (GLOCK, 0.26, 0.48, 0.295, {'rate': 0.78})])
put('deagle_magin', 1.15, (125, 0.034, 1.0), [(BIG, 0.55, 0.8, 0.67, {'rate': 0.84}), (GLOCK, 1.8, 2.14, 2.0, {'rate': 0.78})])
put('deagle_back', 0.95, (150, 0.026, 0.65), [(BIG, 1.08, 1.24, 1.163, {'rate': 0.82}), (SLIDE, 3.7, 3.95, 3.83, {'rate': 0.76})])
put('deagle_home', 1.25, (108, 0.036, 1.05), [(BIG, 1.27, 1.43, 1.305, {'rate': 0.82}), (SLIDE, 4.93, 5.2, 5.03, {'rate': 0.74})])
# ---- the Sixer -------------------------------------------------------------------------------------------------------
REV, TURN, HAMMER = 'revolver_reload', 'cylinder_turn', 'revolver_hammer'
put('rev_open', 0.75, (220, 0.018, 0.5), [(REV, 5.28, 5.68, 5.42, {'keep': 0.2}), (REV, 1.2, 1.55, 1.42, {'keep': 0.14})])
put('rev_shut', 1.05, (150, 0.028, 0.9), [(REV, 5.94, 6.4, 6.19, {'keep': 0.16}), (REV, 7.86, 8.1, 7.9, {'keep': 0.16})])
put('rev_shell', 0.7, (300, 0.016, 0.7), [(REV, 2.2, 2.5, 2.28, {'keep': 0.1}), (REV, 3.96, 4.1, 4.0, {'keep': 0.1}), (REV, 4.12, 4.3, 4.18, {'keep': 0.1}), (REV, 2.34, 2.5, 2.4, {'keep': 0.1})])
put('rev_tick', 0.45, (420, 0.01, 0.4), [(TURN, t - 0.01, t + 0.07, t) for t in (0.664, 1.56, 2.462, 3.452, 4.41, 5.362)])
put('rev_catch', 0.75, (240, 0.018, 0.6), [(HAMMER, 0.1, 0.3, 0.225), (HAMMER, 1.21, 1.38, 1.31), (HAMMER, 2.23, 2.42, 2.36)])
# ---- shotguns --------------------------------------------------------------------------------------------------------
PUMP, TUBE = 'shotgun_pump', 'shotgun_shells'
put('pump_back', 1.0, (128, 0.032, 0.8), [(PUMP, 0.06, 0.36, 0.215), (PUMP, 1.5, 1.8, 1.635), (PUMP, 2.47, 2.7, 2.57)])
put('pump_home', 1.2, (102, 0.038, 1.0), [(PUMP, 0.41, 0.72, 0.525), (PUMP, 1.83, 2.15, 1.95), (PUMP, 2.72, 3.05, 2.82)])
put('shell', 0.85, (165, 0.026, 0.95), [(TUBE, t - 0.09, t + 0.13, t) for t in (1.25, 1.785, 2.322, 2.86, 3.39, 3.925, 4.458)])
put('auto_back', 0.9, (140, 0.026, 0.65), [(PUMP, 3.32, 3.52, 3.42, {'rate': 1.12}), (PUMP, 2.47, 2.7, 2.57, {'rate': 1.14})])
put('auto_home', 1.1, (112, 0.034, 0.95), [(TUBE, 4.84, 5.2, 5.03, {'rate': 0.9}), (PUMP, 2.76, 3.05, 2.82, {'rate': 1.12})])
# ---- snipers ---------------------------------------------------------------------------------------------------------
MOSIN, BROWN = 'mosin', 'browning_bolt'
put('bolt_open', 0.8, (150, 0.024, 0.6), [(MOSIN, 0.07, 0.3, 0.125), (MOSIN, 5.74, 5.95, 5.8), (MOSIN, 7.62, 7.85, 7.665)])
put('bolt_back', 0.95, (120, 0.03, 0.75), [(MOSIN, 0.38, 0.68, 0.49), (MOSIN, 6.04, 6.32, 6.13), (MOSIN, 7.91, 8.2, 8.0)])
put('bolt_home', 1.05, (108, 0.034, 0.9), [(MOSIN, 0.75, 1.05, 0.87), (MOSIN, 6.38, 6.68, 6.47), (MOSIN, 8.24, 8.52, 8.345)])
put('bolt_shut', 1.0, (125, 0.03, 0.85), [(MOSIN, 1.14, 1.36, 1.21), (MOSIN, 6.79, 7.0, 6.86), (MOSIN, 8.66, 8.88, 8.73)])
put('bolt_magout', 0.8, (130, 0.028, 0.7), [(M16, 0.42, 0.72, 0.575, {'rate': 0.84}), (ARMAG, 0.98, 1.3, 1.1, {'rate': 0.84})])
put('bolt_magin', 1.1, (102, 0.038, 1.0), [(M16, 2.4, 2.78, 2.62, {'rate': 0.82}), (ARMAG, 6.8, 7.15, 6.95, {'rate': 0.82})])
put('light_open', 0.65, (190, 0.02, 0.5), [(BROWN, 0.2, 0.32, 0.247), (BROWN, 0.2, 0.32, 0.247, {'rate': 1.06})])
put('light_back', 0.8, (160, 0.024, 0.65), [(BROWN, 0.57, 0.82, 0.711), (BROWN, 0.59, 0.82, 0.711, {'rate': 1.06})])
put('light_home', 0.9, (140, 0.028, 0.8), [(BROWN, 1.58, 1.77, 1.66), (BROWN, 1.6, 1.77, 1.66, {'rate': 1.06})])
put('light_shut', 0.85, (165, 0.024, 0.7), [(BROWN, 1.92, 2.06, 1.94), (BROWN, 1.92, 2.06, 1.94, {'rate': 1.06})])
put('light_magout', 0.65, (180, 0.02, 0.5), [(ARMAG, 0.98, 1.3, 1.1, {'rate': 0.95}), (ARMAG, 1.36, 1.56, 1.4, {'rate': 0.95})])
put('light_magin', 0.9, (145, 0.026, 0.8), [(ARMAG, 6.8, 7.15, 6.95, {'rate': 0.96}), (ARMAG, 5.4, 5.7, 5.54, {'rate': 0.94})])
# The action working by itself under a shot: the same parts, but as they were recorded, ring and all (owner, of the shots this goes with: "I
# love them"). Only the click of it is brought forward, a tone that stands far out is tamed, and it's in a small room with you
def follow(e, att, rel):
    a, b, out, p = np.exp(-1 / (att * R)), np.exp(-1 / (rel * R)), np.empty_like(e), e[0]
    for i, v in enumerate(e):
        p = p * a + v * (1 - a) if v > p else p * b + v * (1 - b)
        out[i] = p
    return out


bounces = np.random.default_rng(5)
bounce = np.zeros(int(0.09 * R))
for t in np.sort(bounces.uniform(0.004, 0.07, 14)): bounce[int(t * R)] += bounces.choice([-1, 1]) * 0.16 * np.exp(-t / 0.028)
bounce = filt(bounce, 5200, 'low', 1)


def cycle(set_, src, a, b, hit, rate):
    for k in (rate * 1.03, rate * 0.975):
        x, at = filt(pitched(load(src)[int(a * R):int(b * R)], k), 55, 'high'), int((hit - a) / k * R)
        f, _, Z = stft(np.pad(x, 1024), R, nperseg=1024, noverlap=768)
        A = np.abs(Z) + 1e-9
        Z = Z * np.where(f[:, None] > 2000, np.minimum(1, median_filter(A, size=(31, 1)) * 10 ** (13 / 20) / A), 1)
        y = istft(Z, R, nperseg=1024, noverlap=768)[1][1024:1024 + len(x)]
        x = np.pad(y, (0, len(x) - len(y)))
        x /= np.abs(x).max()
        e = env(x, 0.0008)
        y = np.pad(x * uniform_filter1d(np.clip((follow(e, 0.0003, 0.012) / (follow(e, 0.012, 0.09) + 1e-6)) ** 0.55, 0.7, 2.6), int(0.0006 * R)), (0, int(0.08 * R)))
        s = filt(pitched(np.pad(x, (0, len(x))), 0.5)[:2 * len(x)], 380, 'low')[at:][:len(y)]  # the same hit an octave down: its own weight
        d = (np.arange(len(s)) - at) / R
        s = s * np.where(d < -0.004, 0, np.exp(-np.maximum(d, 0) / 0.045))
        y[:len(s)] += 0.2 * s / (np.abs(s).max() + 1e-9)
        e = 20 * np.log10(follow(env(y, 0.001), 0.002, 0.08) / np.abs(y).max() + 1e-9)
        y = np.pad(y * 10 ** (np.maximum(np.where(e > -22, (-22 - e) * (1 - 1 / 1.8), 0), -14) / 20), (0, int(0.12 * R)))
        y = filt(y + fftconvolve(y, bounce)[:len(y)], 45, 'high')
        n, m = int(0.002 * R), int(0.05 * R)
        y[:n] *= np.linspace(0, 1, n); y[-m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
        y *= 0.084 / float(env(filt(y, 120, 'high', 1), 0.04).max())
        table.setdefault(f'{set_}_cycle', []).append((len(y) / R, at / R))
        takes.append((f'{set_}_cycle', np.tanh(y / 0.95) * 0.95))


cycle('ak', RPK, 0.33, 0.62, 0.378, 1.09)
cycle('ar', AR, 1.53, 1.78, 1.57, 1.15)
cycle('bx', 'rifle_reload', 1.65, 1.9, 1.715, 1.1)
cycle('smg', UZI, 3.46, 3.72, 3.525, 1.2)
cycle('p90', UZI, 3.46, 3.72, 3.525, 1.42)
cycle('pistol', SLIDE, 0.68, 0.9, 0.73, 1.15)
cycle('deagle', BIG, 1.27, 1.43, 1.305, 0.95)
cycle('auto', PUMP, 2.77, 3.05, 2.82, 1.2)
rng.standard_normal(24 * int(0.014 * 7 * R))  # (what the actions before these used up: every take after them stays as the owner approved it)
# ---- hands: any gun --------------------------------------------------------------------------------------------------
GRIP, CLOTH = 'rifle_handling', 'holster'
put('slap', 0.95, (135, 0.028, 1.1), [(GRIP, 25.12, 25.36, 25.2), (GRIP, 13.49, 13.68, 13.54), (GRIP, 20.68, 20.86, 20.73)], warm=4500)
put('catch', 0.52, (165, 0.024, 0.9), [(GRIP, 11.68, 11.88, 11.76), (GRIP, 13.72, 13.92, 13.78), (GRIP, 8.38, 8.6, 8.46), (GRIP, 18.8, 19.0, 18.87)], warm=4500)
put('tick', 0.35, (380, 0.01, 0.4), [(HAMMER, 0.11, 0.2, 0.128), (HAMMER, 1.225, 1.28, 1.24), (GRIP, 12.13, 12.24, 12.17), (GRIP, 12.39, 12.52, 12.43)])
put('dry', 0.6, (260, 0.012, 0.5), [('dry_fire', 1.27, 1.42, 1.295), ('dry_fire', 1.27, 1.42, 1.295, {'rate': 0.93})])
# An empty magazine and spent hulls, landing: a dull knock, a smaller one, nothing that sings
put('floor_mag', 0.6, (175, 0.024, 0.9), [(ARMAG, 1.36, 1.56, 1.4, {'rate': 0.8, 'plus': ((GLOCK, 3.5, 3.62, 0.13, 0.3, 0.9), (GLOCK, 6.4, 6.5, 0.2, 0.14, 1.0))}), (GRIP, 13.49, 13.68, 13.54, {'plus': ((GLOCK, 0.27, 0.4, 0.11, 0.35, 0.85), (GLOCK, 4.39, 4.5, 0.19, 0.16, 0.95))})], warm=3800)
put('floor_hull', 0.4, (330, 0.014, 0.9), [('hull_drop', 0.255, 0.36, 0.262, {'plus': (('hull_drop', 0.45, 0.52, 0.14, 0.45, 1.0), ('hull_drop', 0.575, 0.64, 0.23, 0.22, 1.1))}), ('hull_drop', 0.45, 0.53, 0.457, {'plus': (('hull_drop', 0.255, 0.33, 0.12, 0.5, 1.1), ('hull_drop', 0.73, 0.78, 0.2, 0.2, 1.0))})], warm=3500, tones=3.0, snap=1.6)
put('floor_brass', 0.32, (420, 0.012, 0.8), [('hull_drop', 0.255, 0.33, 0.262, {'rate': 1.35, 'plus': (('hull_drop', 0.45, 0.5, 0.09, 0.5, 1.5), ('hull_drop', 0.575, 0.62, 0.15, 0.3, 1.6), ('hull_drop', 0.73, 0.77, 0.19, 0.15, 1.6))}), ('hull_drop', 0.575, 0.65, 0.58, {'rate': 1.3, 'plus': (('hull_drop', 0.255, 0.31, 0.1, 0.45, 1.5), ('hull_drop', 0.45, 0.49, 0.17, 0.2, 1.6))})], warm=3800, tones=3.0, snap=1.6)
put('screw', 0.5, (240, 0.014, 0.6), [('mauser', 1.03, 1.2, 1.12, {'plus': (('mauser', 1.05, 1.2, 0.17, 0.8, 1.05), ('mauser', 1.03, 1.18, 0.33, 0.6, 1.1), (SLIDE, 0.7, 0.8, 0.52, 1.0, 1.0))})], warm=5000)
put('pin', 0.5, (300, 0.012, 0.5), [(SLIDE, 0.1, 0.42, 0.13, {'rate': 1.15})])
# Up to the eye and down again: cloth, a sling, the gun shifting in the hands. Barely there
put('raise', 0.3, None, [(GRIP, 4.36, 4.6, 4.45), (GRIP, 11.0, 11.2, 11.06), (GRIP, 9.28, 9.5, 9.4)], warm=3500, snap=0.4)
put('lower', 0.22, None, [(GRIP, 17.3, 17.46, 17.42, {'rate': 0.95}), (GRIP, 7.88, 8.0, 7.95, {'rate': 0.95})], warm=3000, snap=0.4)
# ---- knives ----------------------------------------------------------------------------------------------------------
BALI, CLICK = 'butterfly', 'butterfly_click'
put('bali_tick', 0.42, (330, 0.012, 0.45), [(BALI, 2.14, 2.24, 2.165), (BALI, 0.12, 0.2, 0.142), (BALI, 1.92, 2.02, 1.955)])
put('bali_catch', 0.62, (210, 0.02, 0.8), [(CLICK, 0.62, 0.8, 0.69), (CLICK, 1.7, 1.92, 1.81), (CLICK, 4.05, 4.26, 4.145), (BALI, 2.53, 2.7, 2.605), (BALI, 0.7, 0.84, 0.745)])
put('blade_catch', 0.5, (150, 0.024, 1.1), [(GRIP, 11.68, 11.88, 11.76), (GRIP, 13.72, 13.92, 13.78), (GRIP, 8.38, 8.6, 8.46)], warm=3000)
put('sheath', 0.6, (200, 0.018, 0.5), [(CLOTH, 1.05, 1.42, 1.325), (CLOTH, 2.9, 3.35, 3.095)], warm=5200)
put('axe_catch', 0.62, (118, 0.032, 1.4), [('wood', 0.03, 0.11, 0.045, {'rate': 0.85}), ('wood', 0.03, 0.11, 0.045, {'rate': 0.75})], warm=2600)
SWISH, SWORD = 'swishes', 'sword_swishes'
put('swish', 0.6, None, [(SWISH, t - 0.1, t + 0.24, t, {'rate': r}) for t, r in ((1.0, 1.25), (2.21, 1.3), (2.96, 1.2), (3.55, 1.25), (4.73, 1.2), (6.25, 1.3))], snap=0.4, warm=5000, low=120)
put('swish_low', 0.8, None, [(SWORD, 2.38, 2.8, 2.5), (SWORD, 4.6, 5.0, 4.71), (SWISH, 0.9, 1.3, 1.0, {'rate': 0.9})], snap=0.4, warm=4000)
STAB, BODY = 'stabs', 'body_stab'
put('flesh', 1.05, (95, 0.045, 1.3), [(STAB, t - 0.02, t + 0.2, t, {'plus': ((BODY, 0.235, 0.42, 0.0, 0.6, r),)}) for t, r in ((0.7, 1.0), (1.755, 1.08), (2.8, 0.94), (4.62, 1.04), (5.5, 0.98))], warm=5000, snap=0.6)
put('flesh_deep', 1.25, (72, 0.06, 1.7), [(BODY, 0.2, 0.5, 0.245, {'plus': ((STAB, 0.69, 0.86, 0.0, 0.8, 0.85), (STAB, 1.75, 1.9, 0.05, 0.4, 0.9))}), (BODY, 0.2, 0.5, 0.245, {'rate': 0.9, 'plus': ((STAB, 4.61, 4.8, 0.0, 0.8, 0.85), (STAB, 2.8, 2.9, 0.055, 0.4, 0.95))})], warm=5000, snap=0.6)
put('wall', 0.9, (165, 0.02, 0.8), [('stone_hit', 0.03, 0.16, 0.043, {'plus': (('knife_jab', 0.112, 0.17, 0.0, 0.55, 1.0),)}), ('stone_hit', 0.03, 0.16, 0.043, {'rate': 1.1, 'plus': (('knife_jab', 0.112, 0.17, 0.004, 0.5, 0.92),)}), ('stone_hit', 0.03, 0.16, 0.043, {'rate': 0.92, 'plus': (('knife_jab', 0.112, 0.17, 0.002, 0.6, 1.08),)})], warm=5500, tones=3.0, snap=1.5)


# ---- what your shots tell you: made up from nothing, dry, short, low enough never to be a bell -------------------------
def click(n, secs, lo, hi):
    return filt(rng.standard_normal(n), [lo, hi], 'bandpass') * np.exp(-np.arange(n) / R / secs)


def tok(n, hz, secs, at=0.0, bend=0.15):  # knuckles on hard wood
    t = np.maximum(0, np.arange(n) / R - at)
    f = hz * (1 + bend * np.exp(-t / 0.003))
    x = (np.sin(2 * np.pi * np.cumsum(f) / R) + 0.35 * np.sin(2 * np.pi * np.cumsum(f * 2.63) / R) * np.exp(-t / (secs * 0.35))) * np.exp(-t / secs)
    return np.where(np.arange(n) / R >= at, x * np.minimum(1, t / 0.0006), 0)


def drop(n, top, end, bend, secs):  # a punch: a tone falling fast
    t = np.arange(n) / R
    return np.sin(2 * np.pi * np.cumsum(end + (top - end) * np.exp(-t / bend)) / R) * np.exp(-t / secs) * np.minimum(1, t / 0.0008)


def made(name, x, level):
    x = filt(np.pad(x, (int(0.004 * R), 0)), 45, 'high')
    m = int(0.02 * R); x[-m:] *= np.linspace(1, 0, m)
    x = np.tanh(1.6 * x / np.abs(x).max())
    x *= 0.07 * level / loud(x)
    x = np.tanh(x / 0.92) * 0.92
    table.setdefault(name, []).append((len(x) / R, 0.004))
    takes.append((name, x))


for k in (1.0, 1.06, 0.95):
    n = int(0.09 * R)
    made('hit', 1.0 * click(n, 0.0035, 1800 * k, 6000) + 0.55 * tok(n, 980 * k, 0.009) + 0.8 * drop(n, 420 * k, 190 * k, 0.006, 0.02), 0.95)
for k in (1.0, 1.05, 0.96):
    n = int(0.16 * R)
    crunch = click(n, 0.006, 1500, 7000) + 0.6 * np.roll(click(n, 0.005, 1200, 5000), int(0.022 * R)) * (np.arange(n) > 0.022 * R)
    made('headshot', 1.2 * crunch + 0.75 * tok(n, 1320 * k, 0.013) + 1.1 * drop(n, 380, 105 * k, 0.012, 0.04), 1.35)
for k in (1.0, 1.04):
    n = int(0.34 * R)
    x = 1.5 * drop(n, 240, 58 * k, 0.018, 0.075) + 0.8 * click(n, 0.005, 900, 5000) + 0.55 * tok(n, 440 * k, 0.034, 0.055) + 0.6 * tok(n, 660 * k, 0.042, 0.125)
    x += 0.35 * np.where(np.arange(n) >= 0.055 * R, np.roll(click(n, 0.003, 1500, 5000), int(0.055 * R)), 0) + 0.35 * np.where(np.arange(n) >= 0.125 * R, np.roll(click(n, 0.003, 1500, 5000), int(0.125 * R)), 0)
    made('kill', x, 1.4)


def ring(x, at):  # ms until what is above 2 kHz is 25 dB down from the hit
    e = 20 * np.log10(env(filt(np.pad(x, (0, R // 2)), 2000, 'high'), 0.004))
    p = at + int(e[at:at + int(0.03 * R)].argmax())
    b = np.where(e[p:] < e[p] - 25)[0]
    return b[0] / R * 1000 if len(b) else 999


GAP, HEAD = 0.05, 0.25
parts, at = [np.zeros(int(HEAD * R))], HEAD
parts[0][int(0.1 * R)] = 0.9  # a click at 0.1 s: where this browser's decoder put it says by how much it shifted the rest
rows = {}
for name, x in takes:
    i = len(rows.setdefault(name, []))
    d, lead = table[name][i]
    rows[name].append((round(at, 4), round(d, 3), round(lead, 3)))
    parts += [x, np.zeros(int(GAP * R))]
    at += len(x) / R + int(GAP * R) / R
all_ = np.concatenate(parts)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with tempfile.TemporaryDirectory() as d:
    sf.write(f'{d}/a.wav', all_, R)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', f'{d}/a.wav', '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', '160k', OUT], check=True)
with open(TABLE, 'w', encoding='utf8', newline='\n') as f:
    f.write('// Made by scripts/gun-foley.py: what is where in /audio/guns.mp3. Every take: [from, how long, its hit after how long] (s).\n')
    f.write('export const GUN_TAKES = {\n')
    for n, r in rows.items():
        f.write(f'  {n}: [{", ".join("[" + ", ".join(f"{v:g}" for v in t) + "]" for t in r)}],\n')
    f.write('} as const satisfies Record<string, readonly (readonly [number, number, number])[]>;\nexport type GunTake = keyof typeof GUN_TAKES;\n')
print(len(takes), 'takes,', round(at, 1), 's,', os.path.getsize(OUT) // 1024, 'KB; peak', round(float(np.abs(all_).max()), 2))
if '--check' in sys.argv:
    for name in rows:
        r = [ring(x, int(table[name][i][1] * R)) for i, x in enumerate(x for n, x in takes if n == name)]
        p = [float(np.abs(x).max()) for n, x in takes if n == name]
        print(f'{name:14s} rings {" ".join(f"{v:4.0f}" for v in r)} ms   peak {" ".join(f"{v:.2f}" for v in p)}  lead {" ".join(f"{t[1]:.2f}" for t in table[name])}')
