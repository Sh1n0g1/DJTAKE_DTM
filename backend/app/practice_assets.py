"""チュートリアル用の練習素材を作る。歌2本のほかは合成で、乱数の種を固定してあるので、何度作っても同じ音になる。

    python -m app.practice_assets <出力フォルダ>

歌(voice_female / voice_male)だけは、人が歌った録音(app/voice/、CC BY 4.0)を使う。出典はCREDITS.md。画面の数字も自前で描くので、フォントに依存しない。
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 48000
VERSION = 2  # フォルダの版。素材ごとの版は各素材の version(無ければ1)。中身を変えた素材だけ上げる
FPS, W, H = 25, 640, 360
sec = lambda v: int(round(v * SR))
db = lambda v: 10 ** (v / 20)
zeros = lambda s: np.zeros(sec(s))


def note(f, s, a=.008, r=.03, harmonics=(1, .28, .1)):
    """ピークが1になる、減衰しない短い音"""
    t = np.arange(sec(s)) / SR; x = sum(h * np.sin(2 * np.pi * f * (k + 1) * t) for k, h in enumerate(harmonics)); x /= np.abs(x).max()
    i, o = sec(a), sec(r); e = np.ones(len(x)); e[:i] = np.sin(np.linspace(0, np.pi / 2, i)) ** 2; e[-o:] = np.sin(np.linspace(np.pi / 2, 0, o)) ** 2; return x * e


def five():
    """大きさの違う5音。3番は途中に60msの休み、4番は立ち上がりが遅い。4番と5番の間に小さな雑音。"""
    parts, sounds, at, extra = [zeros(.3)], [], sec(.3), {}
    def put(x):
        nonlocal at
        parts.append(x); at += len(x); return at
    for i, (f, level) in enumerate([(261.63, -9), (329.63, -15), (392.0, -22), (440.0, -12), (523.25, -30)]):
        a = at
        if i == 2:
            put(note(f, .145) * db(level)); extra["rest"] = [at, at + sec(.06)]; put(zeros(.06)); put(note(f, .145) * db(level))
        elif i == 3:
            x = note(f, .35) * db(level); n = sec(.12); x[:n] *= db(np.linspace(-60, 0, n)); put(x)
        else: put(note(f, .35) * db(level))
        sounds.append({"n": i + 1, "start": a, "end": at, "peak_dbfs": level})
        if i == 3:
            put(zeros(.28)); a = at; put(np.random.default_rng(7).normal(0, db(-55), sec(.08))); extra["noise"] = [a, at]; put(zeros(.28))
        else: put(zeros(.35))
    return np.concatenate(parts), {"sounds": sounds, **extra}


def voice(pitches, s):
    """声のように倍音とビブラートのある旋律。録音の代わりに使う。"""
    out = []
    for p in pitches:
        n = sec(s); t = np.arange(n) / SR; f = 440 * 2 ** ((p - 69) / 12) * (1 + .006 * np.sin(2 * np.pi * 5.5 * t) * np.clip(t * 4, 0, 1)); ph = 2 * np.pi * np.cumsum(f) / SR; x = np.zeros(n)
        for k in range(1, 14):
            fk = 440 * 2 ** ((p - 69) / 12) * k; x += np.sin(k * ph) * sum(g * np.exp(-((fk - c) / w) ** 2) for c, w, g in ((750, 260, 1), (1200, 300, .6), (2700, 500, .2), (300, 300, .4)))
        e = np.minimum(1, t / .03) * np.minimum(1, (s - t) / .06); out.append(x * e)
    x = np.concatenate(out); return x / np.abs(x).max()


def hit():
    """音程の決まらない打音"""
    t = np.arange(sec(.22)) / SR; n = np.random.default_rng(3).normal(0, 1, len(t)); x = n * np.exp(-t * 55) + .5 * np.random.default_rng(5).normal(0, 1, len(t)) * np.exp(-t * 18) * .4
    x *= np.minimum(1, t / .001); return x / np.abs(x).max() * db(-8)


VOICE_CREDIT = {
    "title": "VocalSet: A Singing Voice Dataset (1.2)", "author": "Julia Wilkins, Prem Seetharaman, Alison Wahl, Bryan Pardo", "license": "CC BY 4.0", "license_url": "https://creativecommons.org/licenses/by/4.0/",
    "url": "https://zenodo.org/records/1442513", "changes": "冒頭の2フレーズの切り出し、44.1kHzから48kHzへの変換、全体の音量の調整"}


def singing(name, bpm, first_beat, voice):
    """人が歌った加工前の録音。曲は「Row, Row, Row Your Boat」(Public Domain)の前半で、4/4の4小節ぶん(1音節の最小単位は1拍の2/3)。
    bpm は歌から測った平均で、メトロノームには合っていない(±70msほど揺れる)。first_beat は1拍目のフレーム。"""
    x, sr = sf.read(Path(__file__).parent / "voice" / f"{name}.flac", dtype="float64"); assert sr == SR
    return x, {"voice": voice, "bpm": bpm, "key": "C", "scale": "major", "first_beat": first_beat, "bars": 4, "credit": VOICE_CREDIT}


def build():
    x, info = five(); clicks = np.zeros(len(x)); c = note(1500, .03, .002, .02) * db(-14)
    for a in range(0, len(x) - len(c), sec(.5)): clicks[a:a + len(c)] += c
    return {
        "five": ("練習素材 5つの音", x, info),
        "clicks": ("練習素材 クリック", clicks, {}),
        "tone": ("練習素材 単音(A4)", np.concatenate([note(440, 1.5, .02, .15) * db(-12)]), {"hz": 440}),
        "silence": ("練習素材 無音", zeros(1.5), {}),
        "hit": ("練習素材 打音", hit(), {}),
        "take": ("練習素材 録音の代わり", np.concatenate([zeros(1), voice([64, 67, 69, 67, 64, 62, 60, 62], .5) * db(-12), zeros(1)]), {"voice": [sec(1), sec(5)]}),
        "voice_female": ("練習素材 歌(女声)", *singing("voice_female", 115.8, 5313, [6224, 387840])),
        "voice_male": ("練習素材 歌(男声)", *singing("voice_male", 131.9, 10402, [5661, 344159])),
    }


SEG = {1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc", 5: "afgcd"}
def digit(img, n, x, y, w, h, t, col):
    m = h // 2; box = {"a": (0, 0, w, t), "g": (0, m - t // 2, w, t), "d": (0, h - t, w, t), "f": (0, 0, t, m), "b": (w - t, 0, t, m), "e": (0, m, t, m), "c": (w - t, m, t, m)}
    for s in SEG[n]: a, b, c, d = box[s]; img[y + b:y + b + d, x + a:x + a + c] = col


def video(path: Path, x, clicks, sounds):
    """波形・再生位置・いま鳴っている音の番号が見える動画。音声は2本(1: 5つの音、2: クリック)。"""
    y0, hh = 180, 150; base = np.full((H, W, 3), (24, 27, 32), np.uint8); base[y0:y0 + hh] = (36, 40, 47); env = np.array([np.abs(s).max(initial=0) for s in np.array_split(x, W)]); px = lambda f: int(f / len(x) * (W - 1))
    owner = np.zeros(W, int)
    for s in sounds: owner[px(s["start"]):px(s["end"]) + 1] = s["n"]
    for i, e in enumerate(env):
        v = int((max(0, 1 + 20 * np.log10(max(e, 1e-4)) / 60)) * hh / 2); base[y0 + hh // 2 - v:y0 + hh // 2 + v + 1, i] = (88, 166, 255) if owner[i] else (90, 98, 112)
    for s in sounds: digit(base, s["n"], (px(s["start"]) + px(s["end"])) // 2 - 6, y0 - 28, 13, 22, 3, (156, 166, 181))
    frames = []
    for i in range(int(np.ceil(len(x) / SR * FPS))):
        f = i / FPS * SR; im = base.copy(); im[y0 - 34:y0 + hh, px(min(f, len(x))):px(min(f, len(x))) + 2] = (239, 83, 80)
        if s := next((s for s in sounds if s["start"] <= f < s["end"]), None): digit(im, s["n"], W // 2 - 32, 18, 64, 110, 14, (102, 187, 106))
        frames.append(im.tobytes())
    tmp = [path.with_name(n) for n in ("a0.wav", "a1.wav")]
    for p, a in zip(tmp, (x, clicks)): sf.write(p, a, SR, subtype="PCM_24")
    subprocess.run(["ffmpeg", "-hide_banner", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "pipe:0", "-i", str(tmp[0]), "-i", str(tmp[1]),
                    "-map", "0:v", "-map", "1:a", "-map", "2:a", "-c:v", "libvpx", "-b:v", "600k", "-g", "25", "-pix_fmt", "yuv420p", "-c:a", "libopus", "-b:a", "128k", "-metadata:s:a:0", "title=Five sounds", "-metadata:s:a:1", "title=Click only",
                    "-fflags", "+bitexact", "-f", "webm", str(path)], input=b"".join(frames), check=True, timeout=120)
    for p in tmp: p.unlink()


def write(out: Path):
    out.mkdir(parents=True, exist_ok=True); items = build(); man = {"version": VERSION, "sample_rate": SR, "materials": {}}
    for k, (name, x, info) in items.items():
        sf.write(out / f"{k}.wav", x.astype(np.float32), SR, subtype="FLOAT"); man["materials"][k] = {"name": name, "frames": len(x), **info}
    video(out / "practice-video.webm", items["five"][1], items["clicks"][1], items["five"][2]["sounds"])
    (out / "manifest.json").write_text(json.dumps(man, ensure_ascii=False, indent=1), encoding="utf-8"); return man


if __name__ == "__main__":
    write(Path(sys.argv[1] if len(sys.argv) > 1 else "practice")); print("ok")
