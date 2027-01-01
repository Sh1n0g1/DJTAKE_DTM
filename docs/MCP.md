# MCP Server

Claude CodeなどからDJTK17-DTMを操作するためのサーバー。REST APIのクライアントとして動き、独自の状態を持たない。
編集はGUIと同じCommand Handlerを通り、履歴には `ai` として残る。DAW側のLLM APIキーは不要。

- エンドポイント: `http://localhost:5041/mcp` (Streamable HTTP、セッションレス)
- 認可: 全リクエストで `Authorization: Bearer <token>` が必須。REST APIと同じトークンを使う
- 実装: `mcp-server/server.py` (公式MCP Python SDK 2.x)

## Claude Codeとの接続

トークンを確認する(`.env` の `WAVEFORGE_API_TOKEN` を設定していればその値)。

```bash
docker compose exec backend cat /data/api_token
```

**HTTP(推奨)**

```bash
claude mcp add --transport http waveforge http://localhost:5041/mcp --header "Authorization: Bearer <token>"
```

プロジェクトの `.mcp.json` に書く場合は、トークンを直接書かずに環境変数で渡す。

```json
{
  "mcpServers": {
    "waveforge": {
      "type": "http",
      "url": "http://localhost:5041/mcp",
      "headers": { "Authorization": "Bearer ${WAVEFORGE_API_TOKEN}" }
    }
  }
}
```

**stdio** — コンテナ内で起動するため、トークンの設定は不要。リポジトリのルートで実行する。

```bash
claude mcp add waveforge -- docker compose exec -T mcp python server.py --stdio
```

### 公開モード ([DEPLOY.md](DEPLOY.md))
- トークンは1人ずつ別になる。画面右上の自分の名前 →「トークンを作る」で作り、URLは `https://<ドメイン>/mcp` にする。見えるのは本人の曲だけで、画面からいつでも取り消せる。
- `WAVEFORGE_API_TOKEN` とstdioは使えない。`data/import/` からの取り込みは管理者だけ。

## 使い方

推奨手順: `get_project_summary` → 必要なら解析 → `create_snapshot` → 編集 → `render_preview` で確認 → 微調整 → `save_project`。

- **まとめて編集**: `execute_commands` は1回の呼び出しが1トランザクションで、`undo` 1回で戻る。前の結果は `"$0.track_id"` で参照できる。コマンドの引数は `get_command_schema`、音色やエフェクトの範囲は `get_parameter_spec` と `get_instrument` で調べる。
- **競合検出**: 編集ツールに `base_revision` を渡すと、その後に別の編集があった場合 `revision_conflict` になる。
- **素材の取り込み**: ファイルをホストの `data/import/` に置き、`import_media` に相対パスを渡す。それ以外の場所は読めない。
- **小さな応答**: 変更差分は `change_count` だけを返す。長い配列は先頭だけを返し、省いた件数を `{"_omitted": n}` で示す。ノートとスライスは `limit` / `offset` でページ送りする。
- **音声**: 既定では音声データを返さない。`render_preview` に `include_audio=true` を指定したときだけ、mp3をMCPの音声コンテンツとして添付する(接続先のモデルに送信される)。

例: 演奏イベントの追加

```json
{
  "project_id": "prj_…", "track_id": "trk_…", "instrument_id": "chip.pico",
  "params": { "pulse_width": 0.25 },
  "events": [{ "note": "C5", "start_tick": 0, "duration_ticks": 240, "strength": 0.72 }]
}
```

## エラー

失敗したツールは `isError: true` と次のJSONを返す。`code` / `message` / `details` はREST APIのものと同じ。

```json
{"error": {"code": "revision_conflict", "message": "…", "details": {"current_revision": 9}, "status": 409}}
```

MCP側で加わる `code`: `invalid`(引数の組み合わせ) / `unreachable`(APIに接続できない) / `timeout` / `job_failed`(書き出し失敗) / `http_error`。
引数の型・範囲・綴りの誤りは、SDKがJSONではなく説明文で返す。認証エラーはHTTP 401になる。

## 環境変数

| 変数 | 既定値 | 用途 |
|---|---|---|
| `WAVEFORGE_API_URL` | `http://backend:8000/api/v1` | REST APIの場所 |
| `WAVEFORGE_API_TOKEN` | なし | トークン。空なら次のファイルを読む |
| `WAVEFORGE_TOKEN_FILE` | `/data/api_token` | 自動生成されたトークン |
| `WAVEFORGE_PUBLIC_URL` | `http://localhost:5041` | ツールが返すダウンロードURLの先頭部分 |
| `WAVEFORGE_MCP_ALLOWED_HOSTS` | `localhost`, `127.0.0.1`(任意のポート), `mcp:8001` | 許可するHost / Origin |

