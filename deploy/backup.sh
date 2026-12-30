#!/usr/bin/env bash
# 全データの控えを1つのファイルにまとめる。動かしたまま実行できる。
#   ./deploy/backup.sh /var/backups/djtk17-dtm        (毎日動かす例: docs/DEPLOY.md)
# 14日より前の控えは消す。控えには曲・素材・利用者の情報と、APIキーを読むための鍵が入るので、他人が読めない場所に置く。
set -euo pipefail
out=${1:?保存先のフォルダを指定してください}; cd "$(dirname "$0")/.."; umask 077; mkdir -p "$out"
export MSYS_NO_PATHCONV=1   # Git Bashで試す時に、コンテナ側のパスを書き換えさせない
f="$out/djtk17-dtm-$(date +%Y%m%d-%H%M%S).tar.gz"; trap 'rm -f "$f.part"' EXIT
docker compose exec -T backend python - > "$f.part" <<'P'
import os, sqlite3, sys, tarfile, tempfile
d = "/data"; t = tempfile.mkdtemp(dir=d + "/tmp"); db = t + "/waveforge.db"
try:
    a, b = sqlite3.connect(f"file:{d}/waveforge.db?mode=ro", uri=True), sqlite3.connect(db); a.backup(b); b.close()   # 書き込み中でも壊れない写し
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|gz", compresslevel=1) as z:
        z.add(db, "waveforge.db")
        for n in ("secret_key", "api_token", "media", "originals", "recordings", "exports"):   # 音源と作業用のファイルは、作り直せるので入れない
            p = f"{d}/{n}"
            for x in [p] if os.path.isfile(p) else (f"{r}/{y}" for r, _, fs in os.walk(p) for y in fs):
                try: z.add(x, os.path.relpath(x, d))
                except FileNotFoundError: pass   # 写している間に利用者が消したもの
finally:
    for x in os.listdir(t): os.remove(f"{t}/{x}")
    os.rmdir(t)
P
gzip -t "$f.part"; mv "$f.part" "$f"
find "$out" -maxdepth 1 -name 'djtk17-dtm-*.tar.gz' -mtime +14 -delete
echo "$f ($(du -h "$f" | cut -f1))"
