"""What the scripts that make sounds out of recordings share (gun-foley.py, gun-shots.py, water-takes.py): cutting, filters, speed, levels, loops without a
seam, and packing it all into one mp3 with a list of what is where. One channel, 48 kHz: it all comes from somewhere in the world.
"""
import math, os, subprocess, tempfile
import numpy as np, soundfile as sf
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import butter, resample_poly, sosfiltfilt, lfilter

R = 48000


def cutter(src, start):
    """cut(name, a, b): seconds a to b of a recording in the folder `src`, by the recording's own time (`start`: where our piece of it begins)."""
    files = {}
    def cut(name, a, b):
        if name not in files:
            x, r = sf.read(f'{src}/{name}.ogg', always_2d=True)
            x = x[:, 0]
            files[name] = resample_poly(x, R // math.gcd(R, r), r // math.gcd(R, r)) if r != R else x
        t0 = start.get(name, 0)
        x = files[name][max(0, int((a - t0) * R)):int((b - t0) * R)]
        assert len(x) > (b - a) * R * 0.98, f'{name} {a}-{b}: only {len(x) / R:.2f} s there'
        return x.copy()
    return cut


def hp(x, hz, order=2): return sosfiltfilt(butter(order, hz, 'high', fs=R, output='sos'), x)
def lp(x, hz, order=2): return sosfiltfilt(butter(order, hz, 'low', fs=R, output='sos'), x)
def band(x, a, b, order=2): return lp(hp(x, a, order), b, order)
def bell(x, hz, db, wide=1.0):  # more or less of what's round `hz`, `wide` octaves
    return x + (10 ** (db / 20) - 1) * sosfiltfilt(butter(1, [hz / 2 ** (wide / 2), hz * 2 ** (wide / 2)], 'bandpass', fs=R, output='sos'), x)
def soft(x, hz=2500, k=0.5): return x - k * sosfiltfilt(butter(1, hz, 'high', fs=R, output='sos'), x)  # less hiss on top


def rate(x, k):  # k < 1: longer, lower, bigger
    up = resample_poly(x, 4, 1)
    i = np.arange(int(len(x) / k)) * k * 4
    return np.interp(i, np.arange(len(up)), up)


def glide(x, a, b):  # the speed goes from `a` to `b` on the way
    up = resample_poly(x, 4, 1)
    n = int(len(x) * 2 / (a + b))
    i = np.cumsum(np.linspace(a, b, n)) * 4
    return np.interp(i[i < len(up)], np.arange(len(up)), up)


def env(x, s): return np.sqrt(uniform_filter1d(x * x, max(1, int(s * R)), mode='nearest') + 1e-14)


def even(x, s, k):  # its slow ups and downs, `k` of them out
    e = env(x, s)
    return x * (e / np.median(e)) ** -k


def tame(x, over=3.2, s=0.25):  # single clicks and drops held back
    top = maximum_filter1d(np.abs(x), int(R * 0.004))
    return x * uniform_filter1d(np.minimum(1, over * env(x, s) / np.maximum(top, 1e-7)), int(R * 0.004))


def ends(x, a, b):
    n, m, x = max(1, int(a * R)), max(1, int(b * R)), x.copy()
    x[:n] *= np.sin(np.linspace(0, np.pi / 2, n)) ** 2
    x[-m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    return x


def dies(x, hold, tail):  # stays for `hold` s, then goes
    t = np.arange(len(x)) / R
    return x * np.minimum(1, np.exp(-(t - hold) / tail))


def mix(*parts):  # (sound, gain dB, at s): each part first brought to the same loudness
    n = max(int(at * R) + len(x) for x, _, at in parts)
    out = np.zeros(n)
    for x, db, at in parts:
        i = int(at * R)
        out[i:i + len(x)] += x * 10 ** ((db - loudness(x)) / 20) * 0.1
    return out


def loudness(x, w=0.3):  # K-weighted (BS.1770), the loudest `w` s, dB
    f0, G, Q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    K = math.tan(math.pi * f0 / R); Vh = 10 ** (G / 20); Vb = Vh ** 0.4996667741545416; a0 = 1 + K / Q + K * K
    one = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0], [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]
    K = math.tan(math.pi * 38.13547087602444 / R); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K
    two = [1, -2, 1], [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]
    y = lfilter(*two, lfilter(*one, np.pad(x, (0, int(w * R)))))
    s, n = np.cumsum(np.pad(y * y, (1, 0))), int(w * R)
    return 10 * math.log10((s[n:] - s[:-n]).max() / n + 1e-12)


def limit(x, top=0.9):  # peaks over `top` come down smoothly
    p = maximum_filter1d(np.abs(x), int(R * 0.003))
    return x * uniform_filter1d(np.minimum(1, top / np.maximum(p, 1e-6)), int(R * 0.003))


PAD = 0.12  # (the mp3 may move everything by a few ms: a loop has a bit of its other end on both sides)


def around(x, secs, fade=1.2):  # goes round without a seam: what comes after its end fades into its beginning
    L, F, P = int(secs * R), int(fade * R), int(PAD * R)
    assert len(x) >= L + F, f'a loop of {secs} s needs {secs + fade}, there are {len(x) / R:.1f}'
    k = np.sin(np.linspace(0, np.pi / 2, F))
    y = x[:L].copy()
    y[:F] = y[:F] * k + x[L:L + F] * k[::-1]
    return np.concatenate([y[-P:], y, y[:P]])


def joined(parts, fade=0.4):  # pieces one after the other, faded into each other
    F, k = int(fade * R), np.sin(np.linspace(0, np.pi / 2, int(fade * R)))
    x = parts[0]
    for p in parts[1:]: x = np.concatenate([x[:-F], x[-F:] * k[::-1] + p[:F] * k, p[F:]])
    return x


def mixdown(a, b):  # two sounds, equally loud, on top of each other
    n = min(len(a), len(b))
    return sum(y[:n] / np.sqrt((y[:n] ** 2).mean()) * 0.05 for y in (a, b))


def pack(script, name, loops, takes, level, loop_level=-20, kbps=64, wav=None):
    """Everything into public/audio/<name>.mp3 and src/audio/<name>Takes.ts. A take: (sound, when it hits). `wav`: a folder for every sound by itself."""
    out_file, table, N, T = f'apps/client/public/audio/{name}.mp3', f'apps/client/src/audio/{name}Takes.ts', name.upper(), name[0].upper() + name[1:]
    if wav: os.makedirs(wav, exist_ok=True)
    out, at = [np.zeros(int(0.25 * R))], 0.25
    out[0][int(0.1 * R)] = 0.9  # (the click bank.ts finds its bearings by)
    gap = np.zeros(int(0.06 * R))
    ls, ts = [], []
    def put(name, x):
        nonlocal at
        s = at
        out.extend([x, gap]); at += (len(x) + len(gap)) / R
        if wav: sf.write(f'{wav}/{name}.wav', x, R)
        return s
    for name, x in loops.items():
        w = len(x) / R
        x = limit(x * 10 ** ((loop_level - loudness(x, min(3, w * 0.8))) / 20), 0.8)
        s = put(name, x)
        ls.append(f"  {name}: [{s + PAD:.3f}, {w - 2 * PAD:.3f}],")
    for name, xs in takes.items():
        row = []
        for i, (x, hit) in enumerate(xs):
            x = limit(x * 10 ** ((level[name] - loudness(x)) / 20))
            row.append(f'[{put(f"{name}_{i}", x):.3f}, {len(x) / R:.3f}, {hit:.3f}]')
        ts.append(f"  {name}: [{', '.join(row)}],")
    x = np.concatenate(out)
    with tempfile.TemporaryDirectory() as d:
        sf.write(f'{d}/a.wav', x, R)
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', f'{d}/a.wav', '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', f'{kbps}k', out_file], check=True)
    with open(table, 'w', newline='\n') as f:
        f.write(f'/** Made by scripts/{script}: what is where in /audio/{os.path.basename(out_file)} (s). Don\'t edit by hand. */\n')
        f.write(f'/** Goes round without a seam: [from, length]. */\nexport const {N}_LOOPS = {{\n' + '\n'.join(ls) + '\n} as const;\n')
        f.write(f'/** One of these at a time: [from, length, when it hits]. */\nexport const {N}_TAKES = {{\n' + '\n'.join(ts) + '\n} as const satisfies Record<string, readonly (readonly [number, number, number])[]>;\n')
        f.write(f'export type {T}Loop = keyof typeof {N}_LOOPS;\nexport type {T}Take = keyof typeof {N}_TAKES;\n')
    print(f'{len(x) / R:.0f} s, {os.path.getsize(out_file) / 1024:.0f} KB; peak {np.abs(x).max():.2f}')
