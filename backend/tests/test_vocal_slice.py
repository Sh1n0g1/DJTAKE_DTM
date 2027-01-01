"""PROMPT 29.1 歌の分割(音節・フレーズ)と、練習用の歌。合成の声は、声帯の波を母音の形のフィルターに通して作る。"""
import numpy as np
import pytest
import scipy.signal as ss
from test_slicer import BASE, cat, ok, quiet, sec, tone, upload

from app.config import SPEC, SR
from app.dsp import slicer as D
from app.practice_assets import build

V = "/api/v1"
VOWEL = {"a": (800, 1250, 2700), "i": (300, 2300, 3000), "u": (350, 1300, 2400), "e": (500, 1900, 2600), "o": (480, 850, 2600)}
rng = lambda s: np.random.default_rng(s)


def reson(x, f, w):
    r = np.exp(-np.pi * w / SR); return ss.lfilter([1 - r], [1, -2 * r * np.cos(2 * np.pi * f / SR), r * r], x)


def glottis(f0, n, vib=0.0):
    t = np.arange(n) / SR; ph = np.cumsum(f0 * 2 ** (vib * np.sin(2 * np.pi * 5.5 * t) / 1200)) / SR; return ss.lfilter([1], [1, -.97], np.diff(np.floor(ph), prepend=0).astype(float)) * .3


def syllable(c, v, f0, dur, seed=0, vib=0.0):
    """(波形, 子音の音が始まる位置)。t/kは無音の閉じの後の破裂を始まりとする。"""
    n = sec(dur); g = glottis(f0, n, vib); y = sum(a * reson(g, f, 90) for f, a in zip(VOWEL[v], (1, .6, .3))); y = y / np.abs(y).max() * .4
    y *= np.minimum(1, np.arange(n) / sec(.012)) * np.minimum(1, (n - np.arange(n)) / sec(.012)); noise = lambda s, lo, hi, a: (lambda z: z / np.abs(z).max() * a)(ss.sosfilt(ss.butter(4, (lo, hi), "band", fs=SR, output="sos"), rng(seed).normal(0, 1, sec(s))))
    if c in "tk": b = noise(.02, *((3000, 9000) if c == "t" else (1200, 4000)), .15); return np.concatenate([np.zeros(sec(.05)), b, y]), sec(.05)
    if c == "s": return np.concatenate([noise(.09, 4500, 12000, .1), y]), 0
    if c in "mn": z = reson(glottis(f0, sec(.07)), 260, 80); return np.concatenate([z / np.abs(z).max() * .2, y]), 0
    return y, 0


def sing(words, f0=220, dur=.28, vib=0.0):
    """(波形[frames,1], 各音節の始まり)"""
    out, at, pos = [np.zeros(sec(.3))], [], sec(.3)
    for i, (c, v) in enumerate(words): y, k = syllable(c, v, f0 * 2 ** ((0, 2, 4, 5, 7)[i % 5] / 12), dur, i, vib); at.append(pos + k); out.append(y); pos += len(y)
    x = np.concatenate([*out, np.zeros(sec(.3))]); return (x + rng(9).normal(0, 10 ** (-70 / 20), len(x)))[:, None].astype(np.float32), at


def cut(x, preset, **kw):
    p = {**BASE, **SPEC["slicer"]["presets"][preset], **kw}; return D.detect(x, p, D.envelope(x, SR, p["rms_window_ms"], p["hop_length_ms"]), None, lambda: D.pitch_track(x)[0])


WORDS = [("s", "a"), ("t", "e"), ("m", "i"), ("k", "o"), ("n", "a"), ("s", "u"), ("m", "a"), ("t", "o")]


@pytest.mark.parametrize("f0", (130, 220, 330))
def test_syllables(f0):
    """子音ごと次の音に付き、境目のずれは30ms以内"""
    x, at = sing(WORDS, f0); r = cut(x, "Vocal Syllables", pre_roll_ms=0, zero_crossing=False); err = [(a - q) * 1000 / SR for (a, _), q in zip(r, at)]; print(f0, [round(e) for e in err])
    assert len(r) == len(at) and max(map(abs, err)) <= 30, (len(r), err)


def test_vibrato_is_not_a_syllable():
    x, at = sing([("m", "a"), ("s", "o"), ("n", "a")], 260, 1.2, 60); assert len(cut(x, "Vocal Syllables")) == 3
    x, _ = sing([("", "a")], 330, 2.5, 60); assert len(cut(x, "Vocal Syllables")) == 1


