# DJTK17-DTM 開発メモ

アプリ名は「DJTK17-DTM」(旧称 WaveForge、DJTK-DTM)。小文字の `waveforge` は、保存データ・Dockerボリューム・環境変数・MCP登録名の識別子なので変えない。ロゴは `frontend/public/logo.png`。

仕様の原典は `PROMPT.md`(編集しない)。見た目のルールは `DESIGN.md`。進捗と残作業は `docs/ROADMAP.md`、REST/WSの契約は `docs/API.md`。

## 守ること
- 音を作る処理は `engine/`(TypeScript)だけに置く。ブラウザのAudioWorkletと書き出し用CLIが同じコードを使い、「再生=書き出し」を保つ。例外は歌声(`services/vocal.py`)で、外部エンジンの結果を素材として取り込む。
- 動画の絵は `backend/app/services/video.py` だけで描く。音は `render.render_docs`(engine)のものをそのまま使い、画面の見本も同じコードで1枚描く。テープストップ・ピッチベンドの動きと、スタッター・グリッチ・リバース・ゲート・フィルター・ディレイ・リバーブの見え方は `services/warp.py` が計算する。engineの式を変えたら、ここも合わせる。
- 編集は必ずCommand(`backend/app/services/commands.py`)を通す。GUI・REST・MCP・AIチャットで別経路を作らない。
- エフェクト/シンセ/サンプラー/スライサーの定義は `shared/gen_spec.py`、音源パックは `shared/gen_instruments.py`、講座の音と試聴版は `shared/gen_course.py`(作曲講座は `shared/gen_compose.py`、エフェクト講座の曲は `shared/gen_effects.py`)を直して再生成する。JSONを手で編集しない。
- エフェクト付きのクリップは、エンジンでは `clip:<ID>` という専用のチャンネル(`engine.ts` の `lane`)を通る。クリップを作る・写す処理を足す時は、`effects` に新しいIDを振る(`_fresh_fx`)。
- 位置は整数フレーム(48kHz)かtick(PPQ 960)。変換は `TempoMap` だけで行う(TS: `engine/src/time.ts`、Python: `services/timeutil.py`)。
- オートメーションは直線補間。選択肢を切り替える項目は、`gen_spec.py` で `stepped()` を付けると、点の位置で(サンプル単位で)切り替わる。値は選択肢の番号なので、並びを変えない。
- 解析できない時は推測値を返さず、`null` と理由を返す。未実装の操作は無効にして理由を示す。
- `.env` にはAPIキーが入る。読まない・表示しない・コミットしない。
- 利用者のデータを足す時は、モデルに `Owned` を付け、読み出し口で持ち主を確かめる(他人のものは404)。URLにIDがあるAPIは `security.py` の `_checks()` に登録する。登録し忘れると500になり、`test_public.py` も失敗する。
- 音源を足したら、`backend/app/services/gm.py` の対応表(MIDIの音色番号→音源)にも足す。
- AIのモデルを足す・替える時は `services/ai_models.py` の `MODELS` と `PRICES` を直す(単価は公式の料金ページで確かめる)。公開モードで自分のキーが無い人は、サーバーのキーで `SHARED` のモデルだけを、月の上限まで使える。
- 公開モードでは、ファイルやDBに書く前に `quota.spend()`、音を丸ごと読む前に `quota.short()`、文書を複製するCommandでは `room()` を呼ぶ。重いAPIは `limits.py` の `HEAVY` に足す。
- 公開モード(`WAVEFORGE_SITE_URL` あり)とローカルモードの両方で動くようにする。ローカルはログイン無しのまま保つ。
- nginxは、locationに `proxy_set_header` / `add_header` を1つでも書くと上位の設定を引き継がない。必要なものを全て書く。

## 構成
`engine/` DSP・エンジン・render CLI / `shared/` 定義 / `backend/` FastAPI / `mcp-server/` RESTのMCPラッパー / `frontend/` React
frontend: `stores/project.ts` の `exec()` が編集の唯一の入口、`audio/engine.ts` がワークレットの窓口、`shell/` 外枠、`editors/` 下部エディタ、`sampler/` サンプラー・スライサー・音源・鍵盤、`tutorial/` レッスン(本文は `lessons.ts`、対象は `data-tour` のID)、`course/` 音楽制作講座(本文は `lessons.ts`)、`account/` ログイン・アカウント(公開モード)、`landing/` ログイン前のページ(文章を変えたら `landing/fonts.sh` でフォントを作り直す)、`phone/` スマホの再生専用画面(サーバーが作るMP3を鳴らす)、`compose/` 作曲講座(本文は `lessons.ts`、編集は `store.ts` の `put()` で下書きに書く)、`effects/` エフェクト講座(本文は `lessons.ts`、曲には何も書かず `audio.audition()` で鳴らす)。エフェクトを足す時は、講座の本文と曲も足す。`vocal/` ボーカルモード(録音・音程エディタ・声の加工。設計は `docs/VOCAL.md`、音は `engine/src/vocal/`、サーバーは `services/vocal_mode.py`)。文字列は `t('日本語')`、英訳は各フォルダの `en.ts`。

## コマンド (ホストにNodeは不要)
```bash
docker compose up -d --build                         # http://localhost:5041
./dk.sh engine npx vitest run                        # エンジン
./dk.sh frontend npx tsc --noEmit && ./dk.sh frontend npx vitest run
docker build -f backend/Dockerfile --target test -t wf-test . && docker run --rm wf-test
./e2e.sh                                             # 起動中の画面をPlaywrightで操作
./e2e-public.sh                                      # 公開モード。使い捨ての環境を立てて試す
```
Git BashからDockerにコンテナ側のパスを渡す時は `MSYS_NO_PATHCONV=1` を付ける。
