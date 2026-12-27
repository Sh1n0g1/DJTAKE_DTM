#!/usr/bin/env bash
# 起動中のDJTK17-DTMに対してブラウザE2Eを実行する。AudioWorkletを使うため、webコンテナと同じネットワーク(localhost)から開く。
#   ./e2e.sh [playwrightの引数]     SHOTS=<ホストのフォルダ> でスクリーンショットを保存
set -e
cd "$(dirname "$0")"; root=$(command -v cygpath >/dev/null && cygpath -m "$PWD" || echo "$PWD")
MSYS_NO_PATHCONV=1 exec docker run --rm --ipc=host --network "container:$(docker compose ps -q web)" -v "$root:/w" ${SHOTS:+-v "$SHOTS:/shots" -e SHOTS=/shots} -e PW_OUT=/tmp/pw -e BASE_URL=http://localhost:8080 -w /w/frontend mcr.microsoft.com/playwright:v1.56.1-noble npx playwright test "$@"