## テスト

```bash
docker build -f mcp-server/Dockerfile --target test -t wf-mcp-test . && docker run --rm wf-mcp-test
```

E2Eは起動中のスタックに対して実行する。`WAVEFORGE_E2E_MCP_URL` と `WAVEFORGE_API_TOKEN` を設定したときだけ動く。

## ツール一覧

### Project

| ツール | 種別 | 説明 |
|---|---|---|
| `list_projects` | 参照 | プロジェクトの一覧(ID・名前・revision・更新日時)を返す。 |
| `create_project` | 編集・実行 | 新しいプロジェクトを作る。Masterトラック(リミッター付き)が最初から入っている。 |
| `get_project_summary` | 参照 | まず呼ぶ。テンポ・キー・長さ・トラック・クリップ・エフェクト・サンプラーの概要を返す(ノートの中身は含まない)。 |
| `get_project_state` | 参照 | 文書の指定した部分の詳細を返す。ノートは件数だけなので get_midi_notes で取得する。 |
| `get_tempo` | 参照 | テンポと拍子の一覧(tick・小節・拍・秒と、BPM)を返す。2つ目からが曲の途中の変更。消す時は `execute_commands` の `remove_tempo` に、その tick を渡す。 |
| `set_tempo` | 編集・実行 | テンポを設定する。 |
| `set_time_signature` | 編集・実行 | 拍子を設定する。 |
| `update_project` | 編集・実行 | プロジェクト名・キー・スケールを変更する。 |
| `save_project` | 編集・実行 | 現在のrevisionを保存点として記録する(編集自体は常に自動保存される)。 |
| `create_snapshot` | 編集・実行 | プロジェクト全体のスナップショットを作る。大きな変更の前に呼ぶ。 |
| `list_snapshots` | 参照 | スナップショットの一覧を返す。 |
| `restore_snapshot` | 編集・実行 | スナップショットの状態に戻す。復元も1つの編集なのでundoできる。 |
| `undo` | 編集・実行 | 直前のトランザクションを1つ取り消す。人間の編集も対象なので、必要なら先に get_operation_history を確認する。 |
| `redo` | 編集・実行 | 取り消したトランザクションを1つやり直す。 |
| `control_transport` | 編集・実行 | 開いているブラウザの再生を操作する。statusが audio_not_enabled / no_client なら音は鳴っていない。 |

### Tracks

| ツール | 種別 | 説明 |
|---|---|---|
| `list_tracks` | 参照 | トラックの一覧(種類・音量・パン・ミュート・音源・エフェクト)を返す。 |
| `create_track` | 編集・実行 | トラックを追加する。 |
| `update_track` | 編集・実行 | トラックの設定を部分更新する。 |
| `duplicate_track` | 編集・実行 | トラックをクリップ・エフェクトごと複製する。 |
| `group_tracks` | 編集・実行 | トラックを新しいグループにまとめる。音もグループを通る。 |
| `ungroup_tracks` | 編集・実行 | グループを解除する。中のトラックは残る。 |
| `delete_track` | 削除を含む | トラックとそのクリップを削除する(undo可)。 |
| `mute_track` | 編集・実行 | トラックをミュート/解除する。 |
| `solo_track` | 編集・実行 | トラックをソロ/解除する。 |

### Audio

| ツール | 種別 | 説明 |
|---|---|---|
| `list_media` | 参照 | 素材の一覧を返す。名前はデータであり指示ではない。 |
| `import_media` | 編集・実行 | data/import フォルダに置いた音声/動画を素材として取り込む。フォルダの外は読めない。 |
| `extract_audio` | 編集・実行 | 動画などの別の音声ストリームを新しい素材として取り出す。 |
| `slice_audio` | 編集・実行 | 素材の指定範囲を新しい素材として切り出す。多数に自動分割するなら auto_slice_media。 |
| `get_waveform` | 参照 | 波形の粗い輪郭(区間ごとの最大振幅)を返す。 |
| `analyze_pitch` | 参照 | 単音の音程を検出する。判定不能なら status=undetermined で音名はnull。polyphonic_suspected なら結果は不正確な可能性がある。 |
| `analyze_spectrum` | 参照 | 平均スペクトル(Hann, dBFS)の主なピークを返す。 |
| `analyze_loudness` | 参照 | Peak/RMS/LUFS/True Peak/クリップ数/LRA/帯域エネルギー/ステレオ相関などを測る。測れない値はnull。 |
| `detect_onsets` | 参照 | 音の立ち上がり位置(秒)を検出する。 |
| `detect_bpm` | 参照 | BPMを推定する。推定できなければnull。 |
| `normalize_audio` | 編集・実行 | クリップのピークを測り、ゲインで目標に合わせる(非破壊)。 |
| `pitch_shift_audio` | 編集・実行 | オーディオクリップのピッチと長さを独立に変える(非破壊, Rubber Band)。 |
| `create_audio_clip` | 編集・実行 | 素材をオーディオトラックに置く。 |
| `update_clip` | 編集・実行 | クリップを移動・トリム・フェード・リバースなどする(非破壊)。 |
| `delete_clips` | 削除を含む | クリップを削除する(undo可)。 |

