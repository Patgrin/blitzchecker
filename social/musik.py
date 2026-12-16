"""Baut aus den Suno-Stems von „Blitz im Bauch“ die Musik für die Reels, ohne die beiden Gesangsspuren.

Jede Fassung beginnt mit dem echten Anfang, springt an einer passenden Stelle um ganze Takte weiter
und endet mit dem echten Schluss. Ergebnis in social/musik/ (nicht im Repo), reels.mjs nimmt es automatisch:
  kurz.wav / lang.wav und takt.json (Länge und betonte Stellen, auf die die Szenenwechsel gelegt werden)
Aufruf:  python social/musik.py "C:/Users/Pat/Downloads/Blitz im Bauch Stems"      (braucht numpy und ffmpeg)
"""
import glob, json, os, re, subprocess, sys
import numpy as np

FF = os.environ.get('FFMPEG', 'C:/Users/Pat/Projekte/GrumpyScampi/.venv/Lib/site-packages/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe')
R = 48000
ENDE = 39.45                                                   # Sekunde, in der das Lied ausgeklungen ist
FINALE = 34.15                                                 # Akzent vor dem Schluss, hier erscheint die Endkarte
SCHNITTE = {'kurz': (12.98, 32.02), 'lang': (17.21, 32.02)}    # (hier raus, dort wieder rein): 9 bzw. 7 Takte Sprung
LAUT = -16                                                     # Ziel-Lautheit in LUFS

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'musik')
os.makedirs(out, exist_ok=True)

def lesen(f):
    raw = subprocess.run([FF, '-loglevel', 'error', '-i', f, '-ac', '2', '-ar', str(R), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)

spuren = [f for f in glob.glob(os.path.join(sys.argv[1], '*.mp3')) if 'vocals' not in f.lower()]
assert spuren, 'Keine Instrumentalspuren gefunden'
teile = [lesen(f) for f in spuren]
n = min(map(len, teile))
lied = sum(t[:n] for t in teile)
print('Spuren:', ', '.join(sorted(os.path.basename(f)[:-4] for f in spuren)))

def betonungen(x):
    m, h, w = x.mean(1), 240, np.hanning(1024)
    F = np.log1p(np.abs(np.array([np.fft.rfft(w * m[i:i + 1024]) for i in range(0, len(m) - 1024, h)])))
    o = np.maximum(0, np.diff(F, axis=0)).sum(1)
    k = 12                                                     # je 60 ms nur die stärkste Stelle
    return [[round((i + 1) * h / R + 0.016, 3), round(float(o[i] / o.max()), 3)] for i in range(k, len(o) - k) if o[i] == o[i - k:i + k + 1].max() and o[i] > o.mean()]

takt = {}
for name, (raus, rein) in SCHNITTE.items():
    a, b, q, s = int(raus * R), int(rein * R), int(.25 * R), int(.03 * R)
    ref = lied[a - q:a + q].mean(1)                            # Übergang auf den Abtastwert genau einpassen
    b += max(range(-s, s, 4), key=lambda d: np.corrcoef(ref, lied[b + d - q:b + d + q].mean(1))[0, 1])
    f = int(.02 * R); r = np.linspace(0, np.pi / 2, 2 * f)[:, None]
    mitte = lied[a - f:a + f] * np.cos(r) + lied[b - f:b + f] * np.sin(r)
    x = np.vstack([lied[:a - f], mitte, lied[b + f:int(ENDE * R)]])
    roh = x.astype(np.float32).tobytes()
    ein = [FF, '-hide_banner', '-nostats', '-y', '-f', 'f32le', '-ar', str(R), '-ac', '2', '-i', '-']
    i = float(re.findall(r'I:\s+(-?[\d.]+) LUFS', subprocess.run(ein + ['-af', 'ebur128', '-f', 'null', '-'], input=roh, capture_output=True).stderr.decode('utf-8', 'replace'))[-1])
    subprocess.run(ein + ['-af', f'volume={LAUT - i}dB,alimiter=limit=0.84:level=0,afade=t=out:st={len(x) / R - .25:.3f}:d=0.25', os.path.join(out, name + '.wav')], input=roh, capture_output=True, check=True)
    schlag = betonungen(x)
    finale = max((s for s in schlag if abs(s[0] - (FINALE - (b - a) / R)) < .25), key=lambda s: s[1])[0]
    takt[name] = {'sec': round(len(x) / R, 3), 'finale': finale, 'schlag': schlag}
    print(f"{name}: {len(x) / R:.1f} s, Sprung {(b - a) / R:.3f} s, Lautheit {i:.1f} auf {LAUT} LUFS, Endkarte bei {finale:.2f} s")
json.dump(takt, open(os.path.join(out, 'takt.json'), 'w'))
