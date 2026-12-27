# 要件

原典は `PROMPT.md`。ここには優先順位と解釈だけを書く。

## 目的
Future Kawaii Bass / Hyperpop を作れる、AIから操作可能なローカルDAW。

## 冒頭の要望への対応
| 要望 | 対応 |
|---|---|
| ポートは5040以降 | 5041 (nginx) のみを 127.0.0.1 に公開。`WAVEFORGE_PORT` で変更可 |
| Future Kawaii Bass / Hyperpop | スーパーソー等のプリセット、`ott`、`pump`(拍同期ダッキング)、サイドチェーン、ボーカルチョップ用サンプラー |
| オートチューン | `autotune` エフェクト。キー/スケール、リチューン速度(0ms=ケロケロ)、移調。モニタリング中にも効く |
| 意図的な音割れ | `distortion`(hard/fold/fuzz等)、`bitcrusher`、トラックは内部float処理なので意図した箇所だけ割れる |

## マイルストーン
1. 録音または動画から切り出した音を解析し、サンプラーに登録し、鍵盤で弾ける
2. 外部AIがAPIだけで、そのサンプラーを使って作曲・編集・書き出しできる

## 原則
未実装機能は無効化して明示する。測定できない値は `null`。架空の値を出さない。

## 追加要望: Auto Slicing (自動サンプリング) — 最重要・Phase 2
原典は `PROMPT.md` 29章。Silence / Transient / Peak / Pitch / Beat Grid / Hybrid / Manual の7方式、Auto Threshold、
ロック可能な手動境界、サンプルごとの解析、Chromatic / Pitch / Instrument / Drum Pad マッピング、REST・MCP・GUIの共通処理。
スライスは元素材への参照と開始(含む)・終了(含まない)フレームだけを持ち、WAVはExport時に初めて作る。

## 追加要望: 内蔵音源パック (第30章)
原典は `PROMPT.md` 30章。電子音源14種は独自合成で常に利用可能。ピアノ(FreePats Upright Piano KW)とドラム(MuldjordKit)は初回起動時に取得し、
失敗してもDAWは動く。音源定義はプロジェクト外(カタログ)に置き、トラックには `{type:"pack", instrument_id, version, params, seed, pads}` だけを保存する。