def test_phrases_split_at_breath_and_rest():
    """息(-38dB)は無音ではないが、フレーズの切れ目になる。40msの閉じでは切れない"""
    a, _ = sing(WORDS[:4]); b, _ = sing(WORDS[4:]); a, b = a[sec(.3):-sec(.3)], b[sec(.3):-sec(.3)]; z = ss.sosfilt(ss.butter(2, (800, 6000), "band", fs=SR, output="sos"), rng(4).normal(0, 1, sec(.35))) * np.hanning(sec(.35)); breath = (z / np.sqrt((z ** 2).mean()) * 10 ** (-38 / 20))[:, None].astype(np.float32)
    x = cat(quiet(.3), a, breath, b, quiet(.5), a, quiet(.3)); s = [sec(.3), sec(.3) + len(a) + len(breath)]; s.append(s[1] + len(b) + sec(.5)); e = [s[0] + len(a), s[1] + len(b), s[2] + len(a)]
    r = cut(x, "Vocal Phrases", pre_roll_ms=0, post_roll_ms=0, zero_crossing=False); print([(round((p - q) * 1000 / SR), round((t - w) * 1000 / SR)) for (p, t), q, w in zip(r, s, e)])
    assert len(r) == 3 and all(abs(p - q) < sec(.06) and abs(t - w) < sec(.11) for (p, t), q, w in zip(r, s, e))


def test_nothing_to_split():
    for name in ("Vocal Syllables", "Vocal Phrases"): assert cut(quiet(1), name) == [] and cut(quiet(2, 10 ** (-60 / 20)), name) == [] and len(cut(tone(220, 2), name)) == 1


# 「Row, row, row your boat / Gently down the stream」= 2フレーズ、10音節。男声は続けて歌っているので1フレーズ
@pytest.mark.parametrize("key,phrases,first", (("voice_female", 2, "Gently"), ("voice_male", 1, None)))
def test_real_singing(key, phrases, first):
    _, x, i = build()[key]; x = x[:, None].astype(np.float32); assert 6 <= len(x) / SR <= 12 and .4 < np.abs(x).max() < .6; r = cut(x, "Vocal Phrases"); assert len(r) == phrases
    n = len(cut(x, "Vocal Syllables")); print(key, n); assert 9 <= n <= 12
    beat = SR * 60 / i["bpm"]
    if first: assert abs(r[1][0] - (i["first_beat"] + 8 * beat)) < .12 * SR


def test_practice_voice_credit_and_mapping(client):
    """同じ素材として登録され、書き出しのクレジットに載る。音節をドラムに割り当て、ゾーンの声質と歪みを変えられる"""
    m = ok(client.get(f"{V}/tutorial/materials"))["materials"]; f = m["voice_female"]; assert f["key"] == "C" and f["credit"]["license"] == "CC BY 4.0"
    pid = ok(client.post(f"{V}/projects", json={"name": "v"}))["id"]; s = ok(client.post(f"{V}/media/{f['media_id']}/auto-slice", json={"preset": "Vocal Syllables"})); assert s["count"] >= 9
    for mode in ("drum", "chromatic"):
        r = ok(client.post(f"{V}/slice-sessions/{s['id']}/auto-map", json={"project_id": pid, "mapping": {"mode": mode}})); assert len(r["mapping"]) == s["count"]
    doc = ok(client.get(f"{V}/projects/{pid}"))["document"]; q = doc["samplers"][r["sampler_id"]]; z = next(iter(q["zones"])); assert q["zones"][z]["formant"] == 0 and q["zones"][z]["drive"] == 0
    go = lambda p: client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": "update_zone", "parameters": {"sampler_id": r["sampler_id"], "zone_id": z, "params": p}}]})
    ok(go({"formant": 4, "drive": 12, "reverse": True, "coarse_tune": 3, "fade_in": 20})); assert go({"formant": 13}).status_code == 422
    n = ok(client.get(f"{V}/projects/{pid}"))["document"]["samplers"][r["sampler_id"]]["zones"][z]; assert (n["formant"], n["drive"], n["reverse"], n["coarse_tune"], n["fade_in"]) == (4, 12, True, 3, 20)
    from app.services import projects, rights; from app.services.timeutil import TempoMap
    projects.execute(pid, [{"type": "create_track", "parameters": {"type": "audio", "name": "歌"}}, {"type": "create_audio_clip", "parameters": {"track_id": "$0.track_id", "media_id": f["media_id"], "start": 0}}], "api")
    d = projects.load(pid)[1]; t = rights.text(d, "a.wav", 0, 48000, TempoMap(d["tempo_map"])); assert "表示が必要" in t and "VocalSet" in t and "CC BY 4.0" in t
