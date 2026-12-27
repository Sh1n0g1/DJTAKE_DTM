"""MP3にロゴと時間表示を付けてMP4にする。ffmpeg / ffprobe が必要。

時間は動画の頭から 5:00 → 0:00 と減り、0:00 のあとは 0:01, 0:02 ... と増える。

使い方:
    python tools/mp3_to_mp4_timer.py 曲.mp3               # 曲_timer.mp4 を同じ場所に作る
    python tools/mp3_to_mp4_timer.py 曲.mp3 --from 3:00   # 3:00 から減らす
"""

import argparse
import re
import shutil
import sys
import tempfile
from pathlib import Path

from mp3_to_mp4 import FPS, convert, make_parser

COLOR = "0x00FFE1"  # ロゴの文字の色
FONTS = (
    "C:/Windows/Fonts/arialbd.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
)


def parse_time(text: str) -> int:
    m = re.fullmatch(r"(\d+):([0-5]\d)", text)
    if not m:
        raise argparse.ArgumentTypeError("5:00 の形で指定してください")
    return int(m[1]) * 60 + int(m[2])


def find_font(chosen: Path | None) -> Path:
    for path in [chosen] if chosen else map(Path, FONTS):
        if path.is_file():
            return path
    sys.exit(f"フォントがありません: {chosen}" if chosen else "フォントが見つかりません。--font で指定してください")


def main() -> None:
    p = make_parser("MP3にロゴと時間表示(カウントダウン→カウントアップ)を付けてMP4にする")
    p.add_argument("--from", dest="start", type=parse_time, default=300, help="減らし始める時間(省略時は 5:00)")
    p.add_argument("--font", type=Path, help="時間に使うフォントのファイル")
    args = p.parse_args()
    font = find_font(args.font)
    output = args.output or args.mp3.with_name(args.mp3.stem + "_timer.mp4")

    # 秒の誤差が出ないよう、時刻ではなくフレーム番号から数える
    seconds = f"abs({args.start}-floor(n/{FPS}))"
    text = f"%{{eif:floor({seconds}/60):d}}:%{{eif:mod({seconds},60):d:2}}"
    size = min(args.size) // 8
    margin = min(args.size) // 20
    # Windowsのパスはフィルタ内で書きにくいので、一時フォルダに置いて相対名で渡す
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(font, Path(tmp, "font"))
        Path(tmp, "timer.txt").write_text(text, encoding="utf-8")
        overlay = (
            f"drawtext=fontfile=font:textfile=timer.txt:fontsize={size}"
            f":fontcolor={COLOR}:x=w-tw-{margin}:y={margin}"
        )
        convert(args, output, overlay, tmp)


if __name__ == "__main__":
    main()
