"""Cut the BLINDBID hype trailer from the rendered film frames.

- picture: film segments (some sped up) + typographic title cards
- sound: a score synthesised here with numpy, hit-pointed to the picture
- output: site/media/trailer.mp4 (H.264 + AAC), poster, and a WebM
Run from the repo root:  python3 trailer/build_trailer.py
"""
import os, subprocess, wave
import numpy as np

FPS, SR = 30, 48000
FR = 'build/frames/desktop/%05d.jpg'
OUT = 'site/media'
TMP = 'build/trailer'
os.makedirs(TMP, exist_ok=True)

# (kind, ...) — film: (start s, end s, speed) ; card: (name, seconds)
SEG = [
    ('card', 'c1', 2.6),
    ('film', 1.2, 7.4, 1.0),
    ('card', 'c2', 2.0),
    ('film', 6.0, 9.2, 1.0),
    ('card', 'c3', 2.2),
    ('film', 10.0, 16.0, 1.25),
    ('film', 16.0, 21.5, 1.0),
    ('card', 'c4', 2.0),
    ('film', 22.0, 29.0, 1.4),
    ('film', 29.0, 36.0, 1.0),
    ('card', 'end', 4.6),
]

def run(cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

# ── picture ──
parts, t, starts = [], 0.0, []
for i, s in enumerate(SEG):
    f = f'{TMP}/p{i:02d}.mp4'
    starts.append(t)
    if s[0] == 'film':
        a, b, sp = s[1], s[2], s[3]
        n = int(round((b - a) * FPS))
        dur = (b - a) / sp
        vf = f'setpts=PTS/{sp},fps={FPS}'
        if i == len(SEG) - 2:
            vf += f',fade=t=out:st={dur - 0.5:.2f}:d=0.5'
        run(['ffmpeg', '-y', '-framerate', str(FPS), '-start_number', str(int(round(a * FPS))), '-i', FR, '-frames:v', str(n),
             '-vf', vf, '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', f])
    else:
        name, dur = s[1], s[2]
        # slow push-in, fade in/out
        z = "zoompan=z='1+0.035*on/{n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={n}:s=1280x720:fps={fps}".format(n=int(dur * FPS), fps=FPS)
        vf = f"scale=2560:1440,{z},fade=t=in:st=0:d=0.35,fade=t=out:st={dur - 0.35:.2f}:d=0.35"
        run(['ffmpeg', '-y', '-loop', '1', '-i', f'build/card-{name}.png', '-t', f'{dur}', '-vf', vf, '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', f])
    parts.append(f)
    t += dur
TOTAL = t
with open(f'{TMP}/list.txt', 'w') as fh:
    fh.writelines(f"file '{os.path.abspath(p)}'\n" for p in parts)
run(['ffmpeg', '-y', '-f', 'concat', '-safe', '0', '-i', f'{TMP}/list.txt', '-c', 'copy', f'{TMP}/picture.mp4'])

def tmap(film_t):
    """Film time → trailer time (first segment that contains it)."""
    for s, st in zip(SEG, starts):
        if s[0] == 'film' and s[1] <= film_t < s[2]:
            return st + (film_t - s[1]) / s[3]
    return None

# ── sound ──
N = int((TOTAL + 0.5) * SR)
L = np.zeros(N); Rr = np.zeros(N)
rng = np.random.default_rng(7)
T = np.arange(N) / SR

def add(sig, at, pan=0.0, gain=1.0):
    i = int(at * SR)
    if i >= N: return
    sig = sig[: N - i] * gain
    L[i:i + len(sig)] += sig * (1 - max(0, pan))
    Rr[i:i + len(sig)] += sig * (1 + min(0, pan))

def env(n, a, d):
    t = np.arange(n) / SR
    return np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / d)

def kick(f0=120, f1=40, d=0.25, dur=0.6):
    n = int(dur * SR); t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.05)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.002, d)

def noise(dur, lp=None):
    x = rng.standard_normal(int(dur * SR))
    if lp:
        a = np.exp(-2 * np.pi * lp / SR); y = np.zeros_like(x); acc = 0.0
        # vectorised one-pole via lfilter-like cumulative trick (chunked)
        for i in range(len(x)):
            acc = a * acc + (1 - a) * x[i]; y[i] = acc
        return y * 3
    return x

def stamp():
    n = noise(0.18, lp=900) * env(int(0.18 * SR), 0.001, 0.05)
    k = kick(150, 45, 0.12, 0.4)
    out = k.copy(); out[: len(n)] += n * 0.5
    return out

def tone(freqs, dur, a=0.05, d=1.0, shape='sine'):
    n = int(dur * SR); t = np.arange(n) / SR; s = np.zeros(n)
    for f in freqs:
        s += np.sin(2 * np.pi * f * t) if shape == 'sine' else (2 * ((f * t) % 1) - 1) * 0.5
    return s / len(freqs) * env(n, a, d)

def click():
    return noise(0.01) * env(int(0.01 * SR), 0.0005, 0.002)

# drone bed with an intensity curve
def curve(x):
    pts = [(0, .25), (2.6, .35), (8.6, 1.0), (8.8, .2), (10.8, .55), (12.8, .0), (14.0, .25), (21.0, .6), (23.2, 1.0), (26.5, .5), (33.5, .45), (40.5, .6), (TOTAL, 0)]
    xs, ys = zip(*pts); return np.interp(x, xs, ys)
