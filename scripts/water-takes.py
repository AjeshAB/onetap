"""Makes the water sounds the game plays out of CC0 recordings (assets-src/audio/water, see License.txt there):
  hit_0..3     a bullet going in: the first smack of a splash, short and tight
  drop_0..5    somebody falling or jumping in: six different real jumps
  step_0..7    a leg going in, walking down the steps: eight strides out of the wading recording
  out_0..5     climbing out: water lifted and running off
  drips        13 s of water dripping off someone. The game plays a second or two of it from anywhere, behind every out_*
  wading       30 s of somebody walking through deep water, evened out and made to go round without a seam. The game plays
               two of it at once from different places, one per leg, each swelling as that leg pushes (Sfx.wading). The first
               try was short snippets, one per step: they came round every fifth of a second and the owner heard the loop at once
Getting in and out used to be one splash at three speeds: "off, like the older audio" and "same-y" (owner, 2026-12-22).
Run from the repo root:  python scripts/water-takes.py   (needs numpy, scipy, soundfile, ffmpeg)
"""
import os, subprocess, tempfile
import numpy as np, soundfile as sf
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import butter, resample_poly, sosfiltfilt

SRC, OUT, R = 'assets-src/audio/water', 'apps/client/public/audio/water', 44100


def load(name):
    x, r = sf.read(f'{SRC}/{name}')
    x = x.mean(1) if x.ndim > 1 else x
    return resample_poly(x, R, r) if r != R else x


def slower(x, k):  # k = 1.4: 1.4 times as long, and lower by as much
    n = int(len(x) * k)
    return np.interp(np.arange(n) / k, np.arange(len(x)), x)


def band(x, lo, hi):
    return sosfiltfilt(butter(2, [lo, hi], 'bandpass', fs=R, output='sos'), x)


def softer(x, k, hz=2600):  # less hiss on top
    return x - k * sosfiltfilt(butter(1, hz, 'high', fs=R, output='sos'), x)


def loud(x):  # its loudest third of a second, as an ear has it (the lows count less)
    y = sosfiltfilt(butter(1, 400, 'high', fs=R, output='sos'), x)
    return float(np.sqrt(uniform_filter1d(y * y, int(R * 0.3), mode='constant').max()))


def save(name, x, peak=0, rate='80k'):
    if peak:
        n = int(R * 0.004)
        x = x.copy(); x[:n] *= np.linspace(0, 1, n); x[-n * 4:] *= np.linspace(1, 0, n * 4)
        x *= peak / np.abs(x).max()
    with tempfile.TemporaryDirectory() as d:
        sf.write(f'{d}/a.wav', x, R)
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', f'{d}/a.wav', '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', rate, f'{OUT}/{name}.mp3'], check=True)
    print(name, round(len(x) / R, 2), 's')


def take(name, x, level, head=0.006, tail=0.25):
    """Fades its ends, holds single spikes back and brings it to `level`, so that takes of a kind are equally loud."""
    x = x.copy()
    a, b = int(R * head), min(len(x), int(R * tail))
    x[:a] *= np.linspace(0, 1, a)
    x[-b:] *= np.cos(np.linspace(0, np.pi / 2, b)) ** 2
    x *= level / loud(x)
    top = maximum_filter1d(np.abs(x), int(R * 0.003))
    x *= uniform_filter1d(np.minimum(1, 0.8 / np.maximum(top, 1e-6)), int(R * 0.003))
    save(name, x)


os.makedirs(OUT, exist_ok=True)
splash, walk = load('watersplash.ogg'), load('deep_water_footsteps.mp3')
t = lambda x: np.arange(len(x)) / R
cut = lambda x, a, b: x[int(a * R):int(b * R)]
for i, (at, k) in enumerate([(0.0, 1.0), (0.12, 0.88), (0.3, 1.12), (0.38, 0.95)]):
    x = slower(splash[int(at * R):int((at + 0.24) * R)], k)
    x = band(x, 180, 7000) * np.exp(-t(x) / 0.055)
    plop = np.sin(2 * np.pi * np.cumsum(np.interp(t(x), [0, 0.07], [260, 520])) / R) * np.exp(-t(x) / 0.03) * 0.22  # the bubble closing behind it
    save(f'hit_{i}', x + plop * np.abs(x).max(), 0.8)

