"""
Puts a club song (or one-shot) into the game: one channel, small, and looping to the sample.

  python scripts/club-mono.py <master.ogg|wav> <name> [--shot]     e.g. scripts/music/out/song4/song4_take2.ogg song4

Writes apps/client/public/audio/club/<name>.ogg and .mp3 (for browsers without ogg). After a new version of a song also run
scripts/music-fx.py, or its lights won't match.

- One channel: the game plays the music from places in the club, so it mixes to one anyway. Doing it here halves the
  memory while a song is unpacked, saves that work in the middle of a match, and more than halves the download.
- A song is followed by its own first PAD seconds, and the game loops before those. Encoders are a few milliseconds off
  at the end of a file (vorbis dropped the last 10 ms of some), which would be heard on every round.
Needs ffmpeg on the PATH and numpy.
"""
import os, subprocess, sys
import numpy as np

SR, PAD = 44100, 0.25  # PAD: ClubMusic.ts has the same number
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'apps', 'client', 'public', 'audio', 'club')

def read(path, channels):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', str(channels), '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)

def main():
    src, name = sys.argv[1], sys.argv[2]
    n = int(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=channels', '-of', 'csv=p=0', src], capture_output=True, check=True, text=True).stdout.strip())
    # The plain average (ffmpeg's own "-ac 1" comes out 3 dB louder and clips)
    x = read(src, n).reshape(-1, n).mean(1)
    if '--shot' not in sys.argv:
        bar = 1.92 * SR
        bars = round(len(x) / bar)
        if abs(len(x) - bars * bar) > 0.02 * SR: sys.exit(f'{src}: {len(x) / SR:.3f} s is not a whole number of bars at 125 BPM')
        x = x[:round(bars * bar)]
        x = np.concatenate([x, x[:round(PAD * SR)]])
    pcm = x.astype(np.float32).tobytes()
    for ext, enc in (('ogg', ['-c:a', 'libvorbis', '-q:a', '4']), ('mp3', ['-c:a', 'libmp3lame', '-b:a', '96k'])):
        path = os.path.join(OUT, f'{name}.{ext}')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-map_metadata', '-1', *enc, path], input=pcm, check=True)
        got = read(path, 1)
        m = min(len(got), len(x), round(120 * SR))
        off = 10 * np.log10(((got[:m] - x[:m]) ** 2).mean() / (x[:m] ** 2).mean())
        print(f'{name}.{ext}: {os.path.getsize(path) / 1e6:.2f} MB, {len(got) / SR:.3f} s, peak {np.abs(got).max():.2f}, level {20 * np.log10(np.sqrt((got[:m] ** 2).mean()) / np.sqrt((x[:m] ** 2).mean())):+.2f} dB, error {off:.0f} dB')

main()
