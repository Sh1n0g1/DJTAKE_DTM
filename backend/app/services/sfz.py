"""SFZ(鍵盤・強さ・ループと録音ファイルの対応表)を内部ゾーン定義に変換する。"""
import re
from collections import Counter
from pathlib import Path

NOTE = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
# 解釈して内部定義に反映するopcode
KNOWN = {"sample", "key", "lokey", "hikey", "pitch_keycenter", "lovel", "hivel", "lorand", "hirand", "seq_length", "seq_position", "loop_mode", "loopmode", "loop_start", "loopstart", "loop_end", "loopend",
         "offset", "end", "volume", "pan", "tune", "transpose", "amp_veltrack", "ampeg_release", "cutoff", "fil_type", "resonance", "pitch_keytrack", "default_path", "trigger", "width", "ampeg_attack", "ampeg_decay", "ampeg_sustain"}
# 音に影響しない(または既定値と同じ)ので無視してよいもの
HARMLESS = {"sw_label", "sw_default", "global_label", "group_label", "region_label", "master_label", "polyphony", "bend_up", "bend_down", "ampeg_dynamic"}


def note(v: str) -> int:
    v = v.strip().lower()
    if re.fullmatch(r"-?\d+", v): return int(v)
    m = re.fullmatch(r"([a-g])([#b]?)(-?\d+)", v)
    if not m: raise ValueError(f"音名を解釈できません: {v}")
    return NOTE[m[1]] + {"#": 1, "b": -1, "": 0}[m[2]] + (int(m[3]) + 1) * 12  # C4=60


def parse(text: str) -> list[dict]:
    """<global>/<master>/<group>/<region> の継承を解決したregionの一覧。"""
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S); text = re.sub(r"//[^\n]*", "", text)
    defs = dict(re.findall(r"#define\s+(\$\w+)\s+(\S+)", text)); text = re.sub(r"#define\s+\$\w+\s+\S+", "", text)
    if "#include" in text: raise ValueError("#includeには対応していません")
    for k in sorted(defs, key=len, reverse=True): text = text.replace(k, defs[k])
    order, scope, out = ["control", "global", "master", "group", "region"], {}, []
    for head, body in re.findall(r"<(\w+)>([^<]*)", text):
        # 値(特にファイル名)は空白を含み得る。次の「名前=」か行末までを値とする
        ops = {k.lower(): v.strip() for k, v in re.findall(r"(\w+)=(.*?)(?=\s+\w+=|\s*\n|\s*$)", body)}
        if head not in order: scope.setdefault("_other", Counter())[head] += 1; continue
        i = order.index(head); scope[head] = ops
        for k in order[i + 1:]: scope.pop(k, None)
        if head == "region":
            r = {k: v for h in order for k, v in scope.get(h, {}).items()}
            if ops or "sample" in r: out.append(r)  # 中身も継承した録音も無い <region> は音を出さないので読み飛ばす
    if x := scope.get("_other"): raise ValueError(f"未対応のヘッダー: {dict(x)}")
    return out