# Jumping in: from just before they hit the water; a pool this small settles sooner than theirs did
jumps, big, ball, jump = (load(f'{n}.mp3') for n in ('pool_jumps', 'big_splash', 'cannonball', 'jump_in'))
for i, (x, at, n, hold) in enumerate([(jumps, 0.03, 1.7, 0.7), (jumps, 5.22, 1.6, 0.7), (jumps, 9.67, 1.6, 0.7), (big, 0.0, 1.6, 0.6), (ball, 0.08, 1.5, 0.5), (jump, 2.36, 1.6, 0.45)]):
    x = softer(band(cut(x, at, at + n), 70, 9000), 0.45)
    take(f'drop_{i}', x * np.minimum(1, np.exp(-(t(x) - hold) / 0.38)), 0.16)

# A leg going in: strides out of the wading recording, each from the quiet before it
for i, at in enumerate((0.78, 3.08, 13.12, 18.62, 20.62, 22.88, 26.78, 42.78)):
    x = softer(band(cut(walk, at, at + 0.75), 90, 9000), 0.5)
    take(f'step_{i}', x * np.minimum(1, np.exp(-(t(x) - 0.38) / 0.16)), 0.13, head=0.05)

# Climbing out: the water you lift, running off you
off, bath = load('step_out.mp3'), load('bath.mp3')
for i, (x, a, b, lo) in enumerate([(off, 0.55, 1.52, 110), (off, 1.62, 2.98, 110), (off, 1.02, 2.1, 110), (bath, 0.36, 1.22, 160), (bath, 1.62, 2.3, 160), (walk, 37.42, 38.4, 220)]):
    take(f'out_{i}', softer(band(cut(x, a, b), lo, 8000), 0.55, 2200), 0.1, head=0.03, tail=0.35)

# Dripping: the quiet parts of the bath, one after another
parts = [cut(bath, 5.95, 11.2), cut(bath, 13.2, 16.85), cut(bath, 20.7, 24.9)]
F = int(0.15 * R)
x = parts[0]
for p in parts[1:]:
    x = np.concatenate([x[:-F], x[-F:] * np.linspace(1, 0, F) + p[:F] * np.linspace(0, 1, F), p[F:]])
x = softer(band(x, 300, 7000), 0.5)
l = np.sqrt(np.maximum(maximum_filter1d(uniform_filter1d(x * x, int(R * 0.02)), int(R * 0.12)), 1e-12))
x *= uniform_filter1d(np.minimum(1, l / 0.0011) ** 2 * np.minimum(3, (l / 0.004) ** -0.5), int(R * 0.03))  # (the room's noise between them out)
take('drips', x, 0.05, tail=0.1)

# Wading. Softer on top (no hiss), and evened out: the loud steps down, single drops that would tick held back
x = band(walk, 90, 12000)
hiss = sosfiltfilt(butter(1, 2800, 'high', fs=R, output='sos'), x)
x = x - 0.5 * hiss
level = lambda x, s: np.sqrt(np.maximum(uniform_filter1d(x * x, int(R * s)), 1e-12))
x *= (level(x, 2.5) / 0.02) ** -0.7
x *= (level(x, 0.35) / 0.02) ** -0.55  # (the walker's own slow pace mostly out of it: the game swells it with your strides)
peaks = maximum_filter1d(np.abs(x), int(R * 0.004))
x *= uniform_filter1d(np.minimum(1, 3.4 * level(x, 0.3) / np.maximum(peaks, 1e-6)), int(R * 0.004))
LOOP, FADE, PAD = 30.0, 1.0, 0.2
L, F, P = int(LOOP * R), int(FADE * R), int(PAD * R)
at = int(3.0 * R)
loop = x[at:at + L].copy()
k = np.sin(np.linspace(0, np.pi / 2, F))
loop[:F] = loop[:F] * k + x[at + L:at + L + F] * k[::-1]  # what comes after the end fades into the beginning
loop *= 0.07 / np.sqrt((loop ** 2).mean())
save('wading', np.concatenate([loop[-P:], loop, loop[:P]]), rate='88k')  # (the padding: mp3 may shift it by a few ms)
print('peak', round(float(np.abs(loop).max()), 2))
