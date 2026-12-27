"""MP3にロゴの静止画を付けてMP4にする。ffmpeg / ffprobe が必要。

使い方:
    python tools/mp3_to_mp4.py 曲.mp3                 # 曲.mp4 を同じ場所に作る
    python tools/mp3_to_mp4.py 曲.mp3 -o 出力.mp4
    python tools/mp3_to_mp4.py 曲.mp3 --size 1080x1080
"""

import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

LOGO = Path(__file__).resolve().parent.parent / "logo.png"
FPS = 30


def parse_size(text: str) -> tuple[int, int]:
    m = re.fullmatch(r"(\d+)x(\d+)", text)
    if not m:
        raise argparse.ArgumentTypeError("1920x1080 の形で指定してください")
    w, h = int(m[1]), int(m[2])
    if w < 2 or h < 2 or w % 2 or h % 2:
        raise argparse.ArgumentTypeError("幅と高さは2以上の偶数にしてください")
    return w, h


def run(cmd: list[str], cwd: str | None = None) -> bytes:
    result = subprocess.run(cmd, capture_output=True, cwd=cwd)
    if result.returncode != 0:
        sys.exit(f"{cmd[0]} が失敗しました:\n{result.stderr.decode('utf-8', 'replace')}")
    return result.stdout


def audio_duration(path: Path) -> float:
    out = run([
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=duration", "-of", "csv=p=0", str(path),
    ]).decode().strip()
    try:
        return float(out)
    except ValueError:
        sys.exit(f"音声の長さを取得できません: {path}")


def corner_color(image: Path) -> str:
    """余白をロゴの背景となじませるため、左上の画素の色を使う。"""
    rgb = run([
        "ffmpeg", "-v", "error", "-i", str(image), "-vf", "crop=1:1:0:0",
        "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ])
    return "0x" + rgb[:3].hex()


def make_parser(description: str) -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=description)
    p.add_argument("mp3", type=Path, help="入力のMP3")
    p.add_argument("-o", "--output", type=Path, help="出力先(省略時は入力と同じ場所に作る)")
    p.add_argument("--image", type=Path, default=LOGO, help="使う画像(省略時は logo.png)")
    p.add_argument("--size", type=parse_size, default=(1920, 1080), help="動画の大きさ(省略時は 1920x1080)")
    p.add_argument("-f", "--force", action="store_true", help="出力先が既にあれば上書きする")
    return p


def convert(args: argparse.Namespace, output: Path, overlay: str = "", cwd: str | None = None) -> None:
    """overlay は静止画の上に毎フレーム描くffmpegフィルタ。cwd はその中の相対パスの基準。"""
    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            sys.exit(f"{tool} が見つかりません。ffmpegをインストールしてPATHを通してください")
    for path in (args.mp3, args.image):
        if not path.is_file():
            sys.exit(f"ファイルがありません: {path}")
    if output.resolve() in (args.mp3.resolve(), args.image.resolve()):
        sys.exit("出力先が入力と同じです")
    if output.exists() and not args.force:
        sys.exit(f"既にあります: {output}(上書きする時は --force)")

    w, h = args.size
    duration = audio_duration(args.mp3)
    # 拡大は1回だけ行い、できた1枚を loop で繰り返す
    video_filter = (
        f"scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos"
        f":out_color_matrix=bt709:out_range=tv,format=yuv420p,"
        f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color={corner_color(args.image)},setsar=1,"
        f"loop=loop=-1:size=1,setpts=N/{FPS}/TB"
    )
    if overlay:
        video_filter += "," + overlay
    run([
        "ffmpeg", "-v", "error", "-nostdin", "-y",
        "-framerate", str(FPS), "-i", str(args.image.resolve()),
        "-i", str(args.mp3.resolve()),
        # MP3に埋め込まれたジャケット画像は使わない
        "-map", "0:v:0", "-map", "1:a:0", "-map_metadata", "1",
        "-vf", video_filter, "-r", str(FPS),
        "-c:v", "libx264", "-tune", "stillimage", "-crf", "18",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:a", "aac", "-b:a", "320k",
        # -shortest は静止画だと末尾が余ることがあるので、曲の長さで切る
        "-t", f"{duration:.6f}",
        "-movflags", "+faststart", "-f", "mp4", str(output.resolve()),
    ], cwd)
    print(f"作成しました: {output}({duration:.1f}秒)")


def main() -> None:
    args = make_parser("MP3にロゴの静止画を付けてMP4にする").parse_args()
    convert(args, args.output or args.mp3.with_suffix(".mp4"))


if __name__ == "__main__":
    main()
