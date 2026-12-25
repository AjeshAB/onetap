"""
What the club's lights and speakers follow: turns a song into a small file of levels over time.

    python scripts/music-fx.py <studio project id> <song>      e.g.  python scripts/music-fx.py afterhours-main-take4 main

Reads the song's studio project (apps/client/public/studio/<id>: the hits and one file per layer, see
scripts/music/README.md) and the game's mix (apps/client/public/audio/club/<song>.ogg), and writes next to the mix:
    <song>.fx.json   { fps, frames, loop, channels, bands }
    <song>.fx.bin    frames x channels bytes, 0..255, gzipped
Working from the layers means the speakers move with the actual kick, not with whatever is loud at the time, and it costs
the game nothing. Run it again whenever a song is rendered again. It loops exactly like the song does.

Channels (0..1):
    kick   each kick: up in 20 ms, gone in about a quarter of a second. As strong as the kick is
    bass   how loud the bass and the kick's rumble are, moment by moment
    clap   each clap and metal hit
    show   how much of the light show is on: follows the song's sections, moves over about two bars
    rise   the rising tone
    b0..   the equalizer's bars, low to high
"""
import gzip, json, os, subprocess, sys
import numpy as np

FPS = 50          # one 16th at 125 BPM is exactly 6 frames
BANDS = 10
SR = 44100
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'apps', 'client', 'public')
# How much of the show each kind of section gets, by the id its track script gives it. Others go by their loudness.
SHOW = {'A': 0.5, 'B': 0.75, 'C': 0.12, 'D': 1.0, 'E': 0.5}
# Songs whose sections run in another order (section ids: SECTIONS in the song's script)
SHOWS = {
    'song3': {'A': 0.5, 'B': 0.75, 'C': 0.6, 'D': 0.12, 'E': 1.0, 'F': 0.5},
    'song4': {'A': 0.5, 'B': 0.75, 'C': 0.2, 'D': 1.0, 'E': 0.7, 'F': 0.5},
    'song5': {'A': 0.4, 'B': 0.55, 'C': 0.75, 'D': 0.15, 'E': 1.0, 'F': 0.5},
    'warmup': {'A': 0.15, 'B': 0.25, 'C': 0.4},
    'blackout': {'A': 0.9, 'B': 0.7, 'C': 0.15, 'D': 1.0, 'E': 0.6},
}

pid, song = sys.argv[1], sys.argv[2]
proj = json.load(open(os.path.join(ROOT, 'studio', pid, 'project.json'), encoding='utf8'))
loop = proj['duration']
F = round(loop * FPS)
assert abs(F / FPS - loop) < 1e-6, f'{loop} s is not a whole number of frames at {FPS} a second'
N = round(loop * SR)

def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)

def layer(lid):
    """One layer, folded into the loop (its tail runs on into the start)."""
    l = next((x for x in proj['layers'] if x['id'] == lid), None)
    out = np.zeros(N)
    if not l: return out
    a = load(os.path.join(ROOT, 'studio', pid, l['file'])); at = round(l['offset'] * SR)
    for i in range(0, len(a), N):
        c = a[i:i + N]; idx = (np.arange(len(c)) + at + i) % N
        np.add.at(out, idx, c)
    return out

def smooth(x, secs):
    """Symmetric smoothing that wraps round the loop."""
    n = max(1, round(secs * FPS)); k = np.hanning(2 * n + 3)[1:-1]; k /= k.sum(); m = len(k) // 2
    return np.convolve(np.concatenate([x[-m:], x, x[:m]]), k, 'valid')

def rms(x, win=0.04):
    w = round(win * SR); e = np.concatenate([x[-w:], x, x[:w]]) ** 2; c = np.concatenate([[0], np.cumsum(e)])
    mid = (np.arange(F) / FPS * SR).astype(int) + w
    return np.sqrt(np.maximum(0, (c[mid + w // 2] - c[mid - w // 2]) / w))

def hits(lid, attack, decay):
    l = next((x for x in proj['layers'] if x['id'] == lid), None); out = np.zeros(F)
    if not l or not l['hits']: return out
    top = max(g for _, g in l['hits']); t = np.arange(F) / FPS
    for at, g in l['hits']:
        d = (t - at) % loop                     # also the end of the loop's last hit, at its start
        out = np.maximum(out, g / top * np.where(d < attack, d / attack, np.exp(-(d - attack) / decay)))
    return out

unit = lambda x, p=98: np.clip(x / (np.percentile(x, p) + 1e-9), 0, 1)
mix = load(os.path.join(ROOT, 'audio', 'club', song + '.ogg'))
assert abs(len(mix) - N) < 8, f'{song}.ogg is {len(mix) / SR:.3f} s, the project says {loop:.3f}: run the song script again, or copy the new mix over'
mix = np.resize(mix, N)

ch = {}
ch['kick'] = hits('kick', 0.02, 0.13)
ch['bass'] = smooth(unit(rms(layer('bass')) + rms(layer('rumble'))), 0.02)
ch['clap'] = np.maximum(hits('clap', 0.02, 0.16), 0.7 * hits('metal', 0.02, 0.4))
bar = 60 / proj['bpm'] * proj.get('beatsPerBar', 4)
loud = unit(smooth(rms(mix, 0.2), 2.0))
show = np.zeros(F)
for s in proj['sections']:
    a, b = round(s['start'] * bar * FPS), round(s['end'] * bar * FPS)
    show[a:b] = SHOWS.get(song, SHOW).get(s['id'], loud[a:b].mean())
ch['show'] = np.clip(smooth(show, 1.6), 0, 1)
ch['rise'] = smooth(unit(rms(layer('shepard') + layer('rise'))), 0.2)

# Equalizer: log-spaced bands of the finished mix, each against its own loudest moment so every bar gets to move
edges = np.geomspace(38, 11000, BANDS + 1)
for i in range(BANDS):
    lo, hi = edges[i], edges[i + 1]; w = 8192 if hi < 180 else 4096 if hi < 900 else 2048
    win = np.hanning(w); f = np.fft.rfftfreq(w, 1 / SR); pick = (f >= lo) & (f < hi)
    pad = np.concatenate([mix[-w:], mix, mix[:w]]); at = (np.arange(F) / FPS * SR).astype(int) + w
    p = np.array([np.abs(np.fft.rfft(pad[c - w // 2:c + w // 2] * win))[pick].mean() for c in at])
    db = 20 * np.log10(p / np.percentile(p, 99.5) + 1e-6)
    ch[f'b{i}'] = np.clip(1 + db / 30, 0, 1) ** 1.25

names = list(ch); data = np.stack([ch[n] for n in names], 1)
out = os.path.join(ROOT, 'audio', 'club', song)
raw = np.round(np.clip(data, 0, 1) * 255).astype(np.uint8).tobytes()
open(out + '.fx.bin', 'wb').write(gzip.compress(raw, 9, mtime=0))
json.dump({'fps': FPS, 'frames': F, 'loop': loop, 'channels': names, 'bands': BANDS, 'bpm': proj['bpm'], 'from': pid}, open(out + '.fx.json', 'w'))
print(f'{song}: {F} frames x {len(names)} channels, {os.path.getsize(out + ".fx.bin") / 1024:.0f} KB')
for s in proj['sections']:
    a, b = round(s['start'] * bar * FPS), round(s['end'] * bar * FPS)
    print(f"  {s['name']:12s}", ' '.join(f'{n} {data[a:b, k].mean():.2f}' for k, n in enumerate(names)))
