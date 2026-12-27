"""書き出したファイルに制作ソフト名を入れる。libsndfileとFFmpegに任せると自分の名前を足すため、WAVとFLACは直接書く。音のデータには触れない。"""
import os
import shutil
import struct
from pathlib import Path

SOFTWARE = "DJTK17-DTM"
MP3_ARGS = ["-fflags", "+bitexact", "-metadata", f"TSSE={SOFTWARE}"]  # bitexactが無いとLavfの名前で上書きされる


def wav(f) -> None:
    """書き終えたWAV(読み書きできるファイル)の末尾に、LIST/INFOのISFTを足す。"""
    v = SOFTWARE.encode() + b"\0"; body = b"INFO" + b"ISFT" + struct.pack("<I", len(v)) + v + b"\0" * (len(v) % 2)
    end = f.seek(0, 2); pad = b"\0" * (end % 2); size = end + len(pad) + 8 + len(body) - 8
    if size > 0xFFFFFFFF: return  # RIFFの上限を超えるなら、音を優先して何もしない
    f.write(pad + b"LIST" + struct.pack("<I", len(body)) + body); f.seek(4); f.write(struct.pack("<I", size))


def flac(path: Path) -> None:
    """コメント欄(VORBIS_COMMENT)をENCODERだけのものに置き換える。"""
    tmp = path.with_suffix(".tag"); c = f"ENCODER={SOFTWARE}".encode(); v = SOFTWARE.encode()
    try:
        with open(path, "rb") as f:
            if f.read(4) != b"fLaC": raise ValueError("FLACではありません")
            blocks, last = [], False
            while not last:
                h = f.read(4); last = bool(h[0] & 128); d = f.read(int.from_bytes(h[1:], "big"))
                if h[0] & 127 != 4: blocks.append((h[0] & 127, d))
            blocks.insert(1, (4, struct.pack("<I", len(v)) + v + struct.pack("<II", 1, len(c)) + c))
            with open(tmp, "wb") as o:
                o.write(b"fLaC")
                for i, (k, d) in enumerate(blocks): o.write(bytes([k | (128 if i == len(blocks) - 1 else 0)]) + len(d).to_bytes(3, "big") + d)
                shutil.copyfileobj(f, o, 1 << 20)
        os.replace(tmp, path)
    finally: tmp.unlink(missing_ok=True)
