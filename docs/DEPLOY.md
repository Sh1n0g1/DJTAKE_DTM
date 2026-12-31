# サーバーで公開する手順

自分のPCで使うだけなら、この手順は不要です。`.env` の `WAVEFORGE_SITE_URL` が空の間は、ログイン無しで、そのPCからしか開けません。

公開先は `https://dtm.djtake17.com` とします。`djtake17.com` そのものは、Webサイト用に空けておきます。別のURLにする時は、この文書と [deploy/nginx-site.conf](../deploy/nginx-site.conf) の `dtm.djtake17.com` をすべて書き換えてください。

公開すると、次のように変わります。

- Googleログインと、秘密の登録パスワードが必要になる。
- 曲・素材・録音・書き出し・プリセット・AIの会話は、本人だけが見られる。管理者も、画面とAPIからは他の人のデータを開けない。
- AIチャットは、各自が登録したAnthropicのAPIキーで動く。登録していない人は、サーバーの `.env` の `ANTHROPIC_API_KEY` で Haiku 5.5 だけを使える(空欄なら使えない)。その料金は運営者に請求される。月の上限の目安は1人 `WAVEFORGE_AI_SHARED_USER_USD`(初期値 50)ドル、全員で `WAVEFORGE_AI_SHARED_USD`(初期値 500)ドル。確実に止めるには、Claude Consoleの支出上限も設定する。
- MCPとRESTは、各自が画面で作るトークンを使う。ローカル用のトークンは使えない。

## 1. 用意するもの
- Dockerが動くLinuxサーバー。メモリは8GB以上、空き容量は「人数 × 5GB + 20GB」が目安。
- ドメイン `djtake17.com`(取得済み)。DNSの設定は手順4で行う。
- Googleアカウント(管理者用)。

### サーバーの下準備 (Ubuntu 24.04で確認)
[deploy/setup-server.sh](../deploy/setup-server.sh) が、更新、スワップ4GB、ファイアウォール(22・80・443番だけ許可)、Docker、nginx、certbotをまとめて入れる。
```bash
scp deploy/setup-server.sh root@<サーバー>:/root/
ssh root@<サーバー> bash /root/setup-server.sh     # 最後に SETUP_DONE と出たら、一度再起動する
```
アプリのソースは `/opt/djtk17-dtm` に置く。

## 2. Googleログインの準備
使うのは名前とメールアドレスだけなので、Googleの審査は受けなくても始められる。画面の名前は2026-12-30にGoogleのヘルプで確かめたもので、日本語表示では訳が少し違うことがある。

