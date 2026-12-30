# サーバーで公開する手順

自分のPCで使うだけなら、この手順は不要です。`.env` の `WAVEFORGE_SITE_URL` が空の間は、ログイン無しで、そのPCからしか開けません。

公開すると、次のように変わります。

- Googleログインと、秘密の登録パスワードが必要になる。
- 曲・素材・録音・書き出し・プリセット・AIの会話は、本人だけが見られる。管理者も、画面とAPIからは他の人のデータを開けない。
- AIチャットは、各自が登録したAnthropicのAPIキーで動く。サーバーの `.env` のキーは使わない。
- MCPとRESTは、各自が画面で作るトークンを使う。ローカル用のトークンは使えない。

## 1. 用意するもの
- Dockerが動くLinuxサーバー。メモリは8GB以上(歌声も使うなら16GB)、空き容量は「人数 × 5GB + 20GB」が目安。
- ドメイン(例: `dtm.example.com`)。
- Googleアカウント(管理者用)。

## 2. Googleログインの準備
1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作る。
2. 「Google Auth Platform」で、アプリ名、連絡先、次のURLを登録する。対象は「外部」。
   - ホームページ `https://dtm.example.com/`
   - プライバシーポリシー `https://dtm.example.com/privacy`
   - 利用規約 `https://dtm.example.com/terms`
3. 「クライアント」で「ウェブ アプリケーション」を作り、**承認済みのリダイレクトURI**に次を1字も違えずに入れる。
   `https://dtm.example.com/api/v1/auth/callback`
4. 表示されたクライアントIDとシークレットを控える。
5. 公開ステータスが「テスト」の間は、テストユーザーに加えた人しかログインできない。全員に使わせる時は「本番環境」にする。使うのは名前とメールアドレスだけ。

## 3. `.env`
```
WAVEFORGE_SITE_URL=https://dtm.example.com
GOOGLE_CLIENT_ID=(手順2)
GOOGLE_CLIENT_SECRET=(手順2)
WAVEFORGE_SIGNUP_PASSWORD=(12文字以上。openssl rand -base64 18 などで作る)
WAVEFORGE_ADMIN_EMAIL=(管理者のGoogleアカウント)
WAVEFORGE_OPERATOR=(規約に表示する運営者名)
WAVEFORGE_CONTACT=(規約に表示する連絡先)
```
`chmod 600 .env` で、他の人が読めないようにする。1つでも足りないと起動せず、`docker compose logs backend` に理由が出る。

## 4. HTTPS
どちらか一方を選ぶ。アプリは `127.0.0.1:5041` でだけ待ち受けるので、直接は外から開けない。

### A. nginx
[deploy/nginx-site.conf](../deploy/nginx-site.conf) のドメインを書き換えて置き、certbotで証明書を取る。

### B. Cloudflare Tunnel
サーバーのポートを開けずに済む。
1. Cloudflareの「Zero Trust」→「Networks」→「Tunnels」でトンネルを作り、トークンを `.env` の `CLOUDFLARE_TUNNEL_TOKEN` に書く。
2. 公開ホスト名を `dtm.example.com`、サービスを `http://web:8080` にする。
3. 「SSL/TLS」→「Edge Certificates」で「Always Use HTTPS」をオンにする。
4. **Cloudflareは、無料とProでは1回の送信が100MBまで。** `.env` に `WAVEFORGE_MAX_UPLOAD_MB=95` と書くと、大きなファイルは送る前に画面で断る。長い動画を取り込みたい場合はAを選ぶ。

CloudflareのDNSとプロキシだけを使い、サーバーにはnginxを置く形でもよい。その時はSSL/TLSの方式を「Full (strict)」にする。「Flexible」はCloudflareとサーバーの間が暗号化されないので使わない。

## 5. 起動
```bash
docker compose -f compose.yaml -f compose.public.yaml up -d --build
# Cloudflare Tunnelの場合
docker compose -f compose.yaml -f compose.public.yaml --profile cloudflare up -d --build
```
**最初に管理者のGoogleアカウントで登録する。** そのサーバーにローカルモードで作ったデータがあれば、管理者のものになる。
手元のPCの曲を移すには、「ファイル」→「プロジェクトをZIPで書き出し」と「プロジェクトZIPを読み込み…」を使う。

## 6. 歌声(VOICEVOX)
初期設定では管理者だけが使える。VOICEVOXの利用規約(2026-12-30に確認)には、サーバーで他の人に使わせる場合の記載が無い。全員に開く(`WAVEFORGE_VOCAL_FOR=all`)前に、[VOICEVOXの規約](https://voicevox.hiroshiba.jp/term/)と、使う声ごとの規約を確認すること。声によっては、商用や法人での利用に条件がある。

## 7. バックアップ
```bash
./deploy/backup.sh /var/backups/djtk17-dtm
# 毎日4時に動かす (crontab -e)
0 4 * * * /path/to/DJTAKE_DTM/deploy/backup.sh /var/backups/djtk17-dtm
```
14日より前の控えは自動で消える。プライバシーポリシーには「最長30日」と書いてあるので、延ばす時は合わせて直す。同じサーバーの中だけでは故障に備えられないので、別の場所にも写す。

戻し方(**いまのデータは控えの中身に置き換わる**):
```bash
docker compose stop backend mcp
docker compose run --rm --no-deps -T backend sh -c 'cd /data && rm -f waveforge.db-wal waveforge.db-shm && tar xzf -' < 控え.tar.gz
docker compose up -d
```

## 8. 運用
- **登録パスワードを変える**: `.env` を書き換えて `up -d`。登録済みの人には影響しない。
- **人を止める**: 右上の自分の名前 →「利用者の管理」→「停止する」。開いている画面、トークン、処理もすぐに止まる。
- **退会**: 本人が画面から行う。データはすべて消える。
- **規約を変える**: `backend/app/legal/` を直し、`backend/app/services/accounts.py` の `TERMS_VERSION` の日付も変える。登録済みの人への知らせは、メールなどで行う。
- **`/data/secret_key` を無くすと**、登録済みのAnthropicキーは読めなくなる(各自で登録し直せばよい)。

## 9. 公開前に確かめること
- [ ] 規約とプライバシーポリシーの内容を自分で読み、事業や集め方に合っているかを確かめる(文面は専門家の確認を受けていない)
- [ ] 登録パスワードを知らない人が登録できない
- [ ] 2つのGoogleアカウントで、お互いの曲が見えない
- [ ] `http://サーバーのIPアドレス:5041` が外から開けない
- [ ] バックアップから戻せる
