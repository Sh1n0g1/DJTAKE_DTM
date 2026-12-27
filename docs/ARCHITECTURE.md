# アーキテクチャ

```text
Browser (React + Canvas)                    Claude Code / Codex / Python
  │  UI ── Zustand store                        │ MCP (HTTP)        │ REST
  │  AudioWorklet ← engine/ (共通DSP)           │                   │
  ▼                                             ▼                   ▼
nginx :5041 ── /  静的配信   /api, /ws → backend   /mcp → mcp-server ──REST──┐
                                         │  ◀───────────────────────────────┘
                                         ├ Command Handler (唯一の編集経路)
                                         ├ SQLite + media (named volume /data)
                                         └ node render.js ← engine/ (共通DSP)
```

## 主要な決定

| # | 決定 | 理由 |
|---|---|---|
| 1 | DSPはTypeScriptで1実装 (`engine/`)。AudioWorkletとNodeの両方で動かす | 再生と書き出しで同じコード・同じ時間管理になる。ヘッドレスChromiumやWASMのツールチェーンが不要 |
| 2 | プロジェクトは「IDをキーにした辞書」のJSON文書1つ | 汎用の構造差分がそのまま Undo / Redo / 変更差分 / WebSocket同期 / 競合検出 に使える |
| 3 | 編集は全て `POST /projects/{id}/commands` と同じ Command Handler を通る。個別RESTは薄いラッパ | GUI・API・MCPの挙動が一致する |
| 4 | エフェクト・シンセ・サンプラーのパラメータ定義は `shared/spec.json` のみ | 検証(Python)・UI(React)・DSP(TS)・MCP説明が同じ定義を読む |
| 5 | 内部PCMは 48kHz / float32 WAV に統一 | クリップ位置を整数フレームで一意に表せる。書き出し時に soxr で 44.1/96kHz に変換 |
| 6 | ストレッチ/ピッチは Rubber Band の派生ファイル(キャッシュ)で、元素材は不変 | 非破壊。クリップには倍率と半音だけを保存 |
| 7 | 公開ポートは 5041 の1つ | 5040 は Windows の接続デバイスプラットフォームサービスが使用していることが多い |

## ライブラリとライセンス

FastAPI(MIT) / SQLAlchemy(MIT) / NumPy・SciPy(BSD) / librosa(ISC) / SoundFile(BSD, libsndfile LGPL) /
soxr(LGPL) / mido(MIT) / MCP Python SDK(MIT) / React・Zustand・Vite・Tailwind(MIT)。
FFmpeg と Rubber Band CLI(GPL) は**別プロセスとして**引数配列で実行する。イメージを再配布する場合はGPLの条件に従うこと。
Tone.js / wavesurfer.js は、共通DSP方式と競合するため不採用。

## 同期と競合

- 1トランザクション = 1 revision = 1 Undo。
- `base_revision` が現在より古い場合、既定では 409。`on_conflict: "merge"` では、間に変更された箇所と重なる場合だけ 409。
- 確定した変更は `patch` として WebSocket に流れ、ブラウザの store と AudioWorklet が同じ patch を適用する。

## チュートリアル (`frontend/src/tutorial/`)
編集の経路は増やさない。画面の操作の結果を観察して判定するだけで、お手本とスキップも同じ `exec()` を通る。
```text
lessons.ts  本文・対象ID・判定名・お手本名 (ここだけ直せば内容を変えられる)
checks.ts   登録済みの達成判定。文書・練習プロジェクトのID・発音の記録だけから決める
acts.ts     お手本とスキップで使う操作
probe.ts    手順中の発音・試聴・再生の記録。エンジンの watch 通知から作る(音には影響しない)
store.ts    進行・保存・再開・チェックポイント・お手本の複製
panels.ts   閉じているパネルの開き方   place.ts 案内を対象に重ねない配置
```
手順を足す時は `lessons.ts` に書き、内容の意味が変わる変更では `version` を上げる(古い途中経過は作り直しになる)。対象には座標ではなく `data-tour` / `data-testid` を使う。

## 音楽制作講座 (`frontend/src/course/`)
```text
shared/gen_course.py → course.json   底本のノート、和声、各回の初期状態、試聴の差分、出典
lessons.ts  本文・問い・課題・ヒント・解答      checks.ts  再現課題の判定 (好みの問いは判定しない)
hints.ts    イベント情報だけを読むヒント        acts.ts    お手本と道具の操作 (全て exec() を通る)
audition.ts 試聴用の文書                      loud.ts    版ごとの大きさの測定 (Worker)
store.ts    進行・保存・再開・引き継ぎ          views.tsx / tools.tsx / Course.tsx  画面
```
試聴は、全ての版のトラックを1つの文書に並べ、聴く版以外をミュートしてエンジンに渡す(`audio.audition(doc)`)。切り替えで送るのはミュートと音量の差だけなので、位置がずれず、編集中の曲にも触れない。音量補正はこの文書のマスターにだけ掛ける。目標は、どの版も-1 dBFSを超えずに届く大きさで、一番大きい版を超えない。

## 作曲講座 (`frontend/src/compose/`)
```text
shared/gen_compose.py → compose.json   コード表、見本、仮の伴奏、音源
lessons.ts  本文・課題・判定・ヒント集        moves.ts   「試す操作」。ノートを受け取り、変えるパートだけを返す純粋な関数
draft.ts    下書きの読み書き (Commandの列)    advice.ts  一つの観察と一つの実験 (ブラウザの中だけ)
audition.ts 変更前・変更後・見本・仮の伴奏を並べた試聴用の文書 (course/audition.ts を使う)
store.ts    進行・保存・再開                  views.tsx / tools.tsx / Compose.tsx  画面
```
編集した版は、同じトラックに置いた、ミュート済みの「下書き」という名前のクリップに書く。元のクリップには触れないので、残すまで元の演奏は変わらず、書き出しにも入らない。「この版を残す」は、元のクリップの差し替えと下書きの削除を1回のトランザクションで行う。音量の変更だけは、残すまでブラウザに置く。仮の伴奏は試聴用の文書にだけ足し、プロジェクトには書かない。

## 歌声 (`backend/app/services/vocal.py`、`frontend/src/editors/Sing.tsx`)
VOICEVOX ENGINEを別コンテナ(`profiles: [vocal]`)で動かし、`vocal` ネットワーク(internal)でbackendとだけつなぐ。クリップを0.6秒以上の休みでフレーズに分け、1つずつ作って、48kHzの本来の位置に置く。エンジンの1フレームは512サンプル(約10.7ms)なので、音の頭はフレーズの先頭からの丸めで最大約5msずれる。

結果は録音と同じ「素材」になり、トラックの作成、クリップの配置、元のトラックのミュートを1回のトランザクションで行う。再生と書き出しは `engine/` のままなので一致する。素材の `info.vocal.clip_id` で元のMIDIクリップを覚え、作り直した時は前の歌声を置き換える。
