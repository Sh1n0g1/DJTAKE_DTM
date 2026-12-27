#!/usr/bin/env bash
# ホストにNodeが無くても使えるよう、Node系コマンドをコンテナで実行する: ./dk.sh engine npx vitest run
set -e
cd "$(dirname "$0")"; dir=$1; shift
root=$(command -v cygpath >/dev/null && cygpath -m "$PWD" || echo "$PWD")
MSYS_NO_PATHCONV=1 exec docker run --rm -v "$root:/w" -w "/w/$dir" node:22-bookworm-slim "$@"