def convert(path: Path, probe, keys: tuple[int, int] = (0, 127)) -> dict:
    """probe(file)->(frames, sample_rate)。keysの外の鍵盤は読み飛ばす。返り値: zones, files, report。フレームは48kHz換算(ループ点は小数のまま保つ)。"""
    root = path.parent.resolve(); regions = parse(path.read_text(encoding="utf-8", errors="replace")); zones, files, ids, missing, notes = [], {}, {}, [], []
    used = Counter(k for r in regions for k in r); unsupported = {k: n for k, n in used.items() if k not in KNOWN | HARMLESS}
    for r in regions:
        if r.get("trigger", "attack") != "attack": unsupported[f"trigger={r['trigger']}"] = unsupported.get(f"trigger={r['trigger']}", 0) + 1; continue
        if "sample" not in r: missing.append("(sampleなし)"); continue
        key = note(r["key"]) if "key" in r else None; lo, hi = (key, key) if key is not None else (note(r.get("lokey", "0")), note(r.get("hikey", "127")))
        if hi < keys[0] or lo > keys[1]: continue
        rel = (r.get("default_path", "") + r["sample"]).replace("\\", "/"); f = (root / rel).resolve()
        if not f.is_relative_to(root) or not f.is_file(): missing.append(rel); continue
        if rel not in ids:
            fid = re.sub(r"[^A-Za-z0-9_-]", "_", re.sub(r"\.\w+$", "", rel.split("samples/")[-1])); base, n = fid, 2
            while fid in files: fid = f"{base}_{n}"; n += 1
            fr, sr = probe(f); ids[rel] = fid; files[fid] = {"source": rel, "source_frames": fr, "source_rate": sr, "size": f.stat().st_size, "frames": round(fr * 48000 / sr)}
        fid = ids[rel]; k = 48000 / files[fid]["source_rate"]; num = lambda a, d: float(r.get(a, d))
        mode = r.get("loop_mode", r.get("loopmode", "no_loop")); ls, le = r.get("loop_start", r.get("loopstart")), r.get("loop_end", r.get("loopend"))
        if r.get("fil_type", "lpf_2p") != "lpf_2p" and "cutoff" in r: unsupported[f"fil_type={r['fil_type']}"] = unsupported.get(f"fil_type={r['fil_type']}", 0) + 1
        if num("ampeg_sustain", 100) != 100: unsupported["ampeg_sustain"] = unsupported.get("ampeg_sustain", 0) + 1  # 100%なら減衰(decay)は音に影響しない
        if num("width", 100) != 100: unsupported["width"] = unsupported.get("width", 0) + 1
        loop = mode in ("loop_continuous", "loop_sustain") and ls is not None and le is not None
        zones.append({"file": fid, "key_low": max(lo, keys[0]), "key_high": min(hi, keys[1]),
                      "vel_low": int(num("lovel", 1)) or 1, "vel_high": int(num("hivel", 127)), "root": note(r["pitch_keycenter"]) if "pitch_keycenter" in r else key if key is not None else 60,
                      "tune": num("tune", 0) + 100 * num("transpose", 0), "gain": num("volume", 0), "pan": num("pan", 0) / 100, "key_track": num("pitch_keytrack", 100) != 0,
                      "rand_low": num("lorand", 0), "rand_high": num("hirand", 1), "seq": int(num("seq_position", 1)), "seq_len": int(num("seq_length", 1)),
                      "start": round(num("offset", 0) * k), "end": round((num("end", -1) + 1) * k) if "end" in r else 0,
                      # SFZのloop_endはその点を含むので+1する
                      "loop": loop, "loop_start": float(ls) * k if loop else 0, "loop_end": (float(le) + 1) * k if loop else 0,
                      "veltrack": num("amp_veltrack", 100), "attack_ms": num("ampeg_attack", 0) * 1000, "release_ms": num("ampeg_release", .001) * 1000, "cutoff": num("cutoff", 0), "resonance": round(.7071 * 10 ** (num("resonance", 0) / 20), 4), "one_shot": mode == "one_shot"})
    if mode_other := {r.get("loop_mode") for r in regions} - {None, "no_loop", "one_shot", "loop_continuous", "loop_sustain"}: unsupported["loop_mode"] = len(mode_other)
    if not zones: missing.append("(有効なregionがありません)")
    ok = not unsupported and not missing
    return {"zones": zones, "files": files, "report": {"ok": ok, "regions": len(regions), "files": len(files), "opcodes": dict(used), "ignored": sorted(set(used) & HARMLESS), "unsupported": unsupported, "missing_files": sorted(set(missing))}}


def merge(a: dict, b: dict) -> dict:
    """同じフォルダにある2つのSFZの変換結果を1つにまとめる。"""
    x, y = a["report"], b["report"]; add = lambda k: dict(Counter(x[k]) + Counter(y[k])); files = {**a["files"], **b["files"]}
    if len(files) != len(a["files"]) + len(b["files"]) and any(a["files"][k]["source"] != b["files"][k]["source"] for k in a["files"].keys() & b["files"].keys()): raise ValueError("録音の名前が重なっています")
    return {"zones": a["zones"] + b["zones"], "files": files, "report": {"ok": x["ok"] and y["ok"], "regions": x["regions"] + y["regions"], "files": len(files), "opcodes": add("opcodes"), "ignored": sorted({*x["ignored"], *y["ignored"]}), "unsupported": add("unsupported"), "missing_files": sorted({*x["missing_files"], *y["missing_files"]})}}
