"""チェンバロ・アコーディオン・ハーモニカ・オカリナ・バンジョー・スチールドラム・アコギ・男声の録音を測り、more_source.json を作る。gen_instruments.py がこれを読む。表の形は measure_orchestra.py と同じ。
使い方: PYTHONPATH=backend python shared/measure_more.py <配布元ごとのフォルダ(VCSL、ganjo など)が入ったフォルダ>   (numpy scipy soundfile)"""
import json, pathlib, re, sys
from multiprocessing import Pool

import measure_orchestra as M
import numpy as np
import soundfile as sf
from app.services import sfz

ROOT, SPLIT = M.ROOT, M.SPLIT


def spread(f, lay=(1, 127)):
    """録音のある高さの真ん中で、鍵盤を分ける。f: [(録音, 高さ, 順番)]"""
    ks = sorted({n for _, n, _ in f}); lo = {n: (ks[i - 1] + n) // 2 + 1 if i else n - 5 for i, n in enumerate(ks)}; hi = {n: (n + ks[i + 1]) // 2 if i + 1 < len(ks) else n + 5 for i, n in enumerate(ks)}
    return [[rel, n, lo[n], hi[n], *lay, s] for rel, n, s in f]


def named(repo, folder, pat, add):
    d = ROOT / repo; f = []
    for p in sorted((d / folder).glob("*.wav")):
        if m := re.search(pat, p.name): f.append((p.relative_to(d).as_posix(), M.note(m[1], m[2], add), 0))
    return d, f


def packed(folder, name):
    """配布元のSFZの割り当てとループをそのまま使う(離した時の音は使わない)。"""
    d = ROOT / "fp"; base = next(d.glob(folder)); t = next(base.glob(name)).read_text(encoding="utf-8"); rows, given = [], {}
    for r in sfz.parse(t):
        if r.get("trigger") == "release": continue
        n = sfz.note(r["key"]) if "key" in r else sfz.note(r["pitch_keycenter"]); rel = f"{base.name}/{r['sample']}"; given[rel] = (int(r["loop_start"]), int(r["loop_end"])); rows.append([rel, n, sfz.note(r.get("lokey", str(n))), sfz.note(r.get("hikey", str(n))), 1, 127, 0])
    return (d, rows), True, given


def banjo():
    """1つの高さに録音が何本もある。途中で切れているものを除き、長い順に2本までを交互に鳴らす。"""
    d = ROOT / "ganjo"; by = {}
    for r in sfz.parse((d / "ganjo.sfz").read_text(encoding="utf-8")):
        rel = r["sample"].replace("\\", "/"); x, sr = sf.read(d / rel, always_2d=True); n = sr // 20; q = np.sqrt((x ** 2).mean(1)); tail = 20 * np.log10(q[-n:].mean() / q[:sr // 2].max() + 1e-9); by.setdefault(sfz.note(r.get("pitch_keycenter") or r.get("key") or r["hikey"]), {})[rel] = (tail < -40, len(x) / sr)
    f = []
    for n, c in by.items():
        ok = sorted((k for k, v in c.items() if v[0]), key=lambda k: -c[k][1])[:2] or [max(c, key=lambda k: c[k][1])]; f += [(k, n, j + 1 if len(ok) > 1 else 0) for j, k in enumerate(ok)]
    return (d, spread(f)), False, {}


def steel():
    """強さ5段のうち3段、1段につき2本までを使う。"""
    d = ROOT / "jlearman.SteelDrum"; by = {}
    for r in sfz.parse((d / "jSteelDrum-noxfade.sfz").read_text(encoding="utf-8").split("<curve>")[0]):
        if (v := {1: 0, 65: 1, 113: 2}.get(int(r["lovel"]))) is not None: by.setdefault((v, sfz.note(r["key"]) if "key" in r else sfz.note(r["pitch_keycenter"])), []).append("flac/" + r["sample"])
    return (d, [x for v in range(3) for x in spread([(k, n, j + 1 if len(c) > 1 else 0) for (w, n), c in by.items() if w == v for j, k in enumerate(sorted(c)[-2:])], SPLIT[3][v])]), False, {}


def guitar():
    """マイクの録音(ピックアップの録音は使わない)。強さ4段のうち上の3段。"""
    d = ROOT / "karoryfer.shinyguitar"; f = lambda v: [(p.relative_to(d).as_posix(), sfz.note(p.name.split("_")[0]), 0) for p in sorted((d / "Samples/acoustic").glob(f"[a-g]*_vl{v}_rr1_1.wav"))]
    return (d, [x for v in (2, 3, 4) for x in spread(f(v), SPLIT[3][v - 2])]), False, {}


def src(i):
    if i == "acoustic.harpsichord": d, f = named("VCSL", "Chordophones/Zithers/Harpsichord, French/Sustains", r"Normal_([A-G]#?)(\d)_rr1", 24); return (d, spread(f)), False, {}
    if i == "wind.harmonica": d, f = named("VCSL", "Aerophones/Free Aerophones/Harmonica-Hohner-Super64/Sustains/Normal", r"Normal _([A-G]#?)(\d)", 24); return (d, spread(f)), True, {}
    if i == "organ.accordion": return packed("Button*", "PRESET*.sfz")
    if i == "wind.ocarina": return packed("Ocarina*", "*.sfz")
    if i == "guitar.banjo": return banjo()
    if i == "mallet.steel_drum": return steel()
    if i == "guitar.steel": return guitar()
    d = ROOT / "legato_vocal_tutorial"; return (d, spread([(p.relative_to(d).as_posix(), sfz.note(p.stem.split("_")[-1]) - 12, 0) for p in sorted((d / "Samples/vowel_sustain/a").glob("*.wav"))])), True, {}   # ファイル名は、鳴る高さより1オクターブ上


def run(i): return M.build(i, *src(i))


if __name__ == "__main__":
    with Pool(8) as p: res = p.map(run, ["choir.male", "acoustic.harpsichord", "mallet.steel_drum", "wind.harmonica", "guitar.steel", "guitar.banjo", "wind.ocarina", "organ.accordion"], 1)
    for _, _, t in res: print(t)
    pathlib.Path(__file__).with_name("more_source.json").write_text(json.dumps({i: d for i, d, _ in res}, ensure_ascii=False, separators=(",", ":")).replace('],["', '],\n["') + "\n", encoding="utf-8", newline="\n")