### 2-1. プロジェクトを作る
1. 管理に使うGoogleアカウントで [Google Cloud Console](https://console.cloud.google.com/) を開く。
2. 画面上のプロジェクト名 →「New project(新しいプロジェクト)」。名前は `DJTK17-DTM` など。
3. 作ったら、画面上のプロジェクト名がそれに切り替わっていることを確かめる。

### 2-2. 最初の設定 (Get started)
[Google Auth Platform](https://console.cloud.google.com/auth/overview) を開き、「Get started(開始)」を押す。

| 画面 | 入れるもの |
|---|---|
| App Information | App name: `DJTK17-DTM` / User support email: 自分のアドレス |
| Audience | **External(外部)** |
| Contact Information | Googleからの連絡を受けるアドレス |

Audienceの選び方:
- **External**: どのGoogleアカウントでも使える。これを選ぶ。
- **Internal**: 同じGoogle Workspaceの組織の人だけになる。
- **Personal**: 選ばない。後からExternalに変えられない。

Externalでも、利用者登録にはアプリの秘密のパスワードが要るので、だれでも使えるわけではない。

### 2-3. サイトの情報 (Branding)
左の「Branding」に次を入れて保存する。ロゴは入れない。

| 項目 | 値 |
|---|---|
| Application home page | `https://dtm.djtake17.com/` |
| Privacy policy link | `https://dtm.djtake17.com/privacy` |
| Terms of service link | `https://dtm.djtake17.com/terms` |
| Authorized domains | `djtake17.com` |

### 2-4. Data Access
何も足さない。アプリは `openid` `email` `profile` だけを使う。

### 2-5. クライアントを作る (Clients)
1. 左の「Clients」→「Create client」。
2. Application type は「**Web application**」、名前は `DJTK17-DTM web` など。
3. 「Authorized JavaScript origins」は空のままにする。
4. 「Authorized redirect URIs」に次を貼る。`https` か `http` か、末尾の `/` の有無まで、違うとログインできない。
   ```
   https://dtm.djtake17.com/api/v1/auth/callback
   ```
5. 「Create」を押す。**Client secretが見られるのは、この時だけ。** 閉じる前に、次の2つを `.env.production` に貼る。
   - Client ID → `GOOGLE_CLIENT_ID`(`.apps.googleusercontent.com` で終わる)
   - Client secret → `GOOGLE_CLIENT_SECRET`

シークレットは、チャットやメールに貼らず、Gitにも入れない。無くした時は、「Clients」で作ったクライアントを開き、「Add Secret」で新しいものを作り、`.env` を書き換えて起動し直してから、古いものを無効にして消す。

### 2-6. 公開ステータス (Audience)
最初は「Testing(テスト)」になっている。このアプリのように名前とメールアドレスしか使わない場合、Googleのヘルプでは、テストユーザーに入れていない人もログインできるとされている。うまく入れない時は、「Test users」にその人のアドレスを足す。

長く使うなら「Publish app」で「In production(本番環境)」に変える。

### 2-7. ログイン画面にアプリ名やロゴを出したい時 (任意)
審査(brand verification)を受けるまで、Googleのログイン画面にはアプリ名やロゴが出ない。ログインはできる。出したくなったら、[Search Console](https://search.google.com/search-console) で `djtake17.com` の持ち主であることを確認し、「Verification Center」から申し込む。

### うまくいかない時
| 症状 | 確かめること |
|---|---|
| Googleの画面に `redirect_uri_mismatch` | 2-5のURI。直しても、反映に5分から数時間かかることがある |
| Googleの画面に `invalid_client` | `GOOGLE_CLIENT_ID` の写し間違い、別のプロジェクトの値 |
| アプリに戻ってからログインに失敗する | `GOOGLE_CLIENT_SECRET` の写し間違い。`docker compose logs backend` も見る |
| 登録パスワードの画面が出る | 正常。初めての人は、ここで `WAVEFORGE_SIGNUP_PASSWORD` を入れる |

出典: [Get started](https://support.google.com/cloud/answer/15544987) / [Audience](https://support.google.com/cloud/answer/15549945) / [Clients](https://support.google.com/cloud/answer/15549257) / [審査が要る場合](https://support.google.com/cloud/answer/13463073) / [ブランドの確認](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)

## 3. `.env.production`
手元のPCの `.env.production` に書き、**サーバーには `.env` という名前で置く**。Gitには入らないので、別に送る。

```bash
scp .env.production <ユーザー>@<サーバー>:/opt/djtk17-dtm/.env
ssh <ユーザー>@<サーバー> chmod 600 /opt/djtk17-dtm/.env   # 他の人が読めないようにする
```

手元のPCの `.env` に `WAVEFORGE_SITE_URL` を書くと、ローカルでもログインが必要になる。

必ず要る項目は次のとおり。

```
WAVEFORGE_SITE_URL=https://dtm.djtake17.com
GOOGLE_CLIENT_ID=(手順2-5)
GOOGLE_CLIENT_SECRET=(手順2-5)
WAVEFORGE_SIGNUP_PASSWORD=(12文字以上。openssl rand -base64 18 などで作る)
WAVEFORGE_ADMIN_EMAIL=(管理者のGoogleアカウント)
WAVEFORGE_OPERATOR=(規約に表示する運営者名)
WAVEFORGE_CONTACT=(規約に表示する連絡先)
```
1つでも足りないと起動せず、`docker compose logs backend` に理由が出る。

## 4. DNSとHTTPS
どちらか一方を選ぶ。アプリは `127.0.0.1:5041` でだけ待ち受けるので、直接は外から開けない。

### A. nginx
1. DNSに、名前 `dtm`、種類 `A`、値 `サーバーのIPアドレス` のレコードを足す(IPv6も使うなら `AAAA` も)。
2. `dig +short dtm.djtake17.com` で、サーバーのIPアドレスが返ることを確かめる。反映には時間がかかることがある。
3. サーバーの80番と443番のポートを開ける。
4. [deploy/nginx-site.conf](../deploy/nginx-site.conf) の先頭にある手順で、証明書を取り、設定を置く。

### B. Cloudflare Tunnel
サーバーのポートを開けずに済む。自宅のPCで動かす場合にも向く。
1. `djtake17.com` をCloudflareに追加し、取得した会社の画面で、ネームサーバーをCloudflareに指定されたものへ変える。
2. Cloudflareの「Zero Trust」→「Networks」→「Tunnels」でトンネルを作り、トークンを `.env.production` の `CLOUDFLARE_TUNNEL_TOKEN` に書き、`COMPOSE_PROFILES=cloudflare` の先頭の `#` を外す。
3. 公開ホスト名を `dtm.djtake17.com`、サービスを `http://web:8080` にする。`dtm` のDNSレコードは、この時に作られる。
4. 「SSL/TLS」→「Edge Certificates」で「Always Use HTTPS」をオンにする。
5. **Cloudflareは、無料とProでは1回の送信が100MBまで。** `WAVEFORGE_MAX_UPLOAD_MB=95` の先頭の `#` を外すと、大きなファイルは送る前に画面で断る。長い動画を取り込みたい場合はAを選ぶ。

CloudflareのDNSとプロキシだけを使い、サーバーにはnginxを置く形でもよい。その時はSSL/TLSの方式を「Full (strict)」にする。「Flexible」はCloudflareとサーバーの間が暗号化されないので使わない。

## 5. 起動
```bash
docker compose up -d --build
```
`.env` の `COMPOSE_FILE` と `COMPOSE_PROFILES` により、公開用の設定とCloudflare Tunnelも一緒に起動する。

**最初に管理者のGoogleアカウントで登録する。** そのサーバーにローカルモードで作ったデータがあれば、管理者のものになる。
手元のPCの曲を移すには、「ファイル」→「プロジェクトをZIPで書き出し」と「プロジェクトZIPを読み込み…」を使う。

## 6. 歌声(VOICEVOX)
使うには、`.env` に `COMPOSE_PROFILES=vocal`(Cloudflare Tunnelも使うなら `cloudflare,vocal`)と書いて `docker compose up -d` を実行する。エンジンのダウンロードに約5GB、メモリは1.5〜4GBを使う。

初期設定では管理者だけが使える。`dtm.djtake17.com` では、運営者の判断で全員に開いている(`WAVEFORGE_VOCAL_FOR=all`、2026-12-30)。トップページの注記は、この設定に合わせて変わる。

VOICEVOXの利用規約(2026-12-30に確認)には、サーバーで他の人に使わせる場合の記載が無い。全員に開く(`WAVEFORGE_VOCAL_FOR=all`)前に、[VOICEVOXの規約](https://voicevox.hiroshiba.jp/term/)と、使う声ごとの規約を確認すること。声によっては、商用や法人での利用に条件がある。

### 待機リスト
トップページで受け付けたアドレスは、管理者の「AI > アカウントとAPIキー…」の「待機リスト」に並ぶ。案内のメールは自動では送られないので、アドレスをコピーし、登録パスワードを添えて自分で送る(宛先はBCCにする)。登録が済んだ人は一覧から消える。1人あたりの送信回数は `deploy/nginx-site.conf` の `limit_req` が絞る。

別のURLで公開する時は、`frontend/index.html` の `canonical` と `og:` のURLも書き換える。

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
- **登録パスワードを変える**: サーバーの `.env` を書き換えて `up -d`。登録済みの人には影響しない。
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
