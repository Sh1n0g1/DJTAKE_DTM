#!/usr/bin/env bash
# 公開モード(Googleログイン)の画面テスト。使い捨てのコンテナとボリュームだけを使い、普段の環境とデータには触れない。
#   ./e2e-public.sh     SHOTS=<ホストのフォルダ> でスクリーンショットを保存  NOBUILD=1 で前回のイメージを使う
set -e
cd "$(dirname "$0")"; root=$(command -v cygpath >/dev/null && cygpath -m "$PWD" || echo "$PWD"); export MSYS_NO_PATHCONV=1; N=djtk-e2e-public
clean() { docker rm -f $N-web $N-mcp $N-backend >/dev/null 2>&1 || true; docker network rm $N >/dev/null 2>&1 || true; }
trap clean EXIT; clean
[ -n "$NOBUILD" ] || { docker build -q -f backend/Dockerfile --target runtime -t $N-backend . & docker build -q -f mcp-server/Dockerfile --target runtime -t $N-mcp . & docker build -q -f frontend/Dockerfile -t $N-web . & wait; }
docker network create $N >/dev/null; S="-e WAVEFORGE_SITE_URL=http://localhost:8080"
docker run -d --name $N-backend --network $N --network-alias backend $S -e GOOGLE_CLIENT_ID=gid -e GOOGLE_CLIENT_SECRET=x -e WAVEFORGE_SIGNUP_PASSWORD=correct-horse-battery -e WAVEFORGE_ADMIN_EMAIL=boss@example.com \
  -e WAVEFORGE_OPERATOR=テスト運営 -e WAVEFORGE_CONTACT=help@example.com -e ANTHROPIC_API_KEY=dummy -e WAVEFORGE_VOCAL_FOR=all -e PYTHONPATH=/srv -v "$root/frontend/e2e-public/server.py:/e2e/server.py:ro" $N-backend python /e2e/server.py >/dev/null
docker run -d --name $N-mcp --network $N --network-alias mcp $S -e WAVEFORGE_PUBLIC_URL=http://localhost:8080 $N-mcp >/dev/null
docker run -d --name $N-web --network $N $N-web >/dev/null
for _ in $(seq 60); do docker exec $N-backend python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/healthz')" 2>/dev/null && break; sleep 1; done
docker run --rm --ipc=host --network "container:$N-web" -v "$root:/w" ${SHOTS:+-v "$SHOTS:/shots" -e SHOTS=/shots} -w /w/frontend mcr.microsoft.com/playwright:v1.56.1-noble npx playwright test -c playwright.public.config.ts "$@" || { docker logs --tail 30 $N-backend; exit 1; }