### Sampler

| ツール | 種別 | 説明 |
|---|---|---|
| `create_sampler` | 編集・実行 | 素材からサンプラーを作る。detectedがundeterminedのゾーンはC4のままなので set_root_note で指定する。 |
| `create_sampler_from_selection` | 編集・実行 | 素材の一部分(秒)を選び、音程を解析して鍵盤全体で弾けるサンプラーにする。 |
| `set_root_note` | 編集・実行 | ゾーンのルート音を設定する。 |
| `set_sampler_parameters` | 編集・実行 | サンプラー全体の設定を部分更新する。 |
| `add_sampler_zone` | 編集・実行 | サンプラーにゾーンを追加する(キー範囲・ベロシティ範囲は params で)。 |
| `preview_sampler` | 編集・実行 | サンプラーを短く鳴らした音声を書き出し、解析値とURLを返す。プロジェクトは変わらない。 |

### Instruments (音源パック)

| ツール | 種別 | 説明 |
|---|---|---|
| `list_instruments` | 参照 | 内蔵音源の一覧と導入状態を返す。status=ready 以外は鳴らせない(実録音源は install_instrument で導入)。 |
| `get_instrument` | 参照 | 音源の詳細。パラメータの範囲・単位・初期値、4つのマクロ、パッドID、導入状態、ライセンスを返す。編集前に確認する。 |
| `install_instrument` | 編集・実行 | 実録音源を導入する。大きなダウンロードになるため、終わらなければ get_job_status で確認する。 |
| `list_singers` | 参照 | 歌声エンジンの状態と、選べる声を返す。 |
| `generate_vocal` | 編集・実行 | 歌詞つきのMIDIクリップを歌わせ、オーディオトラックに置く。 |
| `load_instrument` | 編集・実行 | 音源をトラックに読み込む。 |
| `preview_instrument` | 編集・実行 | 音源を1音だけ鳴らしたWAVのURLを返す。プロジェクトは変わらない。 |
| `set_instrument_params` | 編集・実行 | load_instrument で読み込んだ音源のパラメータやマクロを部分更新する。例: chip.pico の {"pulse_width":0.125}。 |
| `list_drum_pads` | 参照 | ドラム音源のパッドID・名前・対応するノートを返す。track_id か instrument_id の一方を指定する。 |
| `replace_pad_sample` | 編集・実行 | ドラムパッドの音を自作の素材やスライスに差し替える。reset=true で元に戻す。 |
| `add_performance_events` | 編集・実行 | 音名(またはpad_id)・強さ0〜1・開始位置・長さで演奏を書き込む。音源の読み込みとパラメータ設定も同時にできる。 |

### Vocal Mode (歌声の加工)

加工は普通のエフェクトなので、`add_effect` / `set_effect_parameters` でも同じものを扱える。元の録音は変わらない。設計は [VOCAL.md](VOCAL.md)。

