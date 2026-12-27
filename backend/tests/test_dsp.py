import numpy as np
import pytest
from conftest import tone

from app.dsp import analysis as A
from app.dsp.loudness import measure
from app.dsp.pitch import analyze


@pytest.mark.parametrize("f,note", [(440, "A4"), (220, "A3"), (261.63, "C4"), (880, "A5"), (82.41, "E2"), (1760, "A6")])
@pytest.mark.parametrize("alg", ["pyin", "yin"])
def test_notes(f, note, alg):
    r = analyze(tone(f, .6)[:, None], algorithm=alg); assert r["note"] == note and abs(r["cents"]) < 4 and r["voiced_probability"] > .7, r


def test_442_is_sharp(): r = analyze(tone(442.3, .6)[:, None]); assert r["note"] == "A4" and 7 < r["cents"] < 11 and abs(r["frequency_hz"] - 442.3) < .6
def test_reference(): assert abs(analyze(tone(442, .6)[:, None], reference=442)["cents"]) < 2


def test_harmonic_and_missing_fundamental():
    x = sum(tone(220 * k, .6, .3 / k) for k in range(1, 8)); assert analyze(x[:, None])["note"] == "A3"
    x = sum(tone(220 * k, .6, .3 / k) for k in range(2, 8)); assert analyze(x[:, None])["note"] == "A3"


@pytest.mark.parametrize("x", [np.zeros(24000), np.random.default_rng(1).normal(0, .2, 48000), np.random.default_rng(2).normal(0, .2, 9600), np.random.default_rng(3).normal(0, .5, 24000) * np.exp(-np.arange(24000) / 1500)])
def test_undetermined(x): r = analyze(x.astype(np.float32)[:, None]); assert r["status"] == "undetermined" and r["note"] is None and r["frequency_hz"] is None, r


def test_antiphase(): x = tone(440, .5); assert analyze(np.stack([x, -x], 1))["note"] == "A4"
def test_vibrato(): t = np.arange(48000) / 48000; assert analyze(np.sin(2 * np.pi * 440 * t + 440 * 2 ** (30 / 1200) / 440 * 1.4 * np.sin(2 * np.pi * 5.5 * t)).astype(np.float32)[:, None])["note"] == "A4"
def test_chord_warns(): assert analyze((tone(261.63, .8, .3) + tone(329.63, .8, .3) + tone(392, .8, .3))[:, None])["status"] == "undetermined" or analyze((tone(261.63, .8, .3) + tone(329.63, .8, .3) + tone(392, .8, .3))[:, None])["polyphonic_suspected"]
def test_melody_is_not_a_chord(): r = analyze(np.concatenate([tone(440, .8), tone(523.25, .8)])[:, None]); assert r["note"] in ("A4", "C5") and not r["polyphonic_suspected"], r
def test_silence_padded(): assert analyze(np.concatenate([np.zeros(24000), tone(440, .3), np.zeros(24000)]).astype(np.float32)[:, None])["note"] == "A4"


def test_loudness():
    x = tone(997, 5, 1.0); m = measure(np.stack([x, np.zeros_like(x)], 1)); assert abs(m["lufs_integrated"] + 3.01) < .05 and abs(m["true_peak_dbtp"]) < .1
    s = np.sin(np.pi / 2 * np.arange(48000) + np.pi / 4); assert abs(np.abs(s).max() - .7071) < 1e-3 and abs(measure(np.stack([s, s], 1))["true_peak_dbtp"]) < .3
    assert all(v is None for v in measure(np.zeros((48000, 2))).values())


def test_spectrum(): s = A.spectrum(tone(1000, 1, 1.0)[:, None], 16384); assert abs(s["peaks"][0]["frequency_hz"] - 1000) < .5 and abs(s["peaks"][0]["db"]) < 1.5
def test_clipping(): assert A.metrics(np.clip(tone(100, 1, 4), -1, 1)[:, None])["clipping_count"] >= 199 and A.metrics(tone(100, 1, .9)[:, None])["clipping_count"] == 0


@pytest.mark.parametrize("bpm", [90, 128, 150, 174])
def test_bpm(bpm):
    x = np.zeros(48000 * 10, np.float32); k = np.random.default_rng(0).normal(0, .5, 2400) * np.exp(-np.arange(2400) / 400)
    for i in range(int(10 * bpm / 60) - 1): p = round(i * 60 / bpm * 48000); x[p:p + 2400] += k
    r = A.bpm(x[:, None])["bpm"]; assert r and min(abs(r / bpm - m) for m in (.5, 1, 2)) < .01, r
def test_bpm_null(): assert A.bpm(tone(440, 6)[:, None])["bpm"] is None


def test_metrics_are_json_safe():
    import orjson
    orjson.dumps(A.metrics(np.stack([tone(440, 1), tone(330, 1)], 1)))


def test_long_range_is_fast_and_accurate():
    import time
    analyze(tone(440, .5)[:, None]); t = time.time(); r = analyze(tone(330, 25)[:, None]); assert r["note"] == "E4" and abs(r["cents"] - 2) < 3 and time.time() - t < 15
