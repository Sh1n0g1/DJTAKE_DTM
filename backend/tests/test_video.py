import json
import subprocess

import numpy as np
from conftest import tone

V = "/api/v1"


def run(client, pid, *c): r = client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p} for t, p in c]}); assert r.status_code == 200, r.text; return r.json()
def new(client, name="夜のうた"): return client.post(f"{V}/projects", json={"name": name, "bpm": 120}).json()["id"]
def words(s, start=0, step=480): return [{"pitch": 72, "start": start + i * step, "duration": step - 60, "lyric": w} for i, w in enumerate(s)]


def song(client, upload):
    pid = new(client); m = upload(tone(440, 3)); run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_audio_clip", {"track_id": "A", "media_id": m["id"]}), ("create_track", {"type": "instrument", "id": "L", "name": "歌詞"}), ("create_midi_clip", {"id": "ly", "track_id": "L", "length": 5760, "notes": words("あさのまどぎわ")})); return pid


def test_video_file(client, upload, tmp_path):
    """範囲・大きさ・名前・歌詞が指定どおりで、映像と音の長さがそろうこと。"""
    pid = song(client, upload)
    for o, st, size, k in (("portrait", "circle", (1080, 1920), {"range": "custom", "start_tick": 960, "end_tick": 2880}), ("landscape", "bars", (1920, 1080), {"range": "custom", "start_tick": 0, "end_tick": 1920, "title": "", "author": "", "lyrics": False})):
        r = client.post(f"{V}/projects/{pid}/video", json={"orientation": o, "style": st, "wait": True, **k}).json(); assert r["status"] == "done", r; x = r["result"]
        assert x["duration_sec"] == 1 and x["lyric_lines"] == (0 if k.get("lyrics") is False else 1) and x["filename"] == "夜のうた.mp4" and x["copyrights"]["filename"] == "夜のうた_copyrights.txt"
        g = client.get(x["url"]); assert g.headers["content-type"] == "video/mp4"; f = tmp_path / "a.mp4"; f.write_bytes(g.content)
        p = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(f)], capture_output=True, check=True).stdout); v, a = p["streams"]
        assert (v["codec_name"], v["pix_fmt"], v["width"], v["height"], a["codec_name"]) == ("h264", "yuv420p", *size, "aac") and v["nb_frames"] == "30" and abs(float(a["duration"]) - 1) < .03
        t = p["format"]["tags"]; assert t["encoder"] == "DJTK17-DTM" and t.get("title") == ("夜のうた" if o == "portrait" else None)


def test_video_still_and_errors(client, upload):
    pid = song(client, upload); post = lambda **k: client.post(f"{V}/projects/{pid}/video-still", json=k); a = post(orientation="portrait"); assert a.status_code == 200 and a.content[:2] == b"\xff\xd8"
    assert post(orientation="portrait", lyrics=False).content != a.content and post(orientation="portrait", title="別").content != a.content
    assert post(title="🎵" * 50 + "W" * 150, author="長" * 200).status_code == 200                      # 絵文字は省き、長い名前は縮める
    assert post(range="custom", start_tick=1920, end_tick=960).status_code == 422 and post(lyrics_track_id="nope").status_code == 422 and post(orientation="square").status_code == 422
    assert client.post(f"{V}/projects/{new(client)}/video", json={}).status_code == 422                 # 空の曲
    assert client.post(f"{V}/projects/nope/video", json={}).status_code == 404


