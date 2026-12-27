"""REST APIだけでKawaii Future Bassのデモ曲を作り、WAVに書き出す例。標準ライブラリのみ。

    WAVEFORGE_API_TOKEN=$(docker compose exec -T backend cat /data/api_token) python examples/kawaii_future_bass.py
"""
import json
import os
import sys
import urllib.request

BASE = os.environ.get("WAVEFORGE_URL", "http://127.0.0.1:5041") + "/api/v1"
TOKEN = os.environ.get("WAVEFORGE_API_TOKEN") or sys.exit("WAVEFORGE_API_TOKEN を設定してください")
B, Q = 3840, 960  # 1小節 / 4分音符 (tick)


def call(method, path, body=None):
    r = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", "X-Actor": "api"})
    try:
        with urllib.request.urlopen(r, timeout=300) as f: return json.loads(f.read() or b"null")
    except urllib.error.HTTPError as e: sys.exit(f"{method} {path}: {e.code} {e.read().decode()}")


pid = call("POST", "/projects", {"name": "Candy Overdrive (Demo)", "bpm": 150, "key": "F", "scale": "major"}); doc, pid = pid["document"], pid["id"]
MASTER, LIMITER = next((i, next(e for e, f in t["effects"].items() if f["type"] == "limiter")) for i, t in doc["tracks"].items() if t["type"] == "master")
cmds = []
def cmd(t, **p): cmds.append({"type": t, "parameters": p}); return len(cmds) - 1
def track(name, inst, vol=0.0, pan=0.0, **params):
    i = cmd("load_instrument", instrument_id=inst, name=name, params=params); t = f"${i}.track_id"
    cmd("update_track", track_id=t, volume_db=vol, pan=pan); return t
def clip(t, name, start, bars, notes): cmd("create_midi_clip", track_id=t, name=name, start=start * B, length=bars * B, notes=[{"pitch": p, "start": round(s), "duration": round(d), "velocity": min(127, max(1, round(v)))} for p, s, d, v in notes])

# IVmaj9 - V6 - iii7 - vi9 (F major)。トップの音をなるべく動かさない配置
CH = [[58, 62, 65, 69, 72], [60, 64, 67, 69, 72], [57, 60, 64, 67, 72], [57, 62, 65, 69, 76]]
ROOT = [34, 36, 33, 38]
INTRO, DROP, BREAK, DROP2, END = 0, 8, 16, 20, 28

cmd("create_track", type="group", name="Music Bus", id="grp_music"); cmd("create_track", type="fx", name="Reverb", id="fx_rev"); cmd("create_track", type="fx", name="Delay", id="fx_dly")
cmd("add_effect", track_id="fx_rev", type="reverb", mix=1, params={"decay": 2.6, "low_cut": 300}); cmd("add_effect", track_id="fx_dly", type="delay", mix=1, params={"feedback": .4, "low_cut": 400})
drums = track("Drums", "drums.pop", -2); saw = track("Supersaw", "future.saw", -7); pad = track("Pad", "future.pad", -15); sub = track("Sub", "future.sub", -8); pico = track("Pico Arp", "chip.pico", -15, .2); bell = track("Bell", "kawaii.bell", -11, -.1); lead = track("Hyper Lead", "hyper.lead", -13); glitch = track("Glitch", "hyper.glitch", -18, -.3)

# ドロップのコード: 2小節で1つの跳ねるリズム。長いコードの隙間に短い刻み
def stabs(bars):
    out = []
    for b in range(bars):
        c = CH[b % 4]; hits = [(0, 1.4), (1.5, .45), (2.25, .7), (3, .9)] if b % 2 == 0 else [(0, .7), (.75, .7), (1.5, 1.3), (3, .22), (3.25, .22), (3.5, .45)]
        out += [(p, (b * 4 + a) * Q, d * Q, 104 if a == 0 else 90) for a, d in hits for p in c]
    return out
for at, n in ((DROP, 8), (DROP2, 8)):
    clip(saw, "Drop Chords", at, n, stabs(n))
    clip(sub, "Sub", at, n, [(ROOT[b % 4] + (12 if o else 0), (b * 4 + a) * Q, d * Q, 112) for b in range(n) for a, d, o in ((0, 1.4, 0), (1.5, 1.4, 0), (3, .45, 1), (3.5, .45, 0))])
    clip(lead, "Lead", at, n, [(p, (b * 4 + a) * Q, d * Q, 92 + 14 * (a == 0)) for b in range(n) for p, a, d in ([(84, 0, .7), (81, .75, .7), (79, 1.5, .45), (81, 2, .9), (77, 3, .45), (79, 3.5, .45)] if b % 2 == 0 else [(81, 0, 1.4), (76, 1.5, .45), (77, 2, .45), (79, 2.5, .45), (84, 3, .9)])])
    d = []
    for b in range(n):  # ハーフタイムのスネア + 細かいハット
        d += [(36, b * B, Q / 2, 122), (36, b * B + 1.5 * Q, Q / 2, 108), (38, b * B + 2 * Q, Q / 2, 120), (39, b * B + 2 * Q, Q / 2, 100)]
        d += [(42, b * B + k * Q / 2, Q / 4, 84 if k % 2 else 64) for k in range(8)] + [(46, b * B + 3.5 * Q, Q / 2, 72)]
        if b % 4 == 3: d += [(42, b * B + (3 + k / 6) * Q, Q / 8, 60 + 8 * k) for k in range(6)] + [(36, b * B + 3.25 * Q, Q / 4, 104)]
    clip(drums, "Drop Beat", at, n, d)
    clip(glitch, "Glitch Fill", at, n, [(72 + 5 * k, (b * 4 + 3.5 + k / 8) * Q, Q / 10, 90) for b in (1, 3, 5, 7) for k in range(4)])
