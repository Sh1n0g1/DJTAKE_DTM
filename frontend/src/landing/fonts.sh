#!/usr/bin/env bash
# ログイン前のページのフォントを、使っている文字だけに絞って作り直す。文章を変えたら実行する (足りないと landing.test.ts が失敗する)。
#   ./frontend/src/landing/fonts.sh <元のフォントを置いたフォルダ>
# 元のフォント (SIL Open Font License 1.1): https://github.com/google/fonts の ofl/spacegrotesk と ofl/notosansjp の可変フォントを、SG.ttf と NS.ttf の名前で置く
set -e; cd "$(dirname "$0")"; w() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }
printf 'FROM python:3.12-slim\nRUN pip install -q --no-cache-dir fonttools brotli\n' | docker build -q -t djtk-fonts - >/dev/null
MSYS_NO_PATHCONV=1 docker run --rm -v "$(w "$PWD"):/w" -v "$(w "$(cd "$1" && pwd)"):/f:ro" -w /w djtk-fonts sh -c '
  python -c "import re;s=\"\".join(open(f,encoding=\"utf-8\").read() for f in (\"Landing.tsx\",\"visuals.tsx\"));print(\"\".join(sorted({c for c in s if ord(c)>126})))" > /tmp/ja
  pyftsubset /f/NS.ttf --text-file=/tmp/ja --unicodes=U+0020-007E,U+3000-30FF --layout-features=kern,palt,liga --flavor=woff2 --output-file=fonts/noto-sans-jp.woff2
  pyftsubset /f/SG.ttf --unicodes=U+0020-007E,U+00A9,U+2013,U+2014,U+2018,U+2019 --layout-features=kern,liga,tnum --flavor=woff2 --output-file=fonts/space-grotesk.woff2
  python -c "from fontTools.ttLib import TTFont;print(\"\".join(chr(c) for c in sorted(TTFont(\"fonts/noto-sans-jp.woff2\").getBestCmap()) if c>126),end=\"\",file=open(\"fonts/chars.txt\",\"w\",encoding=\"utf-8\"))"'
ls -la fonts