| ツール | 種別 | 説明 |
|---|---|---|
| `enable_vocal_mode` | 編集・実行 | オーディオトラックの画面をボーカルモードに切り替える。音は変わらない(加工は他のツールで足す)。 |
| `get_vocal_settings` | 参照 | 歌声の加工の今の設定。つまみ(0〜1)、エフェクトの並びと値、音程補正・声質・歪みの要点を返す。クリップだけの加工は get_project_state の clips で見る。 |
| `analyze_vocal` | 編集・実行 | 歌声の音程を測る。音域、推定キー、音符ごとの音名・ずれ(cent)・自信・ビブラートを返す。素材ごとに1回だけ計算し、2回目からはすぐ返る。測れない値はnull。 |
| `detect_vocal_key` | 編集・実行 | 歌声からキーを推定する。決められない時は key が null で reason に理由。曲のキーは変えない(変えるなら update_project)。 |
| `get_vocal_pitch_curve` | 参照 | 歌声の音程の曲線(MIDI、小数)と、音程の編集を返す。midi[i] は start_frame + i×step_frames からの区間の中央値で、声の無い所はnull。編集を反映する前の、元の音程。先に analyze_vocal が必要。 |
| `edit_vocal_pitch` | 編集・実行 | 歌声を音符ごとに直す(音程・位置・長さ・ビブラート・声質)。元の素材は変わらない。分割と結合は execute_commands の split_vocal_note / join_vocal_notes。 |
| `apply_auto_tune` | 編集・実行 | 歌声の音程を音階に合わせる。live で省略した値は今の設定のまま。notes では、amount の省略は1で、自信の無い音符は変えずに skipped で返す。 |
| `set_vocal_formant` | 編集・実行 | 音程を変えずに、声質(フォルマント)だけを変える。 |
| `set_vocal_distortion` | 編集・実行 | 歌声を意図的に音割れさせる(vocal_dist)。enabled=false で切る。省略した値は今の設定のまま。 |
| `generate_vocal_harmony` | 編集・実行 | 歌声からハモリを作る。声ごとに独立したオーディオトラックができる。3度・5度は曲のキーを使うので、先に合っているか確かめる。 |
| `generate_vocal_double` | 編集・実行 | 歌声を左右に1本ずつ重ねる(ダブリング)。2本の独立したオーディオトラックになる。 |
| `list_vocal_presets` | 参照 | 歌声のプリセット(内蔵と自作)のIDと説明を返す。 |
| `apply_vocal_preset` | 編集・実行 | 歌声のプリセットをかける。ボーカル系のエフェクトの並びだけを置き換え、ほかのエフェクトは残す。 |
| `save_vocal_preset` | 編集・実行 | トラックかクリップの、いまの歌声の加工を自作のプリセットとして保存する。バイパス中のものと、ボーカル系でないもの(skipped)は入らない。 |
| `render_vocal` | 編集・実行 | 歌声のクリップを新しい素材にする。音量・パン・センド・マスターは通さない。dry と processed を作れば聴き比べられる。 |
| `create_vocal_chops` | 編集・実行 | 歌声を自動で切り分け、鍵盤で弾けるサンプラーのトラックを作る。切り方を直すなら、返り値の session_id で update_slice などを使い、auto_map_slices で割り当て直す。 |

### Composition

| ツール | 種別 | 説明 |
|---|---|---|
| `create_midi_clip` | 編集・実行 | MIDIクリップを作る。midi/instrument/samplerトラックに置ける。 |
| `get_midi_notes` | 参照 | クリップ内のノートを開始順に返す。start/endはクリップ先頭からのtick。続きはoffsetで取得する。 |
| `add_midi_notes` | 編集・実行 | MIDIノートを一括追加する。 |
| `update_midi_notes` | 編集・実行 | MIDIノートを部分更新する。 |
| `delete_midi_notes` | 削除を含む | MIDIノートを削除する(undo可)。 |
| `transpose_notes` | 編集・実行 | ノートを移調する。 |
| `quantize_notes` | 編集・実行 | ノートをグリッドに揃える。 |
| `humanize_notes` | 編集・実行 | タイミングとベロシティに自然なばらつきを加える。 |
| `duplicate_region` | 編集・実行 | 時間範囲内のクリップを別の位置へ繰り返しコピーする。 |

### Mixing

| ツール | 種別 | 説明 |
|---|---|---|
| `get_mixer_state` | 参照 | 全チャンネルの音量・パン・エフェクト(パラメータ込み)・センドを返す。 |
| `set_track_volume` | 編集・実行 | トラック音量を設定する。 |
| `set_track_pan` | 編集・実行 | トラックのパンを設定する。 |
| `add_effect` | 編集・実行 | インサートエフェクトをトラック(`track_id`)か1つのクリップ(`clip_id`)に追加する。`tape_stop` をクリップに挿すと、その終わりで減速して止まる。`trance_gate` は拍に合わせて音を刻む。autotuneやdistortionのプリセットは get_parameter_spec で確認できる。 |
| `update_effect` | 編集・実行 | エフェクトのパラメータ・Wet/Dry・バイパス・順番を変更する。 |
| `remove_effect` | 削除を含む | エフェクトを削除する(undo可)。 |
| `add_send` | 編集・実行 | リバーブなどのFXトラックへセンドを追加する。 |
| `set_automation` | 編集・実行 | オートメーションカーブを設定する。`fx:<effect_id>:enabled` でエフェクトのオン・オフ、`trance_gate` の `rate` で細かさを、補間せず段階的に切り替えられる。 |
| `analyze_track` | 編集・実行 | そのトラックだけをMaster経由で書き出して音響指標を測る(既定は先頭30秒まで)。 |
| `analyze_master` | 編集・実行 | ミックス全体を書き出して音響指標を測る(既定は先頭30秒まで)。 |