# イントロ/ブレイク: パッド + チップチューンのアルペジオ + ベル
for at, n in ((INTRO, 8), (BREAK, 4)):
    clip(pad, "Pad", at, n, [(p, b * B, B * .98, 80) for b in range(n) for p in CH[b % 4]])
    clip(bell, "Bell", at, n, [(p, (b * 4 + a) * Q, .9 * Q, 88) for b in range(n) for p, a in ([(77, 0), (81, 1), (84, 1.5), (79, 3)] if b % 2 == 0 else [(76, 0), (79, .75), (81, 1.5), (72, 3)])])
for at, n in ((INTRO + 4, 4), (DROP, 8), (BREAK, 4), (DROP2, 8)):
    clip(pico, "Pico Arp", at, n, [(CH[b % 4][(k * 2) % 5] + 12, b * B + k * Q / 4, Q / 5, 96 if k % 4 == 0 else 70) for b in range(n) for k in range(16)])
# ビルドアップ: 刻みが倍になるスネアロールと逆再生クラップ
for bar in (6, 18):
    clip(drums, "Build", bar, 2, [(38, k * Q / 2, Q / 4, 56 + 4 * k) for k in range(8)] + [(38, B + k * Q / 4, Q / 8, 80 + 3 * k) for k in range(14)] + [(49, B + 2 * Q, 2 * Q, 100)])
clip(saw, "Last Chord", END, 1, [(p, 0, B * .9, 100) for p in CH[0]]); clip(drums, "Last Hit", END, 1, [(36, 0, Q, 122), (39, 0, Q, 100)])

for t in (saw, pad, pico, bell, lead): cmd("update_track", track_id=t, output="grp_music")
for t, r, dl in ((saw, -16, None), (bell, -9, -12), (pico, -15, -14), (lead, -13, -11), (pad, -12, None)):
    cmd("add_send", track_id=t, target="fx_rev", level_db=r)
    if dl is not None: cmd("add_send", track_id=t, target="fx_dly", level_db=dl)
cmd("add_effect", track_id=saw, type="ott", preset="Future Bass", mix=.6); cmd("add_effect", track_id=saw, type="eq", params={"hp_on": True, "hp_freq": 140, "high_gain": 2})
cmd("add_effect", track_id="grp_music", type="pump", preset="4-on-the-floor", params={"depth": .55}); cmd("add_effect", track_id=lead, type="distortion", params={"drive": 9, "output": -4}, mix=.5)
cmd("add_effect", track_id=drums, type="saturation", mix=.4)
cmd("set_automation", track_id=pad, param="volume", points=[{"tick": 0, "value": -20}, {"tick": 6 * B, "value": -13}, {"tick": 8 * B - 1, "value": -13}])
# マスター: 帯域を明るくし、クリップで頭を潰してからリミッターで持ち上げる(音割れ気味の質感)
cmd("add_effect", track_id=MASTER, type="eq", index=0, params={"high_gain": 3.5, "mid2_gain": 1.5}); cmd("add_effect", track_id=MASTER, type="distortion", index=1, params={"mode": "hard", "drive": 9, "output": -1})
cmd("update_effect", effect_id=LIMITER, params={"gain": 4, "ceiling": -2})
for n, b in (("Intro", INTRO), ("Drop 1", DROP), ("Break", BREAK), ("Drop 2", DROP2)): cmd("add_marker", tick=b * B, name=n)
cmd("set_loop", enabled=False, start=DROP * B, end=(DROP + 8) * B)

r = call("POST", f"/projects/{pid}/commands", {"commands": cmds, "label": "デモ曲を作成"}); print(f"{len(cmds)}コマンドを1回で実行 (revision {r['revision']}, Undo 1回で戻せます)")
job = call("POST", f"/projects/{pid}/render", {"format": "wav24", "include_tail": True})
while job["status"] in ("queued", "running"): job = call("GET", f"/jobs/{job['id']}?wait=30")
if job["status"] != "done": sys.exit(f"書き出し失敗: {job['error']}")
a = job["result"]["analysis"]; print(f"プロジェクト: {pid}\n書き出し: {BASE[:-7]}{job['result']['url']}  {job['result']['duration_sec']:.1f}秒\n" + "  ".join(f"{k}={a[k]}" for k in ("lufs_integrated", "peak_dbfs", "true_peak_dbtp", "clipping_count", "crest_factor_db", "stereo_correlation")) + f"\n帯域: {a['band_energy_db']}")