def test_lyric_lines(client):
    from app.services import video
    pid = new(client); rest = 960 * 3
    run(client, pid, ("create_track", {"type": "instrument", "id": "V"}), ("create_track", {"type": "instrument", "id": "H"}),
        ("create_midi_clip", {"track_id": "V", "length": 30720, "notes": words("あさのまどぎわで") + words("きみのあしおと", 480 * 8 + rest) + words(["Hello", "world"], 480 * 15 + rest * 2)}),
        ("create_midi_clip", {"track_id": "H", "length": 7680, "notes": words("らら")}))
    doc = client.get(f"{V}/projects/{pid}").json()["document"]; L = video.lyric_lines(doc, 0, 60); assert [x.text for x in L] == ["あさのまどぎわで", "きみのあしおと", "Hello world"]   # 重なる「らら」は出さない
    assert L[0].marks[0][0] == 0 and L[0].marks[1][:1] == (.25,) and L[0].marks[-1][2] == 8 and all(a.hide <= b.show for a, b in zip(L, L[1:])) and all(x.show <= x.marks[0][0] and x.hide >= x.marks[-1][0] for x in L)
    assert [x.text for x in video.lyric_lines(doc, 0, 60, "H")] == ["らら"]
    cut = video.lyric_lines(doc, L[1].marks[0][0], 60); assert [x.text for x in cut] == ["きみのあしおと", "Hello world"] and cut[0].marks[0][0] == 0   # 途中からの動画
    run(client, pid, ("create_midi_clip", {"id": "long", "track_id": "V", "start": 61440, "length": 61440, "notes": words("あいうえおかきくけこ" * 5)})); d = client.get(f"{V}/projects/{pid}").json()["document"]
    more = [x.text for x in video.lyric_lines(d, 30, 200)]; assert "".join(more) == "あいうえおかきくけこ" * 5 and max(map(len, more)) <= 24


def test_equalizer_follows_sound():
    """棒は実際の音から作る。低い音では低い帯域、高い音では高い帯域が立ち、無音では動かない。"""
    from app.services import video
    t = np.arange(48000) / 48000; x = np.concatenate([np.sin(t * 2 * np.pi * 80), np.zeros(48000), np.sin(t * 2 * np.pi * 6000)]).astype(np.float32)[:, None] * .5; m = video.analyze(x, 90); f = np.geomspace(video.LOW, video.HIGH, video.BANDS + 1)
    for i, hz in ((15, 80), (75, 6000)): k = int(m.bars[i].argmax()); assert f[k] <= hz <= f[k + 1]
    assert m.bars[55].max() < .02 and np.abs(m.wave[45]).max() == 0 and video.analyze(np.zeros((48000, 2), np.float32), 30).bars.max() == 0


def test_artwork(client, upload, tmp_path):
    """最初のコマにアートワークが出て、その後はエコライザーに変わる。画像はジョブの記録に残さない。"""
    import base64
    import io
    from PIL import Image
    def b64(size, fmt="PNG", mode="RGB", color=(250, 20, 20)): b = io.BytesIO(); Image.new(mode, size, color).save(b, fmt); return base64.b64encode(b.getvalue()).decode()
    pid = song(client, upload); post = lambda **k: client.post(f"{V}/projects/{pid}/video-still", json=k); mid = lambda r: Image.open(io.BytesIO(r.content)).convert("RGB")
    for o, at in (("landscape", (480, 268)), ("portrait", (270, 465))):
        r, g, b = mid(post(orientation=o, artwork=b64((400, 300)), cover=True)).getpixel(at); assert r > 230 and g < 50
        assert mid(post(orientation=o, artwork=b64((400, 300)))).getpixel(at)[0] < 200
    assert post(artwork="data:image/webp;base64," + b64((100, 100), "WEBP", "RGBA", (0, 0, 0, 0)), cover=True).status_code == 200
    for x in ("%%%", base64.b64encode(b"<svg/>").decode(), b64((100, 100), "GIF"), b64((20, 20)), b64((100, 100))[:60], b64((9000, 9000))): assert post(artwork=x).status_code == 422
    j = client.post(f"{V}/projects/{pid}/video", json={"orientation": "portrait", "artwork": b64((300, 300)), "wait": True}).json(); assert j["status"] == "done", j; f = tmp_path / "a.mp4"; f.write_bytes(client.get(j["result"]["url"]).content)
    def px(sec): o = tmp_path / "f.png"; subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(sec), "-i", str(f), "-frames:v", "1", str(o)], check=True); return Image.open(o).convert("RGB").getpixel((540, 700))
    assert px(0)[0] > 220 and px(2)[0] < 200
    from app.models import JobRow, Session
    with Session() as s: assert "artwork" not in s.get(JobRow, j["id"]).params