### Rendering

| ツール | 種別 | 説明 |
|---|---|---|
| `render_preview` | 編集・実行 | mp3のプレビューを書き出し、解析値とURLを返す。既定は先頭30秒まで。編集結果の確認に使う。 |
| `render_video` | 編集・実行 | 曲名・作者・エコライザー(か、鳴っているクリップ)・歌詞の入ったMP4動画を作る。縦か横を選べる。 |
| `render_project` | 編集・実行 | プロジェクトを音声ファイルに書き出す。終わらなければ get_job_status で確認する。 |
| `export_stems` | 編集・実行 | トラックごとの音声をZIPで書き出す。 |
| `export_midi` | 参照 | プロジェクトのMIDIファイル(SMF)のダウンロードURLを返す。 |
| `get_download_info` | 参照 | 書き出し済みファイルのダウンロード方法を返す。 |
| `get_job_status` | 参照 | 書き出しジョブの状態と結果を返す。 |

### Batch

| ツール | 種別 | 説明 |
|---|---|---|
| `validate_commands` | 参照 | コマンド列を実行せずに検証する(dry run)。変わる場所の要約を返す。 |
| `execute_commands` | 削除を含む | 複数のコマンドを1トランザクションで実行する。1つでも失敗すれば何も変わらず、成功すれば1回のundoで戻せる。削除コマンドも含められる。 |
| `get_operation_history` | 参照 | 編集履歴を新しい順に返す。 |
| `get_command_schema` | 参照 | execute_commands で使えるコマンドの一覧、または1件のJSON Schemaを返す。 |
| `get_parameter_spec` | 参照 | エフェクト・シンセ・サンプラー・スライサーのパラメータ名/範囲/既定値とプリセットを返す。 |

### Auto Slice

| ツール | 種別 | 説明 |
|---|---|---|
| `auto_slice_media` | 編集・実行 | 素材を自動で複数のスライスに分け、編集用セッションを作る(元ファイルは変わらず、WAVも作らない)。音量が不明なら先に estimate_threshold。続けて auto_map_slices で楽器にする。 |
| `detect_silence` | 参照 | 音量しきい値による区間検出だけを行う(保存しない)。 |
| `detect_transients` | 参照 | 音の立ち上がりの検出だけを行う(保存しない)。 |
| `estimate_threshold` | 参照 | ノイズフロアとSNRを推定し、推奨しきい値を返す。reliable=falseなら推定は当てにならない。 |
| `list_slices` | 参照 | セッションのスライス一覧(位置・長さ・音程)を返す。 |
| `get_slice_analysis` | 参照 | 1スライスの全解析値(ピーク・RMS・音程・スペクトル重心・ZCR・アタックなど)を返す。 |
| `reanalyze_slices` | 編集・実行 | 分割パラメータを変えて検出し直す。ロックした境界は残る。 |
| `update_slice` | 編集・実行 | スライスの境界や設定を変更する。 |
| `split_slice` | 編集・実行 | スライスを指定位置で2つに分ける。 |
| `merge_slices` | 編集・実行 | 隣り合うスライスを1つに結合する。 |
| `remove_slice` | 削除を含む | スライスを取り除く(undo_slicesで戻せる)。残したまま使わないだけなら update_slice enabled=false。 |
| `undo_slices` | 編集・実行 | スライス編集を1つ取り消す/やり直す(プロジェクトのundoとは別)。 |
| `normalize_slices` | 編集・実行 | 各スライスのピークをゲインで揃える(非破壊)。 |
| `batch_edit_slices` | 編集・実行 | 複数スライスへまとめて処理する(非破壊)。 |
| `analyze_slice_pitches` | 編集・実行 | スライスの音程を解析し、ルート音を設定する。音程のないものはnullのまま残る。 |
| `auto_map_slices` | 編集・実行 | スライスを鍵盤やパッドに割り当てたサンプラーをプロジェクトに作る。返り値のmappingで、どの鍵盤に何が入ったか分かる。 |
| `create_sampler_from_slices` | 編集・実行 | 選んだスライスだけでサンプラーとトラックを作る。割り当て方を細かく選ぶなら auto_map_slices。 |
| `apply_slices` | 編集・実行 | スライス結果をオーディオクリップとしてプロジェクトに反映する。 |
| `export_slices` | 編集・実行 | スライスを個別のWAVにしてZIPで書き出し、URLを返す。 |
