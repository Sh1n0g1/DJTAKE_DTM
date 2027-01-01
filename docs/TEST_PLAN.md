# テスト計画

| 対象 | 場所 | 主な確認内容 |
|---|---|---|
| エンジン | `engine/test` | 発音位置のサンプル精度、ループ、遅延補正、サイドチェーン、オートチューン、各エフェクト、サンプラー音程、音源パック、ラウドネス |
| トランスゲート | `engine/test/trance-gate.test.ts`、`backend/tests/test_api.py` の `test_trance_gate`、`frontend/e2e/effects.spec.ts` | 開閉の長さ(サンプル単位)、無音と素通し、テンポ変更・シーク・ループ・1時間後の位置、クリック、段階的なオートメーション、書き出し、ステップを描く操作 |
| 解析 | `backend/tests/test_dsp.py` | A1〜C6の音程、無音・ノイズ・和音の判定不能、セント、スペクトル、LUFS |
| API | `backend/tests/test_api.py` | 全コマンド、Undo/Redo、競合、冪等性、動画の取り込み、録音、書き出し形式、ZIP、認証・パス検証 |
| スライサー | `backend/tests/test_slicer.py` | 29.14の各ケース |
| 音源 | `backend/tests/test_instruments.py` | SFZ読み込み、導入、不正アーカイブの拒否。実アーカイブの3件は環境変数を指定した時だけ実行 |
| MCP | `mcp-server/tests` | ツール単体、REST/コマンド名との一致、MCPだけで作曲→WAV |
| フロント単体 | `frontend/src/**/*.test.ts` | テイク分割、EQ応答、座標・量子化など |
| 画面E2E | `frontend/e2e` | 実際のChromiumで、取り込み→再生時のメーター、鍵盤演奏、録音、編集、スライス、外部編集の反映 |
| チュートリアル | `backend/tests/test_tutorial.py`、`frontend/src/tutorial/tutorial.test.ts`、`frontend/e2e/tutorial-*.spec.ts` | 練習素材の生成、判定と案内の配置の計算。E2Eは、`01`〜`12`=各レッスンの完了・合格しない操作・お手本・スキップ、`core`=初回・再読込・再開・やり直し・元の曲の不変、`vocal`=歌のレッスン`13`〜`18`(マイクあり・なし、スキップ、出典の表示)、`sound`=音が出ない時の確認、`layout`=1366×768・1920×1080・900×700での対象と案内の重なり |
| 音楽制作講座 | `backend/tests/test_course.py`、`frontend/src/course/*.test.ts`、`frontend/e2e/course-*.spec.ts` | 各回の開始と引き継ぎ、書き出し範囲(8小節=960,000サンプル)。拍変換、根音と最低音、転回形、お手本で必ず達成になること、進捗復元。音声テストは全版の非無音・差・割れ、切り替えの同期、補正後の大きさ。E2Eは初回試聴(スピーカーへの出力を測定)、タップ、ドラム、和音、ベース、再開、保存、WAV、全14回の通し、狭い画面。毎回、元の曲が変わらないことを確認 |
| 作曲講座 | `backend/tests/test_compose.py`、`frontend/src/compose/compose.test.ts`、`frontend/e2e/compose.spec.ts` | 8小節=19.2秒と余韻、スネア位置、転回形の根音、下書き・残す・取り消し、複製後の独立編集、「試す操作」だけで必ず達成になること、仮の伴奏の区別、見本の非無音・差・割れ。E2Eは3つの入口から完成・保存・WAVまで、読み込み直し、中断と再開、DAWとの往復 |
| AI Chatの表示 | `frontend/src/shell/markdown.test.ts`、`frontend/e2e/chat-markdown.spec.ts` | 見出し・表・コード・改行、日本語の括弧に接した太字、`~` の扱い、HTML・画像・危険なリンクを要素にしないこと、欄の幅を広げないこと。AIには送らない |
| トラックのグループ | `backend/tests/test_api.py` の `test_group_tracks`、`frontend/src/shell/groups.test.ts`、`frontend/e2e/groups.spec.ts` | まとめる・解除・元に戻す、出力先、表示の順、折りたたみ、ドラッグでの出し入れ |
| 歌詞 | `backend/tests/test_api.py` の `test_lyrics`、`frontend/src/editors/editors.test.ts`、`frontend/e2e/lyrics.spec.ts` | 1音ずつの分け方、和音と選択範囲、移調・分割の後も残ること、MIDIの書き出しと読み込み(UTF-8、Shift_JIS)、画面での1音ずつの入力と一括の割り当て、歌詞一覧の表示の切り替えと再生中の自動スクロール |
| 歌声 | `backend/tests/test_vocal.py`(偽のエンジン)、`frontend/e2e/sing.spec.ts`(本物のエンジン。無ければ案内の表示だけ) | 長音・複数文字・和音・短い音符・先頭の音符、置く位置、作り直しの置き換え、エラー時に曲が変わらないこと。E2Eでは出来た音の音程を実測 |

実行方法は `CLAUDE.md`。MCPのE2E:

```bash
WAVEFORGE_API_TOKEN=… WAVEFORGE_E2E_MCP_URL=http://localhost:5041/mcp python -m pytest mcp-server/tests/test_e2e.py
```
`test_server.py` はトークンの環境変数を書き換えるため、E2Eとは別のプロセスで実行する。

## 人が確かめる項目
自動テストは数値とメーターで「音が出ている」ことまでを確かめる。次は耳と実機が必要。
- チュートリアルの聴き比べが説明どおりに聴こえるか、レッスン10をClaude Codeから行う操作
- 作曲講座の見本と仮の伴奏が、説明文どおりに聴こえるか
- 音楽制作講座の各版が、説明文どおりに聴こえるか
- 音色・ミックスの良し悪し、オートチューンの質感、ストレッチの劣化
- 実マイクでの録音レイテンシ補正(E2Eは疑似マイク)、オーディオインターフェース、MIDIキーボード
- 長時間・多トラックでの音切れ