inten = curve(T)
dr = np.zeros(N)
for f, g in [(55, 1), (82.4, .7), (110, .5), (164.8, .25)]:
    ph = 2 * np.pi * f * T + 0.4 * np.sin(2 * np.pi * 0.07 * T)
    dr += g * (np.sin(ph) + 0.3 * np.sin(2 * ph) + 0.12 * np.sin(3 * ph))
dr *= 0.07 * (0.35 + inten)
L += dr; Rr += dr * 0.97

# frenzy: accelerating kicks + bot clicks + riser
f0, f1 = starts[1], starts[2]
tk = f0
while tk < f1 - 0.1:
    add(kick(), tk, gain=0.55)
    p = (tk - f0) / (f1 - f0)
    tk += 0.42 - 0.26 * p
for _ in range(900):
    at = f0 + 0.6 + rng.random() * (f1 - f0 - 0.6)
    add(click(), at, pan=rng.uniform(-.8, .8), gain=0.25 * (at - f0) / (f1 - f0))
rz = int((f1 - f0) * SR); tr = np.arange(rz) / SR
riser = np.sin(2 * np.pi * np.cumsum(200 + 1400 * (tr / tr[-1]) ** 2) / SR) * (tr / tr[-1]) ** 2 * 0.12
add(riser, f0); add(riser, f0, gain=0.6, pan=0.4)
add(kick(90, 30, 0.6, 1.5), starts[2], gain=1.0)             # c2 slam
add(tone([1320, 1980], 1.5, 0.002, 0.6), starts[2] + 0.05, gain=0.15)

# shatter + freeze
sh = tmap(6.6); add(noise(0.6) * env(int(0.6 * SR), 0.001, 0.12), sh, gain=0.35); add(kick(200, 60, 0.15), sh, gain=0.5)
fz = tmap(8.0)
add(tone([2637, 3951], 2.4, 0.001, 0.9), fz, gain=0.22)
add(kick(70, 25, 0.8, 2), fz, gain=0.8)
add(stamp(), starts[4] + 0.1, gain=0.8)                       # c3

# orbs landing → stamps
for k in range(24):
    tl = 11.3 + 4.4 * (k / 23) ** 0.78
    tt = tmap(tl)
    if tt: add(stamp(), tt, pan=np.sin(k * 1.7) * 0.6, gain=0.35 + 0.02 * k)
# countdown + vault
for i, c in enumerate([16.5, 17.3, 18.1]):
    add(tone([990 if i < 2 else 1320], 0.25, 0.002, 0.08), tmap(c), gain=0.4)
    add(kick(60, 35, 0.2), tmap(c), gain=0.6)
vo = tmap(18.2)
add(kick(100, 28, 1.0, 3), vo, gain=1.2)
add(noise(2.5) * env(int(2.5 * SR), 0.01, 0.5), vo, gain=0.18)
add(tone([130.8, 196, 261.6, 329.6, 392, 523.3], 5, 0.3, 2.4), vo + 0.05, gain=0.55)
# curve: clearing laser + refund shimmer
add(stamp(), starts[7] + 0.1, gain=0.8)
cl = tmap(25.0)
lz = int(0.9 * SR); tl_ = np.arange(lz) / SR
add(np.sin(2 * np.pi * np.cumsum(3000 - 2400 * tl_ / tl_[-1]) / SR) * env(lz, 0.005, 0.3), cl, gain=0.12)
add(kick(80, 40, 0.3), cl, gain=0.6)
cap = tmap(27.0)
for j in range(40):
    add(tone([1500 + 60 * j], 0.4, 0.002, 0.12), cap + j * 0.035, pan=np.sin(j) * 0.7, gain=0.05)
# launch: coin lands in the pool
lw = tmap(32.6)
add(tone([65.4, 98, 130.8], 6, 0.01, 2.5), lw, gain=0.6)
add(tone([523.3, 659.3, 784], 7, 1.2, 3.5), lw - 0.6, gain=0.18)
add(kick(70, 30, 1.0, 2.5), lw, gain=0.7)
# end card
add(stamp(), starts[10] + 0.15, gain=1.0)
add(tone([261.6, 329.6, 392, 493.9], 4.5, 0.4, 2.2), starts[10] + 0.15, gain=0.35)

# cheap stereo reverb: convolve with a decaying noise tail
ir_n = int(1.6 * SR); ir = rng.standard_normal(ir_n) * np.exp(-np.arange(ir_n) / SR / 0.45); ir[0] = 0
def conv(x):
    n = 1 << int(np.ceil(np.log2(len(x) + ir_n)))
    return np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(ir, n), n)[: len(x)]
L = L + 0.012 * conv(L); Rr = Rr + 0.012 * conv(Rr)
fade = np.clip((TOTAL - T) / 1.2, 0, 1)
L *= fade; Rr *= fade
peak = max(np.abs(L).max(), np.abs(Rr).max()) or 1
st = np.stack([L, Rr], 1) / peak * 0.89
with wave.open(f'{TMP}/score.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((st * 32767).astype('<i2').tobytes())

# ── mux, with film grain added back in ──
run(['ffmpeg', '-y', '-i', f'{TMP}/picture.mp4', '-i', f'{TMP}/score.wav', '-vf', 'noise=alls=2:allf=t',
     '-c:v', 'libx264', '-preset', 'slow', '-crf', '23', '-tune', 'film', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', f'{OUT}/trailer.mp4'])
run(['ffmpeg', '-y', '-ss', f'{starts[10] + 1.5:.2f}', '-i', f'{OUT}/trailer.mp4', '-frames:v', '1', '-q:v', '3', f'{OUT}/trailer-poster.jpg'])
print(f'trailer: {TOTAL:.1f}s')