def test_clip_lanes(client, upload):
    """聴こえるクリップだけが、トラック順の段になる。重なるクリップは別の段、続くクリップは同じ段。"""
    from app.services import video
    pid = new(client); m = upload(tone(440, 3)); N = [{"pitch": 60, "start": 0, "duration": 960}]; clip = lambda t, a, n=3840, **k: ("create_midi_clip", {"track_id": t, "start": a, "length": n, "notes": N, **k})
    run(client, pid, *[("create_track", {"type": "instrument", "id": i, "name": i}) for i in ("AAA", "BBB", "CCC")], ("create_track", {"type": "audio", "id": "WAV", "name": "wav"}), clip("AAA", 0, name="one"), clip("AAA", 3840), clip("BBB", 0), clip("BBB", 1920), clip("CCC", 0), ("create_audio_clip", {"track_id": "WAV", "media_id": m["id"], "start": 0}))
    get = lambda s=0, e=60: video.clip_lanes(client.get(f"{V}/projects/{pid}").json()["document"], s, e); L = get()
    assert [len(x.parts) for x in L] == [2, 1, 1, 1, 1] and L[0].parts[0].name == "one" and L[0].spans == [(0, 4)] and L[0].parts[1].a == 2 and abs(L[-1].parts[0].b - 3) < .01
    assert L[-1].parts[0].amp.max() > .1 and L[0].parts[0].notes[0].tolist() == [0, .5, 60]
    assert [len(x.parts) for x in get(2.5, 3.5)] == [1, 1, 1] and get(2.5, 3.5)[0].parts[0].a == -.5            # 範囲の途中から
    run(client, pid, ("update_track", {"track_id": "AAA", "mute": True})); assert len(get()) == 4
    run(client, pid, ("update_track", {"track_id": "CCC", "solo": True})); assert len(get()) == 1
    g = run(client, pid, ("update_track", {"track_id": "CCC", "solo": False}), ("group_tracks", {"track_ids": ["BBB", "CCC"], "name": "G"}))["results"][1]["track_id"]; assert len(get()) == 4
    run(client, pid, ("update_track", {"track_id": g, "mute": True})); assert len(get()) == 1                  # グループのミュートは中にも効く


def test_clip_picture():
    """何段でも枠に収まり、届いたクリップは行き過ぎてから戻る。絵は時刻だけで決まる。"""
    from app.services import video
    u = np.arange(0, .8, 1 / 120); q = np.array([video.pop(x) for x in u]); assert q[0] == -1 and .2 < q.max() < .6 and q[int(q.argmax()):].min() < -.05 and abs(q[-1]) < .02 and video.leave(0) == 1 and video.leave(video.GONE) == 0
    def lanes(n): return [video.Lane([video.Part(a, a + 2, f"clip {i}", np.array((90, 200, 255.), np.float32), notes=np.array([[a, a + 1, 60 + i % 12]])) for a in (0, 2)], [(0, 4)], 55, 72) for i in range(n)]
    for o in video.SIZES:
        for n in (0, 1, 5, 40):
            sc = video.Scene(o, "clips", "曲", "人", [], video.sample_motion(150), 150, lanes=lanes(n)); h = sc.box[3] - sc.box[1]
            for t in (0, .13, 1, 2.13, 4.1, 4.9): r = sc._rows(t); assert all(y >= 0 and y + k <= h for _, _, y, k in r) and len(r) == (n if t < 4.27 else 0)
            assert all(a[2] + a[3] <= b[2] + 1 for a, b in zip(sc._rows(1), sc._rows(1)[1:]))
            x = sc.frame(30).tobytes(); sc.frame(64); assert sc.frame(30).tobytes() == x and (n == 0 or sc.frame(64).tobytes() != x)


def test_clips_video(client, upload, tmp_path):
    pid = song(client, upload); post = lambda **k: client.post(f"{V}/projects/{pid}/video-still", json={"style": "clips", **k}); a = post(); assert a.status_code == 200 and post(orientation="portrait", lyrics=False).status_code == 200 and post(style="bars").content != a.content
    r = client.post(f"{V}/projects/{pid}/video", json={"style": "clips", "wait": True, "range": "custom", "start_tick": 960, "end_tick": 2880}).json(); assert r["status"] == "done", r; assert r["result"]["duration_sec"] == 1
