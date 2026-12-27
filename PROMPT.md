Dockerで利用するポートは5040以降にしてほしい。

作曲でやりたいのはFuture Kawaii BaseとかHyper Popとか。
ボーカルはオートチューンにしたり、意図的な音割れを生みたい。


# Project: Web-based AI-Native Digital Audio Workstation

あなたはプロフェッショナルなDAW開発者、音声信号処理エンジニア、
フルスタックエンジニアです。

Docker Composeで起動できる、Webブラウザベースの本格的な
Digital Audio Workstation（DAW）を開発してください。

仮称は「WaveForge」とします。

要件定義だけで終了せず、実際に動作するアプリケーションを実装してください。

# 1. コンセプト

以下の4つを主要な機能とする。

1. マルチトラック録音・編集・ミキシング
2. 音声・動画ファイルからのサンプリング
3. 周波数解析・音程検出・サンプラーによる楽器化
4. AIエージェントによる作曲・編集・ミキシング

CubaseのようなプロフェッショナルDAWの操作性を参考にする。

独自のUIデザイン、アイコン、配色を使用する。

すべての主要な編集操作をAPI経由でも実行できるようにする。

GUIとAPIは共通のプロジェクトデータと編集ロジックを利用する。

# 2. 動作環境

- Windows 11
- WSL2
- Docker Desktop
- Docker Compose
- Google Chrome
- Microsoft Edge
- PCブラウザでの利用を前提とする
- 1920x1080以上を推奨
- 1366x768でも基本操作が可能なこと
- GPUなしでも動作すること
- localhostで利用可能なこと
- 音声ファイルは原則としてローカル環境内で処理すること

以下のコマンドで起動できるようにする。

```bash
docker compose up -d --build
```

# 3. 技術スタック

## Frontend

- React
- TypeScript
- Vite
- Zustand
- Tailwind CSS
- Web Audio API
- AudioWorklet
- Canvas API
- Web Workers
- Web MIDI API（対応ブラウザのみ）

必要に応じて以下を利用してよい。

- Tone.js
- wavesurfer.js
- WebAssembly

大量の波形やMIDIノートをDOM要素として描画しないこと。

タイムライン、波形、ピアノロールはCanvasを中心に実装する。

## Backend

- Python
- FastAPI
- Pydantic
- SQLAlchemy
- SQLite
- NumPy
- SciPy
- librosa
- SoundFile
- FFmpeg
- Rubber Band Libraryまたは同等の音声処理ライブラリ
- WebSocket

ライブラリの互換性、ライセンス、保守状況を確認して選定すること。

## AI Integration

- REST API
- OpenAPI
- MCP Server
- JSON Schema

外部LLMサービスを利用しなくてもDAW本体が動作する設計にする。

## Infrastructure

- Docker Compose
- Nginx
- Docker Volume
- CPUベースでの動作

# 4. ディレクトリ構成

以下を基本構成とする。

```text
waveforge/
├── compose.yaml
├── .env.example
├── README.md
├── CLAUDE.md
├── frontend/
│   ├── Dockerfile
│   └── src/
│       ├── audio/
│       ├── components/
│       ├── timeline/
│       ├── mixer/
│       ├── sampler/
│       ├── pianoroll/
│       ├── analysis/
│       ├── stores/
│       └── api/
├── backend/
│   ├── Dockerfile
│   ├── app/
│   │   ├── api/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── services/
│   │   ├── dsp/
│   │   ├── rendering/
│   │   └── websocket/
│   └── tests/
├── mcp-server/
├── nginx/
├── docs/
└── data/
    ├── projects/
    ├── recordings/
    ├── samples/
    ├── cache/
    └── exports/
```

# 5. UI / UX

## 5.1 デザイン

Cubaseのような高機能なDAWの操作性を参考にする。

- プロフェッショナルなダークテーマ
- 情報密度の高いレイアウト
- コンパクトなツールバー
- トラックごとの色分け
- 視認性の高い波形
- 滑らかな再生位置カーソル
- 小節・拍・秒単位のルーラー
- リサイズ可能な各パネル
- ドッキング可能なエディタ
- 右クリックコンテキストメニュー
- ドラッグ＆ドロップ
- キーボードショートカット
- 日本語UIを標準とする
- 英語への切り替えに対応できる構造

一般的なWeb管理画面のような巨大なカード、
過剰な余白、装飾的なグラデーションは避ける。

## 5.2 カラーパレット

- Application Background: #181B20
- Panel Background: #24282F
- Toolbar: #303640
- Timeline Background: #1E2229
- Grid: #383E48
- Text: #E3E7ED
- Secondary Text: #9CA6B5
- Accent: #58A6FF
- Record: #EF5350
- Play: #66BB6A
- Selection: #3478C8

## 5.3 画面構成

### 上部 メニューバー

- File
- Edit
- Project
- Audio
- MIDI
- Transport
- Studio
- AI
- Help

### 上部 トランスポート

- 先頭に戻る
- 巻き戻し
- 再生
- 一時停止
- 停止
- 録音
- ループ
- メトロノーム
- BPM
- 拍子
- 現在位置
- 小節・拍・Tick表示
- 時分秒・ミリ秒表示
- Master Level Meter

### 左側 Inspector

選択したトラックの詳細設定を表示する。

- トラック名
- トラックカラー
- 入力デバイス
- 出力先
- Volume
- Pan
- Mute
- Solo
- Record Arm
- Monitor
- Inserts
- Sends
- EQ
- Automation

### 中央 Arrangement View

- マルチトラック
- オーディオ波形
- MIDIイベント
- タイムライン
- 再生位置
- ループ範囲
- マーカー
- グリッド
- 範囲選択
- オートメーションカーブ

### 右側 Media Browser

- 音声素材
- 動画素材
- 録音素材
- サンプル
- サンプラー音源
- プリセット
- 素材検索
- プレビュー再生
- AI Chat

### 下部 Lower Zone

タブで切り替える。

- Mix Console
- Audio Editor
- Piano Roll
- Sampler
- Spectrum Analyzer
- Spectrogram
- AI Operation History

# 6. マルチトラック機能

以下のトラックを作成できること。

- Audio Track
- MIDI Track
- Instrument Track
- Sampler Track
- Group Track
- FX Track
- Master Track

各トラックは以下の操作に対応する。

- 追加
- 削除
- 複製
- 名前変更
- 色変更
- 並び替え
- 高さ変更
- ミュート
- ソロ
- 録音待機
- モニタリング
- 音量調整
- パン調整
- エフェクト追加
- ルーティング

# 7. オーディオ編集

すべての編集は原則として非破壊編集とする。

元の音声ファイルを保持し、クリップの編集情報を
プロジェクトデータとして保存する。

対応機能：

- クリップ移動
- 複製
- 分割
- 結合
- トリミング
- 範囲選択
- コピー＆ペースト
- フェードイン
- フェードアウト
- クロスフェード
- ゲイン調整
- Normalize
- Reverse
- Time Stretch
- Pitch Shift
- Silence
- Snap to Grid
- Zero Crossingへのスナップ
- Undo / Redo

マウスホイールおよび修飾キーによるズームに対応する。

波形は複数解像度のピークデータを生成し、
長時間の音声でも高速に描画できるようにする。

# 8. 録音機能

ブラウザのgetUserMediaとAudioWorkletを使用する。

- マイク一覧取得
- 入力デバイス選択
- モノラル・ステレオ録音
- 入力レベル表示
- 録音待機
- リアルタイムモニタリング
- オーバーダビング
- カウントイン
- ループ録音
- 録音レイテンシ補正
- 録音中の波形表示

音楽用途を想定し、可能な場合は以下を無効にする。

- echoCancellation
- noiseSuppression
- autoGainControl

実際に適用されたブラウザの設定を確認できるようにする。

PCMデータを取得し、WAVとして保存できるようにする。

録音中に通信が切断された場合のデータ消失を防ぐため、
チャンク単位で一時保存する。

モニタリングは初期状態でOFFとする。

# 8.1 Vocal Mode【重要】

第8章の録音機能に、ボーカル録音・編集・加工に特化したVocal Modeを追加する。

Kawaii Future Bass、Hyperpopなどの音楽制作を想定し、自然な歌声の補正から、機械的で極端なボーカル加工まで対応する。

録音経験や音楽理論の知識がなくても、プリセットを選択するだけで実用的な音作りができるようにする。

## 8.1.1 Vocal Mode UI

Audio Trackごとに以下のモードを切り替えられるようにする。

- Normal Mode
- Vocal Mode

Vocal Modeを有効にすると、専用のVocal Editorを表示する。

以下のパネルを用意する。

- Recording
- Pitch Correction
- Pitch Editor
- Voice Character
- Harmony
- Vocal Effects
- Presets

以下の情報をリアルタイムに表示する。

- 入力波形
- 入力レベル
- 出力レベル
- 現在の音程（Hz / 音名 / Octave）
- 目標音程
- 音程のずれ（Cent）
- 補正前後のPitch Curve
- Key / Scale
- Clipping Indicator
- Monitoring Latency

初心者向けのSimple Viewと、詳細設定が可能なAdvanced Viewを用意する。

Simple Viewでは以下のノブを中心に操作できるようにする。

- Tune
- Robot
- Cute
- Deep
- Distortion
- Width
- Reverb
- Delay

各ノブは実際のDSPパラメータに連動させる。

## 8.1.2 Vocal Recording

以下の機能を実装する。

- ボーカル専用録音トラック
- 伴奏を再生しながら録音
- エフェクト適用状態でのモニタリング
- Dry / Wet切り替え
- カウントイン
- パンチイン・パンチアウト
- 複数テイク録音
- Take Comping（複数テイクから良い部分を選択）
- 自動レイテンシ補正
- 入力ゲイン調整
- 録音前のマイクチェック
- クリッピング警告
- ヘッドフォン利用推奨表示

録音時は常に加工前のDry音声を保存する。

エフェクトは非破壊的に適用し、録音後も自由に変更できるようにする。

モニタリングは初期状態でOFFとする。

# 9. 音声・動画ファイルのインポート

FFmpegを使用して以下の形式に対応する。

## Audio

- WAV
- MP3
- FLAC
- AAC
- M4A
- OGG
- AIFF

## Video

- MP4
- MOV
- MKV
- WebM
- AVI

動画ファイルをインポートした場合は以下を実行する。

1. ffprobeでメディア情報を取得
2. 音声ストリーム一覧を表示
3. 使用する音声ストリームを選択
4. 音声データを抽出
5. 内部処理用PCMデータを生成
6. 波形ピークデータを生成
7. Media Browserに登録

動画プレビューと音声再生位置を同期できるようにする。

動画の任意の時間範囲を指定し、
音声だけを切り出してサンプルとして保存できるようにする。

# 10. 音声解析機能【重要】

このアプリケーションの主要機能の一つである。

音声ファイル全体または選択範囲に対して、
周波数解析と音程検出を実施できるようにする。

## 10.1 FFT Spectrum Analyzer

- FFT
- Hann Window
- FFT Size選択
    - 1024
    - 2048
    - 4096
    - 8192
    - 16384
    - 32768
- Linear / Logarithmic周波数表示
- dBFS表示
- Peak Hold
- 周波数ピーク検出
- マウス位置の周波数表示
- 周波数に対応する音名表示
- リアルタイム解析
- 選択範囲のオフライン解析

## 10.2 Pitch Detection

単音の音程検出にはYINまたはpYINを利用する。

単純にFFTの最大ピークを基本周波数として扱わないこと。

以下の情報を取得する。

- Fundamental Frequency
- Note Name
- Octave
- MIDI Note Number
- Cents Deviation
- ConfidenceまたはVoiced Probability
- Pitch Curve
- Voiced / Unvoiced
- 安定している音程区間

基準周波数はA4 = 440Hzとし、変更可能にする。

MIDIノート番号は以下の式を利用する。

midi = 69 + 12 * log2(frequency / reference_frequency)

セント差は以下の式を利用する。

cents = 100 * (midi - round(midi))

表示例：

```json
{
  "frequency_hz": 442.3,
  "note": "A4",
  "midi_note": 69,
  "cents": 9.03,
  "voiced_probability": 0.98,
  "reference_frequency": 440
}
```

音名は以下を切り替えられるようにする。

- C D E F G A B
- ド レ ミ ファ ソ ラ シ
- Sharp / Flat

オクターブ表記はMIDI 60 = C4を標準とする。

人の声、楽器音、環境音などに対応する。

無音、打撃音、ノイズなど、音程を特定できない場合は
無理に音名を表示せず「判定不能」とする。

複数の音が重なっている場合は、
単音解析の結果が不正確になる可能性を表示する。

## 10.3 音程解析UI

Audio Editor内に以下を表示する。

- 元の波形
- 時間軸に沿ったピッチカーブ
- ピアノ鍵盤に対応する背景グリッド
- 推定音名
- 基本周波数
- セント差
- チューナー表示
- 判定の信頼度

マウスで波形の一部分を選択すると、
その区間の代表音程を解析できるようにする。

代表音程は信頼度の高い有声音フレームを使用し、
外れ値の影響を受けにくい方法で算出する。

## 10.4 Spectrogram

STFTを利用し、スペクトログラムを表示する。

- X軸は時間
- Y軸は周波数
- 色は信号強度
- 対数周波数表示
- ピアノ鍵盤表示
- マウスオーバーで音名と周波数を表示
- 拡大・縮小
- 波形との同期



# 10.5 Vocal Pitch Analysis / Pitch Editor

第10章の音程解析機能を拡張し、ボーカル専用の解析・編集機能を実装する。

## 10.5.1 Vocal Pitch Detection

- Fundamental Frequency（F0）検出
- YIN / pYINなどによる単声音程解析
- Voiced / Unvoiced判定
- Pitch Confidence
- Vibrato検出
- 音程の揺らぎ検出
- 音符単位への自動分割
- 子音・無声音・ブレス区間の識別
- 推定Key / Scale
- 音域の表示

無声音や信頼度の低い区間に対して、無理に音程補正を適用しない。

## 10.5.2 Vocal Pitch Editor

録音した歌声をピアノロール形式で表示し、音程を視覚的に編集できるようにする。

- 横軸：時間・小節・拍
- 縦軸：音程
- 背景：ピアノ鍵盤・スケール
- 補正前のPitch Curve
- 補正後のPitch Curve
- 音符単位の編集ブロック
- 再生位置の表示

以下の編集操作に対応する。

- ドラッグによる音程変更
- 半音単位の移動
- Cent単位の微調整
- 音符の分割・結合
- 音符の長さ変更
- 発音タイミング変更
- Vibratoの増減
- Pitch Drift補正
- Pitch Curveの手描き編集
- 選択範囲のみ自動補正
- スケールへのスナップ
- 補正前後のA/B比較
- Undo / Redo
- 選択範囲のループ再生

編集内容は元音声と分離して保存する。

# 11. サンプラー機能【最重要】

音声・動画から切り出した任意の音を、
演奏可能な楽器として利用できるようにする。

## 11.1 サンプル作成

以下のワークフローを実装する。

1. 音声または動画を読み込む
2. 波形から任意の範囲を選択
3. 選択部分をプレビュー
4. 音程を自動解析
5. Root Noteを自動設定
6. 必要に応じて手動補正
7. サンプラーに登録
8. ピアノ鍵盤で演奏
9. MIDIトラックから演奏
10. プリセットとして保存

Root Noteが判定できない場合は手動で指定可能にする。

## 11.2 Sampler Editor

以下のパラメータを変更可能にする。

- Sample Start
- Sample End
- Loop Start
- Loop End
- Loop Mode
- Loop Crossfade
- Root Note
- Coarse Tune
- Fine Tune
- Gain
- Pan
- Reverse
- Attack
- Decay
- Sustain
- Release
- Low Pass Filter
- High Pass Filter
- Resonance
- Velocity Sensitivity
- Polyphony
- Mono / Poly
- Portamento

## 11.3 音程変更

以下の2つのモードを実装する。

### Classic Sampler Mode

再生速度を変更することで音程を変化させる。

playbackRate = 2 ^ ((targetNote - rootNote) / 12)

検出された元音声のセント差も考慮して補正する。

### Pitch Shift Mode

元の音の長さを可能な限り維持したまま、
音程を変更する。

高負荷な処理については事前レンダリングと
キャッシュを活用する。

## 11.4 Virtual Keyboard

画面下部にピアノ鍵盤を表示する。

- マウスクリックで発音
- PCキーボードで発音
- 外部MIDIキーボード対応
- オクターブ切り替え
- Root Noteのハイライト
- 発音中の鍵盤のハイライト
- ベロシティ変更
- 複数同時発音

## 11.5 Multi Sampling

複数のサンプルを鍵盤上の異なる範囲に
割り当てられるようにする。

- Key Zone
- Velocity Zone
- Root Note
- サンプルごとのチューニング
- ドラムパッドモード

# 12. MIDI・ピアノロール

AIによる作曲およびサンプラー演奏のため、
本格的なMIDI編集機能を実装する。

- MIDIノート追加
- 移動
- 長さ変更
- 複数選択
- コピー＆ペースト
- ベロシティ編集
- Quantize
- Humanize
- Transpose
- Duplicate
- Scale Highlight
- Chord入力
- MIDI Import
- MIDI Export
- Sustain Pedal
- Pitch Bend
- CC Automation

グリッドは以下に対応する。

- 1/1
- 1/2
- 1/4
- 1/8
- 1/16
- 1/32
- 1/64
- Triplet
- Dotted

内部時間管理にはPPQ 960を標準として使用する。

# 13. 内蔵音源

サンプルを持っていない状態でも作曲できるようにする。

Web Audio APIなどを利用した基本的なシンセサイザーを実装する。

- Sine
- Square
- Sawtooth
- Triangle
- Noise
- ADSR
- Filter
- LFO

以下のプリセットを用意する。

- Synth Bass
- Synth Lead
- Pad
- Pluck
- Electric Keys
- Kick
- Snare
- Hi-Hat
- Clap

音源は独自に合成するか、再配布可能なライセンスの素材を使用する。

# 14. ミキサー

CubaseのMixConsoleを参考に、
縦型のチャンネルストリップを実装する。

各チャンネルに以下を表示する。

- チャンネル名
- カラー
- Input
- Output
- Inserts
- Sends
- EQ
- Pan
- Volume Fader
- Mute
- Solo
- Record
- Monitor
- Peak Meter
- RMS Meter
- Clip Indicator
- 数値によるdB入力

Master Channelには以下を追加する。

- Stereo Level Meter
- Peak
- LUFS
- True Peak
- Spectrum Analyzer
- Limiter

メーターは実際の音声信号に基づいて動作させる。

LUFSやTrue Peakは対応する規格に基づいて計測する。

# 15. エフェクター

以下のエフェクターを実装する。

- Parametric EQ
- Compressor
- Limiter
- Noise Gate
- Reverb
- Delay
- Chorus
- Flanger
- Phaser
- Distortion
- Saturation
- High Pass Filter
- Low Pass Filter
- Stereo Width

各エフェクトは以下に対応する。

- Bypass
- Wet / Dry
- パラメータ調整
- プリセット保存
- 並び替え
- APIによる操作
- オートメーション

周波数、ゲイン、Q値などは数値でも入力可能にする。

# 8.1 Vocal Mode【重要】

第8章の録音機能に、ボーカル録音・編集・加工に特化したVocal Modeを追加する。

Kawaii Future Bass、Hyperpopなどの音楽制作を想定し、自然な歌声の補正から、機械的で極端なボーカル加工まで対応する。

録音経験や音楽理論の知識がなくても、プリセットを選択するだけで実用的な音作りができるようにする。

## 8.1.1 Vocal Mode UI

Audio Trackごとに以下のモードを切り替えられるようにする。

- Normal Mode
- Vocal Mode

Vocal Modeを有効にすると、専用のVocal Editorを表示する。

以下のパネルを用意する。

- Recording
- Pitch Correction
- Pitch Editor
- Voice Character
- Harmony
- Vocal Effects
- Presets

以下の情報をリアルタイムに表示する。

- 入力波形
- 入力レベル
- 出力レベル
- 現在の音程（Hz / 音名 / Octave）
- 目標音程
- 音程のずれ（Cent）
- 補正前後のPitch Curve
- Key / Scale
- Clipping Indicator
- Monitoring Latency

初心者向けのSimple Viewと、詳細設定が可能なAdvanced Viewを用意する。

Simple Viewでは以下のノブを中心に操作できるようにする。

- Tune
- Robot
- Cute
- Deep
- Distortion
- Width
- Reverb
- Delay

各ノブは実際のDSPパラメータに連動させる。

## 8.1.2 Vocal Recording

以下の機能を実装する。

- ボーカル専用録音トラック
- 伴奏を再生しながら録音
- エフェクト適用状態でのモニタリング
- Dry / Wet切り替え
- カウントイン
- パンチイン・パンチアウト
- 複数テイク録音
- Take Comping（複数テイクから良い部分を選択）
- 自動レイテンシ補正
- 入力ゲイン調整
- 録音前のマイクチェック
- クリッピング警告
- ヘッドフォン利用推奨表示

録音時は常に加工前のDry音声を保存する。

エフェクトは非破壊的に適用し、録音後も自由に変更できるようにする。

モニタリングは初期状態でOFFとする。


# 10.5 Vocal Pitch Analysis / Pitch Editor

第10章の音程解析機能を拡張し、ボーカル専用の解析・編集機能を実装する。

## 10.5.1 Vocal Pitch Detection

- Fundamental Frequency（F0）検出
- YIN / pYINなどによる単声音程解析
- Voiced / Unvoiced判定
- Pitch Confidence
- Vibrato検出
- 音程の揺らぎ検出
- 音符単位への自動分割
- 子音・無声音・ブレス区間の識別
- 推定Key / Scale
- 音域の表示

無声音や信頼度の低い区間に対して、無理に音程補正を適用しない。

## 10.5.2 Vocal Pitch Editor

録音した歌声をピアノロール形式で表示し、音程を視覚的に編集できるようにする。

- 横軸：時間・小節・拍
- 縦軸：音程
- 背景：ピアノ鍵盤・スケール
- 補正前のPitch Curve
- 補正後のPitch Curve
- 音符単位の編集ブロック
- 再生位置の表示

以下の編集操作に対応する。

- ドラッグによる音程変更
- 半音単位の移動
- Cent単位の微調整
- 音符の分割・結合
- 音符の長さ変更
- 発音タイミング変更
- Vibratoの増減
- Pitch Drift補正
- Pitch Curveの手描き編集
- 選択範囲のみ自動補正
- スケールへのスナップ
- 補正前後のA/B比較
- Undo / Redo
- 選択範囲のループ再生

編集内容は元音声と分離して保存する。


# 15.1 Vocal Effects【最重要】

第15章のエフェクター機能に、ボーカル専用のエフェクターを追加する。

すべてのエフェクターは実際に音声信号を処理するものとし、UIだけの実装や疑似的な動作で完了扱いにしない。

## 15.1.1 Auto Pitch Correction

Auto-Tune系のリアルタイム音程補正を実装する。

自然な音程補正と、Hyperpopで使用されるような極端に機械的な音程補正の両方に対応する。

| Parameter | 設定範囲 | 説明 |
|---|---|---|
| Key | C〜B | 基準となるキー |
| Scale | Major / Minor / Chromatic / Custom | 補正対象の音階 |
| Retune Speed | 0〜400 ms | 目標音程への追従時間 |
| Correction Amount | 0〜100% | 補正の強さ |
| Humanize | 0〜100% | ロングトーンの自然さ |
| Vibrato | 0〜200% | ビブラートの強さ |
| Pitch Offset | -100〜+100 Cent | 音程の微調整 |
| Formant Preserve | ON / OFF | 声質の維持 |
| Wet / Dry | 0〜100% | 原音との混合比率 |

以下の補正モードを用意する。

- Natural
- Smooth
- Hard Tune
- Robot
- MIDI Controlled
- Custom Scale

Retune Speedを0msに設定した場合は、意図的に音程の遷移を急激にし、階段状の機械的な歌声を作れるようにする。

プロジェクトのKey / Scaleと連動させる。

MIDI Controlledでは、ピアノロールやMIDI入力で指定した音程に歌声を追従させる。

## 15.1.2 Pitch Shift / Formant Shift

音程と声質を独立して変更できるようにする。

- Pitch Shift：-24〜+24 semitones
- Fine Tune：-100〜+100 Cent
- Formant Shift：-12〜+12 semitones
- Formant Preserve
- Wet / Dry

以下のような声質を作れるようにする。

- 高くかわいらしい声
- 低く太い声
- Chipmunk Voice
- Deep Voice
- Artificial Voice
- Monster Voice

再生速度を維持したまま音程を変更できるようにする。

## 15.1.3 Vocal Distortion

Hyperpopなどで使用される意図的な音割れや、荒々しいデジタルサウンドを生成する。

以下の処理を実装する。

- Soft Clipping
- Hard Clipping
- Overdrive
- Tube Saturation
- Wave Folding
- Bit Crusher
- Sample Rate Reduction
- Digital Distortion

以下のパラメータを用意する。

- Drive
- Input Gain
- Output Gain
- Threshold
- Bit Depth（1〜24 bit）
- Downsample Rate
- Tone
- Wet / Dry
- Oversampling
- Auto Gain Compensation

意図的な音割れはエフェクター内部で生成する。

録音入力やマスター出力での予期しないクリッピングは防止する。

過激な歪みを加えた場合でも、出力音量を独立して調整できるようにする。

## 15.1.4 Vocal Cleanup

- De-Esser
- Noise Gate
- Breath Reduction
- Plosive Reduction
- High Pass Filter
- Parametric EQ
- Vocal Compressor
- Volume Leveling
- Limiter

各処理を個別に有効・無効にできるようにする。

## 15.1.5 Vocal Doubler / Harmony

1つのボーカル録音から複数の声を生成する。

- Double Tracking
- Stereo Doubler
- Unison
- Octave Up
- Octave Down
- 3度上・3度下
- 5度上・5度下
- Custom Harmony
- MIDI Controlled Harmony

各Voiceに対して以下を個別に設定できるようにする。

- Pitch
- Formant
- Volume
- Pan
- Delay
- Detune
- Humanize

ハモリはプロジェクトのKey / Scaleを考慮し、ダイアトニックな音程生成に対応する。

生成したHarmonyを独立したAudio Trackとして展開できるようにする。

## 15.1.6 Creative Vocal Effects

以下の特殊効果を実装する。

- Vocoder
- Talkbox風エフェクト
- Robot Voice
- Telephone Voice
- Megaphone
- Radio Voice
- Reverse Vocal
- Stutter
- Glitch
- Tape Stop
- Pitch Drop
- Pitch Rise
- Granular Vocal
- Rhythm Gate

Vocoderでは内蔵シンセサイザーをCarrierとして利用できるようにする。

テンポ同期が必要なエフェクトはプロジェクトのBPMと連動させる。

## 15.1.7 Vocal Effect Chain

初期状態では以下の順番でエフェクトを適用する。

1. Noise Gate
2. High Pass Filter
3. Auto Pitch Correction
4. Pitch Shift / Formant Shift
5. De-Esser
6. Compressor
7. EQ
8. Distortion / Saturation
9. Doubler / Harmony
10. Chorus
11. Delay
12. Reverb
13. Limiter

エフェクトの並び替え、追加、削除、Bypassを可能にする。

エフェクトチェーン全体をプリセットとして保存・呼び出しできるようにする。


# 15.2 Vocal Presets【重要】

初心者でもプリセットを選択するだけで特徴的な歌声を作れるようにする。

以下のプリセットを初期状態から利用可能にする。

| Preset | 特徴 |
|---|---|
| Clean Vocal | 自然な歌声と基本的な音量補正 |
| Natural Pop | 自然な音程補正と透明感のある歌声 |
| Studio Vocal | EQ・Compressor・De-Esserによる整音 |
| Kawaii Vocal | 高めのFormantと明るい声質 |
| Kawaii Future Bass | かわいらしい声質と広がりのある空間処理 |
| Anime Voice | 高めの音程と特徴的な声質 |
| Hyperpop | 強い音程補正と明るい歪み |
| Hyperpop Extreme | 極端な音程補正と激しい音割れ |
| Hard Tune | 音程の変化が明確な機械的な歌声 |
| Robot Voice | ロボットのような歌声 |
| Chipmunk | 極端に高い声 |
| Deep Voice | 低く太い声 |
| Glitch Vocal | 音の断片化とデジタル加工 |
| Lo-Fi Vocal | 低解像度で古い録音のような声 |
| Broken Speaker | 壊れたスピーカーのような音割れ |
| Dreamy Vocal | 深いReverbと浮遊感 |
| Wide Chorus | 複数の声が重なった広がりのある歌声 |
| Vocal Chop | サンプリングに適した加工済みボーカル |

以下を主要プリセットの初期パラメータとする。

| Parameter | Natural Pop | Kawaii Future Bass | Hyperpop | Hyperpop Extreme |
|---|---:|---:|---:|---:|
| Retune Speed | 80 ms | 20 ms | 5 ms | 0 ms |
| Correction Amount | 60% | 90% | 100% | 100% |
| Humanize | 80% | 30% | 10% | 0% |
| Formant Shift | 0 | +3 | +2 | +4 |
| Distortion Drive | 0 dB | 3 dB | 12 dB | 24 dB |
| Distortion Mix | 0% | 10% | 35% | 70% |
| Bit Depth | 24 bit | 24 bit | 16 bit | 8 bit |
| Reverb Mix | 12% | 25% | 15% | 10% |
| Delay Mix | 5% | 15% | 10% | 15% |

上記は音作りの開始値とし、実際の聴感を確認して調整する。

プリセット選択時には出力音量を補正し、急激な音量上昇を防止する。

ユーザー独自のプリセットの保存、複製、編集、JSON形式でのImport / Exportに対応する。

# 16. AI操作用API【最重要】

GUIから実行できる主要な操作は、
外部AIエージェントからも実行できるようにする。

AIエージェントはブラウザ操作を必要とせず、
API経由でプロジェクトを読み書きできること。

Claude Code、Codex、Pythonスクリプトなどから
操作することを想定する。

FastAPIによるREST APIを実装する。

API仕様はOpenAPIで公開する。

# 16.1 Vocal Mode API

既存のREST APIに以下を追加する。

    GET    /api/v1/tracks/{id}/vocal
    PATCH  /api/v1/tracks/{id}/vocal
    POST   /api/v1/clips/{id}/vocal/analyze
    GET    /api/v1/clips/{id}/vocal/pitch
    PATCH  /api/v1/clips/{id}/vocal/pitch
    POST   /api/v1/clips/{id}/vocal/auto-tune
    POST   /api/v1/clips/{id}/vocal/harmony
    POST   /api/v1/clips/{id}/vocal/double
    POST   /api/v1/clips/{id}/vocal/render
    GET    /api/v1/vocal/presets
    POST   /api/v1/vocal/presets
    POST   /api/v1/tracks/{id}/vocal/apply-preset

設定例：

    {
      "enabled": true,
      "preset": "hyperpop_extreme",
      "pitch_correction": {
        "enabled": true,
        "key": "C",
        "scale": "major",
        "retune_speed_ms": 0,
        "correction_amount": 1.0,
        "humanize": 0.0
      },
      "formant_shift": 4,
      "distortion": {
        "enabled": true,
        "type": "hard_clip",
        "drive_db": 24,
        "mix": 0.7
      },
      "bitcrusher": {
        "enabled": true,
        "bit_depth": 8
      },
      "output_limiter": true
    }

すべての操作を既存のCommand Architectureに統合し、Undo / Redo、Snapshot、Batch Command、WebSocket同期に対応する。

## 16.1 Project API

```text
GET    /api/v1/projects
POST   /api/v1/projects
GET    /api/v1/projects/{id}
PATCH  /api/v1/projects/{id}
GET    /api/v1/projects/{id}/summary
POST   /api/v1/projects/{id}/save
POST   /api/v1/projects/{id}/undo
POST   /api/v1/projects/{id}/redo
POST   /api/v1/projects/{id}/snapshots
POST   /api/v1/projects/{id}/commands
```

## 16.2 Transport API

```text
GET    /api/v1/projects/{id}/transport
POST   /api/v1/projects/{id}/transport/play
POST   /api/v1/projects/{id}/transport/stop
POST   /api/v1/projects/{id}/transport/seek
POST   /api/v1/projects/{id}/transport/loop
PATCH  /api/v1/projects/{id}/tempo
```

再生操作は接続中のブラウザにWebSocketで通知する。

ブラウザの自動再生制限を考慮し、
オーディオが有効化されていない場合は
適切なステータスを返す。

## 16.3 Track API

```text
GET    /api/v1/projects/{id}/tracks
POST   /api/v1/projects/{id}/tracks
GET    /api/v1/tracks/{id}
PATCH  /api/v1/tracks/{id}
DELETE /api/v1/tracks/{id}
POST   /api/v1/tracks/{id}/duplicate
```

## 16.4 Clip API

```text
POST   /api/v1/tracks/{id}/clips
GET    /api/v1/clips/{id}
PATCH  /api/v1/clips/{id}
DELETE /api/v1/clips/{id}
POST   /api/v1/clips/{id}/split
POST   /api/v1/clips/{id}/duplicate
POST   /api/v1/clips/{id}/trim
POST   /api/v1/clips/{id}/normalize
POST   /api/v1/clips/{id}/pitch-shift
POST   /api/v1/clips/{id}/time-stretch
```

## 16.5 Media API

```text
GET    /api/v1/media
POST   /api/v1/media/import
GET    /api/v1/media/{id}
POST   /api/v1/media/{id}/extract-audio
POST   /api/v1/media/{id}/slice
GET    /api/v1/media/{id}/waveform
```

## 16.6 Analysis API

```text
POST   /api/v1/analysis/pitch
POST   /api/v1/analysis/spectrum
POST   /api/v1/analysis/spectrogram
POST   /api/v1/analysis/loudness
POST   /api/v1/analysis/peaks
POST   /api/v1/analysis/silence
POST   /api/v1/analysis/onsets
POST   /api/v1/analysis/bpm
```

音程解析リクエストの例：

```json
{
  "media_id": "media_001",
  "start_sec": 3.2,
  "end_sec": 3.8,
  "reference_frequency": 440,
  "algorithm": "pyin"
}
```

## 16.7 Sampler API

```text
POST   /api/v1/samplers
GET    /api/v1/samplers/{id}
PATCH  /api/v1/samplers/{id}
POST   /api/v1/samplers/{id}/zones
POST   /api/v1/samplers/{id}/preview
POST   /api/v1/samplers/{id}/auto-tune
```

## 16.8 MIDI API

```text
GET    /api/v1/clips/{id}/notes
POST   /api/v1/clips/{id}/notes
POST   /api/v1/clips/{id}/notes/batch
PATCH  /api/v1/notes/{id}
DELETE /api/v1/notes/{id}
POST   /api/v1/clips/{id}/quantize
POST   /api/v1/clips/{id}/transpose
POST   /api/v1/clips/{id}/humanize
```

AIから複数のMIDIノートを一括登録できるようにする。

リクエスト形式の例：

```json
{
  "time_unit": "ticks",
  "ppq": 960,
  "notes": [
    {
      "pitch": 60,
      "start": 0,
      "duration": 960,
      "velocity": 100
    }
  ]
}
```

## 16.9 Mixer API

```text
GET    /api/v1/projects/{id}/mixer
PATCH  /api/v1/tracks/{id}/volume
PATCH  /api/v1/tracks/{id}/pan
POST   /api/v1/tracks/{id}/effects
PATCH  /api/v1/effects/{id}
DELETE /api/v1/effects/{id}
POST   /api/v1/tracks/{id}/automation
```

## 16.10 Render API

```text
POST   /api/v1/projects/{id}/render
POST   /api/v1/projects/{id}/render-preview
POST   /api/v1/projects/{id}/export-stems
GET    /api/v1/jobs/{id}
GET    /api/v1/exports/{id}
```

ブラウザが閉じている状態でも、
バックエンドからレンダリングできるようにする。

リアルタイム再生とオフラインレンダリングで
同一のDSPパラメータと時間管理を使用する。

共通DSPの利用、または同一のWeb Audioエンジンを
ヘッドレス環境で動作させる方式を検討する。

# 17. MCP Server【最重要】

Claude Codeなどから自然言語でDAWを操作できるように、
MCP Serverを実装する。

MCP ServerはREST APIのクライアントとして動作する。

MCPツールの例：

## Project

- list_projects
- create_project
- get_project_summary
- get_project_state
- set_tempo
- set_time_signature
- save_project
- create_snapshot
- restore_snapshot
- undo
- redo

## Tracks

- list_tracks
- create_track
- update_track
- duplicate_track
- delete_track
- mute_track
- solo_track

## Audio

- list_media
- import_media
- extract_audio
- slice_audio
- analyze_pitch
- analyze_spectrum
- analyze_loudness
- detect_onsets
- normalize_audio
- pitch_shift_audio

## Sampler

- create_sampler
- create_sampler_from_selection
- set_root_note
- set_sampler_parameters
- add_sampler_zone
- preview_sampler

## Composition

- create_midi_clip
- get_midi_notes
- add_midi_notes
- update_midi_notes
- delete_midi_notes
- transpose_notes
- quantize_notes
- humanize_notes
- duplicate_region

## Mixing

- get_mixer_state
- set_track_volume
- set_track_pan
- add_effect
- update_effect
- remove_effect
- set_automation
- analyze_track
- analyze_master

## Rendering

- render_preview
- render_project
- export_stems
- export_midi
- get_job_status

## Batch Operations

- validate_commands
- execute_commands
- get_operation_history

各ツールには適切な説明、引数、JSON Schema、
エラー形式を定義する。

AIエージェントが効率よく操作できるよう、
大量の波形データや全MIDIノートを毎回返さないこと。

必要に応じて概要、指定範囲、詳細を取得できる構造にする。

Claude CodeからMCP Serverに接続するための
設定例とセットアップ手順をREADME.mdに記載する。

# 17.1 Vocal Mode MCP Tools

以下のMCP Toolを追加する。

- enable_vocal_mode
- get_vocal_settings
- analyze_vocal
- detect_vocal_key
- get_vocal_pitch_curve
- edit_vocal_pitch
- apply_auto_tune
- set_vocal_formant
- set_vocal_distortion
- generate_vocal_harmony
- generate_vocal_double
- apply_vocal_preset
- list_vocal_presets
- save_vocal_preset
- render_vocal
- create_vocal_chops

AI Agentから以下のような自然言語による操作を可能にする。

- 「このボーカルの音程を自然に補正して」
- 「もっとオートチューンを強くして」
- 「Hyperpopっぽくバキバキに加工して」
- 「意図的に音割れさせて」
- 「音程は変えずに声をかわいくして」
- 「サビだけロボットっぽい声にして」
- 「3度上のハモリを追加して」
- 「左右にダブリングした声を配置して」
- 「最後の1拍だけ声を細切れにして」
- 「この歌声をサンプラーで弾けるようにして」
- 「3種類の加工パターンを作って比較させて」

AIによる変更は非破壊的に適用し、変更前後を試聴できるようにする。

# 18. AIによる作曲・編集の仕組み

AIに以下の一連の操作が可能な環境を提供する。

1. 現在のプロジェクト状態を取得
2. トラックと素材の一覧を取得
3. BPM、拍子、曲の長さを確認
4. 必要な音声を解析
5. 編集内容を計画
6. 変更前のSnapshotを作成
7. MIDIノートやクリップを追加・変更
8. ミキサーやエフェクトを調整
9. プレビュー音声をレンダリング
10. レンダリング結果の音響特性を解析
11. 必要に応じて微調整
12. プロジェクトを保存

AIが操作を行った際は、
WebSocket経由でブラウザの表示を更新する。

ブラウザをリロードする必要がないようにする。

## AIへのフィードバック

AIが編集結果を評価できるように、
以下の音響情報をAPI経由で取得可能にする。

- Peak dBFS
- RMS
- LUFS Integrated
- LUFS Short Term
- True Peak
- Clipping Count
- Dynamic Range
- Frequency Band Energy
- Stereo Correlation
- Silence Duration
- Estimated Pitch
- Estimated BPM

評価値の算出方法と単位を明確にする。

測定できない値はnullとし、架空の測定値を返さないこと。

利用中のAIモデルが音声入力に対応している場合は、
レンダリングしたプレビュー音声を渡せる構造にする。

数値解析だけで音楽的な良し悪しを完全に判断できるとは
仮定しないこと。

# 19. AI Chat Panel

DAWの右側にAI Chat Panelを実装する。

- チャット履歴
- 現在のプロジェクト情報
- 選択中トラックのコンテキスト
- 選択中クリップのコンテキスト
- 選択時間範囲
- AIによる操作履歴
- 実行予定操作のプレビュー
- 実行結果
- 変更の取り消し
- 再実行

外部LLM APIとの接続はオプションとする。

Provider Adapterを用意し、以下のような接続先を
設定できる構造にする。

- Anthropic API
- OpenAI API
- OpenAI互換API
- ローカルLLM

APIキーはバックエンドで管理する。

Claude CodeからMCP経由で操作する場合は、
DAW側のLLM APIキー設定を不要とする。

# 20. Command Architecture

すべての編集操作はCommandとして管理する。

GUI、REST API、MCPの操作は共通のCommand Handlerを経由する。

各Commandは以下を持つ。

- command_id
- project_id
- command_type
- parameters
- actor
- timestamp
- base_revision
- transaction_id

actorは以下を区別する。

- human
- ai
- api

複数の操作を1つのトランザクションとして実行できるようにする。

例：

```json
{
  "base_revision": 42,
  "dry_run": false,
  "commands": [
    {
      "type": "set_track_volume",
      "parameters": {
        "track_id": "track_01",
        "volume_db": -6
      }
    },
    {
      "type": "set_track_pan",
      "parameters": {
        "track_id": "track_02",
        "pan": -0.25
      }
    }
  ]
}
```

以下に対応する。

- Dry Run
- Undo
- Redo
- Snapshot
- Atomic Transaction
- Revision管理
- Idempotency Key
- 競合検出
- 変更差分表示

AIが100個のMIDIノートを追加した場合でも、
1回のUndoで元に戻せるようにする。

ユーザーとAIが同時に編集した場合は、
古いRevisionに基づく変更を検出する。

# 21. プロジェクト保存

プロジェクトには以下を保存する。

- Project Name
- Sample Rate
- BPM
- Tempo Map
- Time Signature
- PPQ
- Tracks
- Audio Clips
- MIDI Clips
- MIDI Notes
- Media References
- Samplers
- Effects
- Mixer Settings
- Automation
- Markers
- Snapshots
- Edit History

自動保存に対応する。

音声ファイルとプロジェクト情報をまとめて
ZIP形式でエクスポート・インポートできるようにする。

Dockerコンテナを再起動してもデータが失われないこと。

# 22. 音声書き出し

以下の形式に対応する。

- WAV 16bit PCM
- WAV 24bit PCM
- WAV 32bit Float
- MP3
- FLAC
- MIDI

以下のSample Rateを選択可能にする。

- 44100Hz
- 48000Hz
- 96000Hz

書き出し範囲：

- プロジェクト全体
- 選択範囲
- ループ範囲
- 指定トラック
- Stem Export

リバーブやディレイの余韻を含める設定を用意する。

# 23. オーディオエンジン設計

再生タイミングの管理にはAudioContext.currentTimeを使用する。

JavaScriptのsetIntervalやsetTimeoutのみで
音声の発音タイミングを決定しないこと。

- Look-ahead Scheduling
- AudioWorklet
- Sample Accurate Scheduling
- Audio Buffer Cache
- Workerによる事前処理

Reactの再レンダリングと音声処理を分離する。

再生中のUI描画が音切れを引き起こさない設計にする。

オーディオ時間、サンプル位置、MIDI Tick、
小節・拍の変換ロジックを一元管理する。

音声クリップの元ファイル上の位置は
整数サンプルフレームで管理する。

プロジェクトの音楽的な位置はTickで管理する。

テンポ変更時のオーディオクリップの挙動について、
時間固定と拍固定を選択可能にする。

# 23.1 Vocal DSP Engine

Vocal Mode専用の音声処理エンジンを実装する。

## リアルタイム処理

- Web Audio API
- AudioWorklet
- WebAssembly（必要に応じてRust / C++）
- リアルタイムPitch Detection
- Pitch Correction
- Formant Shift
- Distortion
- Dynamics Processing
- Effect Chain

録音モニタリング時のDSP追加レイテンシは20ms以下を目標とする。

実際の入出力レイテンシを計測し、デバイスやブラウザの制約を含めて表示する。

## オフライン処理

録音後の編集・書き出しでは、リアルタイム処理よりも音質を優先できるようにする。

以下のアルゴリズムを比較・評価し、用途に応じて採用する。

- YIN / pYIN
- PSOLA / TD-PSOLA
- Phase Vocoder
- WORLD Vocoder
- LPCによるFormant解析

処理品質を以下から選択できるようにする。

- Low Latency
- Balanced
- High Quality
- Offline Render

リアルタイム処理とオフライン処理で同一のパラメータ定義を使用する。

品質モードによる音質やレイテンシの違いを明示する。

外部の有料API、商用VST、特定のOSへの依存を必須としない。

利用するライブラリのライセンスを確認し、Docker環境で再現可能にする。

# 24. キーボードショートカット

- Space: 再生・停止
- Enter: 先頭へ移動
- R: 録音
- M: Mute
- S: Solo
- Delete: 削除
- Ctrl + Z: Undo
- Ctrl + Shift + Z: Redo
- Ctrl + C: Copy
- Ctrl + V: Paste
- Ctrl + X: Cut
- Ctrl + D: Duplicate
- Ctrl + A: Select All
- Ctrl + S: Save
- Ctrl + Mouse Wheel: Horizontal Zoom
- Shift + Mouse Wheel: Horizontal Scroll

テキスト入力中や仮想鍵盤の演奏中は、
ショートカットの競合を回避する。

# 25. セキュリティ

- 初期状態ではlocalhostのみに公開
- 外部操作APIには認証トークンを設定
- MCP Serverにも同じ認可ルールを適用
- CORSとWebSocket Originを制限
- 任意のOSコマンド実行APIは禁止
- ファイルアクセスは許可されたディレクトリに限定
- FFmpegはシェル文字列を組み立てず引数配列で実行
- アップロードファイルの実体を検証
- Path Traversal対策
- ZIP展開時のパス検証
- メディア処理にタイムアウトとリソース制限を設定
- コンテナは可能な限り非rootで実行
- LLM APIキーをフロントエンドに露出しない
- 音声素材を明示的な設定なしに外部送信しない
- メディアのファイル名やメタデータをAIへの命令として扱わない

# 26. テスト

以下を実装する。

## Backend

- pytest
- API Integration Test
- DSP Unit Test

## Frontend

- Vitest
- Playwright

## Audio Test

テスト用の正弦波やノイズをプログラムで生成し、
以下を検証する。

- 440HzがA4と判定される
- 220HzがA3と判定される
- 261.63HzがC4と判定される
- 880HzがA5と判定される
- 442HzがA4より高いと判定される
- 無音が音程として認識されない
- ノイズに対して誤った確定判定をしない
- サンプラーで1オクターブ上げると周波数が2倍になる
- サンプラーで1オクターブ下げると周波数が半分になる
- 音量を約6.02dB下げると振幅が約半分になる
- WAV書き出し後の長さとサンプル数が正しい
- 保存・再読み込み後にプロジェクトが復元される
- Undo / Redoが正常に動作する

## AI Integration Test

MCPまたはREST APIのみを使用して以下を実行する。

1. プロジェクト作成
2. BPM設定
3. テスト音声インポート
4. 音程解析
5. サンプラー作成
6. MIDIトラック作成
7. 検証用MIDIノート登録
8. 音量調整
9. エフェクト追加
10. WAV書き出し
11. 出力音声の解析
12. Snapshot復元

実際にオーディオデータが生成されることを検証する。

# 26.1 Vocal Mode Tests

以下のテストを追加する。

- 既知の周波数を持つテスト信号による音程検出精度
- 半音・Cent単位の音程補正精度
- Key / Scaleに応じた補正
- Pitch Shift時の再生時間維持
- Formant Shift時の基本周波数維持
- 無声音・ブレス区間の誤補正防止
- リアルタイム処理のレイテンシ計測
- エフェクト適用時の音切れ検証
- 過大入力時の出力制御
- Dry音声の完全な保持
- プリセット保存・復元
- Undo / Redo
- プロジェクト再読み込み後の再現性
- API / MCP経由での操作
- Automationの反映
- WAV / MP3 / FLAC / Stemへの書き出し
- 加工前後のA/B試聴

実際に録音したテスト用ボーカルでも聴感評価を行う。

テスト結果には測定値、実行環境、未達成項目を記録する。

# 27. 開発フェーズ

以下の順番で実装する。

## Phase 1: 基盤とDAW基本機能

- Docker Compose
- Frontend / Backend
- プロジェクト管理
- DAWレイアウト
- タイムライン
- 音声インポート
- 波形表示
- マルチトラック再生
- 基本的な録音
- Volume / Pan / Mute / Solo
- 保存・読み込み
- Command Architecture
- 基本REST API

## Phase 2: サンプリング・音声解析

- 動画インポート
- 音声抽出
- 波形範囲選択
- FFT
- YIN / pYIN
- 音名表示
- Pitch Curve
- Spectrogram
- サンプラー
- 仮想鍵盤

## Phase 3: MIDI・作曲

- ピアノロール
- MIDI編集
- サンプラーとの連携
- 内蔵シンセサイザー
- MIDI Import / Export
- Quantize
- Humanize

## Phase 4: AI Agent Integration

- REST API拡充
- MCP Server
- WebSocket同期
- Batch Command
- Snapshot
- AI Operation History
- AI操作による作曲と編集
- AI Chat Panel

## Phase 5: ミキシング

- Mix Console
- EQ
- Compressor
- Reverb
- Delay
- その他エフェクト
- Automation
- Group / Send / Return
- 音響解析

## Phase 6: レンダリング・最適化

- Offline Rendering
- WAV / MP3 / FLAC Export
- Stem Export
- レイテンシ改善
- メモリ使用量改善
- 大規模プロジェクト対応
- E2Eテスト
- ドキュメント整備

# 27.1 Vocal Modeの開発フェーズへの組み込み

既存の開発フェーズに以下を追加する。

## Phase 1: 基盤とDAW基本機能

- Vocal Mode切り替え
- Vocal Editorの基本UI
- Dry録音
- マイクチェック
- 入出力レベル表示
- 複数テイク録音

## Phase 2: サンプリング・音声解析

- Vocal Pitch Detection
- Pitch Curve表示
- Voiced / Unvoiced判定
- Vocal Pitch Editor
- Pitch Correction
- Pitch Shift / Formant Shift
- Vocal Chop連携

## Phase 3: MIDI・作曲

- MIDI Controlled Pitch Correction
- Key / Scale連動
- Harmony生成
- Vocoderと内蔵シンセサイザーの連携

## Phase 4: AI Agent Integration

- Vocal Mode REST API
- Vocal Mode MCP Tools
- 自然言語によるボーカル加工
- AIによる加工パターンの比較

## Phase 5: ミキシング

- Vocal Cleanup
- Vocal Distortion
- Doubler
- Creative Vocal Effects
- Vocal Effect Chain
- Vocal Presets
- Automation

## Phase 6: レンダリング・最適化

- 高品質オフライン音程補正
- DSP処理の高速化
- レイテンシ最適化
- Vocal Stem Export
- 音質評価
- E2Eテスト


# 28. 開発方針

最初に以下のドキュメントを作成する。

- docs/ARCHITECTURE.md
- docs/REQUIREMENTS.md
- docs/AUDIO_ENGINE.md
- docs/API.md
- docs/MCP.md
- docs/DATA_MODEL.md
- docs/ROADMAP.md
- docs/TEST_PLAN.md
- CLAUDE.md

その後、Phase 1から実装を開始する。

以下を必ず守ること。

- 計画の提示だけで作業を終了しない
- 画面モックだけで完了としない
- 実際に音が再生されることを確認する
- ダミーの波形や架空の音声解析結果を使用しない
- 未実装機能を動作するように見せかけない
- 未実装ボタンは無効化し、その旨を表示する
- 各Phaseでビルドおよびテストを実行する
- 不具合を発見した場合は修正する
- 各Phaseの進捗をROADMAP.mdに記録する
- 次のセッションでも開発を継続できる状態にする
- 判断可能な技術的事項は自律的に決定する
- 重要な設計変更はドキュメントに記録する

まずは、録音した音または動画から切り出した音を解析し、
サンプラーに登録して鍵盤で演奏できるところまでを
最初の主要なマイルストーンとする。

その後、外部AIエージェントからAPI経由で
そのサンプラーを使って作曲・編集・書き出しができる
状態を目指す。

# 29. Auto Slicing / 自動サンプリング機能【最重要】

音声ファイルまたは動画ファイルをインポートした際に、
音量や音の立ち上がりを解析し、複数の独立したサンプルに
自動分割できる機能を実装する。

この機能は本アプリケーションの主要機能とし、
Phase 2で優先的に実装すること。

## 29.1 インポートダイアログ

ファイルをインポートした際に以下を選択できるようにする。

- Import as Audio Track
- Import as Single Sample
- Import and Auto Slice
- Import to Media Library

Import and Auto Sliceを選択した場合は、
専用のSample Slicer画面を開く。

動画ファイルの場合も音声ストリームを抽出して
同様の処理を行う。

# 29.1 Vocal ModeとAuto Slicingの統合

Vocal Modeで録音・加工した音声を、第29章のAuto Slicing機能に直接送れるようにする。

以下の操作をワンクリックで実行できるようにする。

- Send to Auto Slicer
- Send to Sampler
- Create Vocal Chops
- Create Vocal Instrument

スライス対象を選択できるようにする。

- Dry Vocal
- Pitch Corrected Vocal
- Processed Vocal
- Selected Range

以下のスライス方法を追加する。

- 発声単位
- 音節単位
- 音程変化単位
- 無音区間
- Transient
- BPM同期

切り出したボーカルを自動的に鍵盤やドラムパッドへ配置する。

各スライスに対してPitch、Formant、Reverse、Envelope、Distortionを個別に設定できるようにする。

## 29.2 Sample Slicer画面

専用の大型エディタを実装する。

上部：

- ファイル名
- 再生時間
- Sample Rate
- Channels
- 検出サンプル数
- 再生 / 停止
- Split Mode
- Auto Detect
- Reset
- Apply

中央：

- 音声波形
- 音量エンベロープ
- Threshold Line
- Release Threshold Line
- 分割マーカー
- 検出されたサンプル領域
- 無音区間
- 再生位置
- 時間軸
- 選択サンプルのハイライト

右側：

- 分割パラメータ
- スライダー
- 数値入力
- プリセット
- 選択サンプル詳細

下部：

- 検出サンプル一覧
- サンプルごとの試聴
- 仮想ピアノ鍵盤
- ドラムパッド
- Mapping設定

波形上でThreshold Lineを直接上下にドラッグできるようにする。

Thresholdを変更すると分割結果が即座に更新されること。

サンプル領域を交互に異なる色で表示し、
除外される無音部分は暗く表示する。

各領域に番号と推定音名を表示する。

## 29.3 分割アルゴリズム

以下の分割モードを実装する。

### Silence Detection

音量を基準にサンプルを分割する。

短時間RMSを計算して音量エンベロープを生成する。

初期設定：

- RMS Window: 20 ms
- Hop Length: 5 ms
- Threshold: -40 dBFS
- Release Threshold: -46 dBFS
- Min Silence: 100 ms
- Min Duration: 50 ms
- Max Duration: 10000 ms
- Pre-roll: 10 ms
- Post-roll: 50 ms

RMSの計算：

RMS = sqrt(mean(x^2))

dBFS = 20 * log10(max(RMS, epsilon))

入力PCMはフルスケールを1.0とする。

ステレオの場合は左右チャンネルのRMSを個別に計算し、
大きい方を検出に使用する。

逆相成分による打ち消しを避ける。

開始判定と終了判定に異なるThresholdを使用し、
閾値付近での不要な分割を防ぐ。

処理手順：

1. 音量エンベロープを算出
2. Thresholdを上回った位置を開始候補とする
3. Release Thresholdを下回った位置を終了候補とする
4. Min Silence以上継続した場合に終了を確定する
5. Min Duration未満の領域を除外または結合する
6. Pre-rollとPost-rollを追加する
7. 境界の重複を調整する
8. Zero Crossing位置を探索する
9. 必要に応じて短いFadeを設定する
10. サンプル候補として登録する

ファイルの先頭と末尾も正しく処理すること。

### Transient Detection

librosa.onset.onset_strengthなどを使用して、
Spectral Fluxに基づく音の立ち上がりを検出する。

無音区間がない場合も分割できるようにする。

- Sensitivity
- Minimum Onset Interval
- Peak Picking
- Onset Backtracking

発音のアタック部分が欠落しないようにする。

### Peak Detection

音量エンベロープの局所的なピークを検出する。

隣接ピーク間の音量が小さい位置を
分割境界の候補とする。

### Pitch Change Detection

YINまたはpYINで音程を解析する。

一定以上の音程変化が一定時間継続した場合に分割する。

ビブラートや短時間の音程揺れで
過剰に分割されないようにする。

### Beat Grid

BPMと拍子に基づいて等間隔に分割する。

- 1 Bar
- 1/2
- 1/4
- 1/8
- 1/16
- 1/32

### Hybrid

Silence DetectionとTransient Detectionを組み合わせる。

必要に応じてPitch Change Detectionも利用する。

### Manual

ユーザーが任意の位置に分割マーカーを追加する。

## 29.4 分割パラメータ

以下をGUIおよびAPIから変更可能にする。

- threshold_db
- release_threshold_db
- min_silence_ms
- min_duration_ms
- max_duration_ms
- pre_roll_ms
- post_roll_ms
- rms_window_ms
- hop_length_ms
- sensitivity
- min_onset_interval_ms
- fade_in_ms
- fade_out_ms
- zero_crossing
- normalize
- normalize_target_db
- remove_silence
- pitch_detection
- auto_mapping

パラメータを変更した際は、
可能な限りキャッシュ済み解析データを再利用する。

スライダー操作のたびに音声ファイル全体を
再デコードしないこと。

## 29.5 Auto Threshold

音声ファイルのノイズフロアを推定し、
適切なThresholdを自動設定する。

録音環境によって音量が異なるため、
固定のThresholdだけに依存しないようにする。

- RMS分布の解析
- Noise Floor推定
- SNR推定
- Threshold推奨値
- Manual Override

ノイズフロアを信頼できる形で推定できない場合は、
その旨を表示する。

## 29.6 手動微調整

自動分割後に以下の操作ができるようにする。

- 分割マーカーをドラッグして移動
- ダブルクリックでマーカー追加
- Deleteキーでマーカー削除
- 右クリックでサンプル分割
- 隣接サンプルとの結合
- 不要サンプルの除外
- サンプル開始位置変更
- サンプル終了位置変更
- サンプル単体試聴
- ループ試聴
- 選択サンプルの一括試聴
- 前後のサンプルへの移動
- Undo / Redo

手動で調整した境界をロックできるようにする。

再解析時にロックした境界が失われないようにする。

## 29.7 サンプルごとの解析

検出されたサンプルごとに以下を解析する。

- Duration
- Peak dBFS
- RMS dBFS
- Fundamental Frequency
- Note Name
- MIDI Note Number
- Cents Deviation
- Pitch Confidence
- Spectral Centroid
- Zero Crossing Rate
- Attack Time

短すぎるサンプルや音程のないサンプルは、
Pitchをnullとして扱う。

音程が検出できないサンプルも削除せず、
打楽器や効果音として使用できるようにする。

## 29.8 サンプル一括処理

選択した複数のサンプルに対して、
以下の処理を一括実行できるようにする。

- Normalize
- Trim Silence
- Fade In
- Fade Out
- Reverse
- Pitch Correction
- Root Note Detection
- Auto Rename
- Auto Mapping
- Export WAV

Normalizeの初期ターゲットは有効化した場合に
-1 dBFS Peakとする。

元音声のダイナミクスを保持するため、
NormalizeはデフォルトでOFFとする。

すべての処理は非破壊編集とする。

## 29.9 Auto Mapping

以下のMapping方式を提供する。

### Chromatic Mapping

選択した開始鍵盤から、
サンプルを順番に半音ずつ割り当てる。

各鍵盤では元の音程で再生する。

### Pitch Mapping

検出した音程に対応する鍵盤に割り当てる。

同じ音程のサンプルが複数存在する場合は、
以下から選択できるようにする。

- Round Robin
- Velocity Layer
- Random
- Manual Selection

### Instrument Mapping

1つのサンプルをRoot Noteとして設定し、
鍵盤全体にピッチ変換して割り当てる。

### Drum Pad Mapping

16個のドラムパッドに順番に割り当てる。

16個を超える場合はBankを追加する。

## 29.10 非破壊サンプル管理

サンプル候補の生成時点では、
個別のWAVファイルを大量に作成しない。

元音声ファイルへの参照と、
開始・終了サンプルフレームを保持する。

データ構造例：

{
  "id": "slice_001",
  "source_media_id": "media_001",
  "name": "Sample_001",
  "start_frame": 48000,
  "end_frame": 72000,
  "sample_rate": 48000,
  "duration_ms": 500,
  "pitch_hz": 440,
  "root_note": 69,
  "cents": 0,
  "peak_dbfs": -3.2,
  "gain_db": 0,
  "fade_in_ms": 2,
  "fade_out_ms": 5,
  "enabled": true,
  "locked": false
}

開始位置はinclusive、終了位置はexclusiveとする。

ユーザーがExportした際に、
個別のWAVファイルとして書き出せるようにする。

複数サンプルのZIP一括ダウンロードにも対応する。

## 29.11 REST API

以下のAPIを追加する。

POST /api/v1/media/{id}/auto-slice
POST /api/v1/media/{id}/detect-silence
POST /api/v1/media/{id}/detect-transients
POST /api/v1/media/{id}/detect-threshold

GET  /api/v1/slice-sessions/{id}
PATCH /api/v1/slice-sessions/{id}
POST /api/v1/slice-sessions/{id}/reanalyze
POST /api/v1/slice-sessions/{id}/apply
POST /api/v1/slice-sessions/{id}/auto-map
POST /api/v1/slice-sessions/{id}/export

GET    /api/v1/slices/{id}
PATCH  /api/v1/slices/{id}
DELETE /api/v1/slices/{id}
POST   /api/v1/slices/{id}/split
POST   /api/v1/slices/{id}/merge
POST   /api/v1/slices/{id}/analyze
POST   /api/v1/slices/{id}/preview

リクエスト例：

{
  "mode": "silence",
  "threshold_db": -40,
  "release_threshold_db": -46,
  "min_silence_ms": 100,
  "min_duration_ms": 50,
  "pre_roll_ms": 10,
  "post_roll_ms": 50,
  "zero_crossing": true,
  "detect_pitch": true,
  "normalize": false,
  "mapping": {
    "mode": "chromatic",
    "start_note": 36
  }
}

## 29.12 MCP Tools

Claude Codeから以下の操作を可能にする。

- auto_slice_media
- detect_silence
- detect_transients
- estimate_threshold
- list_slices
- get_slice_analysis
- update_slice
- split_slice
- merge_slices
- remove_slice
- normalize_slices
- analyze_slice_pitches
- auto_map_slices
- create_sampler_from_slices
- export_slices

## 29.13 プリセット

以下の分割設定プリセットを用意する。

- Human Voice
- Animal Voice
- Sound Effects
- Drum Loop
- Percussion
- Piano
- Guitar
- Vocal Chop
- Field Recording
- Custom

## 29.14 テスト

プログラムで生成したテスト音声を使用して、
以下を検証する。

- 無音で区切られた5つの音が5個に分割される
- Threshold以下のノイズが除外される
- Min Silence未満の無音では分割されない
- 短いアタック部分が欠落しない
- ファイル先頭の音を検出できる
- ファイル末尾の音を検出できる
- 完全な無音ではサンプルが0個になる
- ステレオの片側だけの音も検出できる
- 逆相ステレオの音が消失しない
- 音程解析結果が正しく鍵盤に反映される
- 分割位置の手動変更が保存される
- 分割後のUndo / Redoが動作する
- 元の音声ファイルが変更されない
- MCP経由でも同じ分割結果が得られる

# 30. 高音質な内蔵音源と Kawaii Future Bass・Hyperpop 用プリセット

この章を既存のWeb DAWの第30章として実装する。第11章のサンプラー、第13章の内蔵音源、第16〜18章のAPI・MCP、第29章の自動スライスと統合する。既存のコードと規約を確認し、空のリポジトリなら本章を単独で試せる音源ブラウザ、鍵盤、パッド、APIから着手する。計画に続いて実装、Dockerでの起動、テストまで行う。

## 30.1 音源の方針

- ピアノと生ドラムは実演を録音したステレオのマルチサンプルを使う。電子音はWeb Audio APIとAudioWorkletで独自に合成する。初回起動時からピコピコ音を鍵盤で弾けるようにする。
- MIDIファイル、OS標準音源、外部DAW、VST、外部AIサービスへの依存を避ける。演奏情報は音名、強さ、開始位置、長さを持つJSONで保存する。既存のピアノロールと任意の外部MIDI鍵盤も同じ発音エンジンにつなぐ。
- 音源を選ぶだけで弾けるようにする。ユーザーに録音、周波数指定、鍵盤ごとの手動設定を要求しない。

## 30.2 実録音源の導入

以下のFreePats公式配布ページから、指定された楽器のフルサイズ版 SFZ + FLAC または SFZ + WAV を選ぶ。SFZは鍵盤、強さ、ループ等と録音ファイルの対応表として読む。

| ID | 楽器と配布元 | 選択条件 |
|---|---|---|
| piano.upright_kw | [Upright Piano KW](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) | CC0 1.0、ステレオ、強弱2層、FLAC版32 MiB。Small size版を避ける |
| drums.muldjord | [MuldjordKit](https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html) | CC BY 4.0、Lars Muldjord録音、FreePats版、強弱と打音のバリエーションを含むFLAC版157 MiB |

1. 公式配布物を確認してバージョン、配布URL、実測SHA-256、作者、ライセンス、変更点をマニフェストに記録する。未確認の値を埋めない。MuldjordKitの作者、配布元、[ライセンス](https://creativecommons.org/licenses/by/4.0/)、加工内容を音源詳細と同梱のCREDITSに掲載する。
2. Docker Composeで音源取得用の初期化処理を用意する。取得済みファイルは検証して再利用し、永続ボリュームに保持する。取得失敗時もシンセは利用可能にし、再試行とローカルの配布アーカイブからの導入を用意する。展開先外への書き込みを禁止する。
3. 実際のSFZを調査し、使用されている命令を解釈して内部ゾーン定義に変換する。未対応命令と欠損ファイルを報告し、音質に影響する欠落があれば導入完了扱いにしない。
4. ピアノは強弱で録音を切り替え、基準音に近いサンプルを割り当てる。低音ループ、ペダル、離鍵時の減衰、同音連打を実装する。個別正規化で弱音と強音の差を消さない。
5. ドラムはキック、スネア、タム、ハイハット、シンバルをパッドに割り当てる。同じ強さでも複数の録音があれば順番やシード付き乱数で切り替える。クローズハットでオープンハットを短く減衰させる。パーツ別にミキサーへ送れるようにする。

## 30.3 オリジナル電子音源パック

次の全プリセットを実際に鳴らせるようにする。曲やフレーズのループは含めず、全音色を単音から自由に演奏できるようにする。以下の数値は調整開始値。A/D/S/Rはアタックms、ディケイms、サステイン比、リリースmsの順。

| ID | 表示名 | 合成方法と演奏感 |
|---|---|---|
| chip.pico | Piko Piko | デューティ比25%のパルス波。A/D/S/R = 2/85/0.15/35。短く弾くと粒立ち、長押しで細く残る |
| chip.square | Candy Square | 矩形波と1オクターブ下の小さな三角波。120ms後から浅いビブラート。単音リード用 |
| chip.bubble | Bubble Pop | 正弦波と三角波。発音直後に+12半音から55msで基準音へ下降。短い丸い音 |
| chip.sparkle | Pixel Sparkle | 正弦波に2倍音と4倍音を薄く重ね、高い倍音ほど速く減衰。ステレオディレイは控えめにする |
| kawaii.bell | Sugar Bell | FM合成。キャリアと変調器の周波数比1対3。変調指数を180msで2.2から0.15へ下げる |
| kawaii.pluck | Jelly Pluck | 三角波とパルス波を混ぜ、ローパスを140msで8kHzから1.2kHzへ閉じる。強く弾くほど明るくする |
| kawaii.keys | Toy Keys | 正弦波を主体に短い木質の打音を合成。離鍵で自然に減衰する和音向け鍵盤 |
| future.saw | Cloud Supersaw | ノコギリ波7声を±18セント以内に広げる。声数でゲイン補正し、中央に芯を残す。和音用 |
| future.pad | Cotton Pad | 緩いピッチ揺れ、遅めのアタック、コーラス。テンポ同期の音量ダッキングを任意で追加 |
| future.sub | Soft Sub | 正弦波中心のモノベース。位相とクリックを管理し、グライド時間を調整可能にする |
| hyper.lead | Glass Lead | FMとパルス波を重ね、波形整形とポルタメントを追加。高域の刺さりを調整可能にする |
| hyper.bass | Crunch Bass | 低域は中央のクリーンな正弦波。中高域だけ歪ませ、音程の芯を残す |
| hyper.glitch | Glitch Blip | パルス波に短いピッチ変化、ビット深度削減、ゲートを適用。乱数シードを保存する |
| drums.pop | Candy Kit | ピッチ下降するキック、胴鳴りとノイズのスネア、複数の短いノイズによるクラップ、開閉ハット、リム、ピコ音、逆再生風FXの8パッド |

- 音色ごとに初期値、範囲、単位を持つプリセットJSONを作る。各音色に効果の分かる4つのマクロを用意する。Piko Pikoではパルス幅、音の長さ、明るさ、ビブラートを割り当てる。
- ピコピコ音には12.5%、25%、50%のパルス幅切り替えと連続調整を用意する。ビットクラッシャーは初期状態でオフ。高音域では帯域制限した波形を使い、意図しない折り返しノイズを抑える。
- Supersawはデチューン、広がり、フィルター、ダッキング量を公開する。実際のキックを入力にするサイドチェインとテンポ同期の音量変化を区別する。モノ合成時の音量低下も確認する。
- 空間系はドライ音を残してセンド量を調整できるようにする。歪み処理では必要に応じてオーバーサンプリングする。プリセット切り替え時の急な音量差やクリックを抑える。

## 30.4 音源ブラウザと自作素材

- 右側にInstrumentsを追加する。Acoustic、Drums、Chiptune、Kawaii Future Bass、Hyperpop、My Samplesで絞り込めるようにする。日本語の「ピコピコ」「キラキラ」「ふわふわ」でも検索できるようにする。
- 選択すると鍵盤またはパッドを表示する。弱・中・強の試聴、ドライと加工後の比較、お気に入り、トラックへのドラッグ、ユーザープリセット保存に対応する。
- 第29章のスライスをパッドへドロップして音を差し替えられるようにする。音程の安定した素材はルート音を推定し、鍵盤でも演奏できるようにする。元音源に戻す操作を用意する。
- 全録音を一括デコードせず、使用中のゾーンを先読みする。発音に必要なデータが揃うまで準備状態を表示する。プロジェクトには音源ID、版、パラメータ、乱数シードを保存する。

## 30.5 Claude Codeからの操作

RESTとMCPで共通の機能を公開する。list_instruments、get_instrument、load_instrument、preview_instrument、set_instrument_params、list_drum_pads、replace_pad_sample、add_performance_events、render_previewを実装する。既存の同等機能は再利用する。

演奏イベントの例。四分音符を960 ticksとし、C4を中央ド、強さを0〜1とする。

```json
{
  "track_id": "track_01",
  "instrument_id": "chip.pico",
  "params": {"pulse_width": 0.25, "decay_ms": 85},
  "events": [
    {"note": "C5", "start_tick": 0, "duration_ticks": 240, "strength": 0.72}
  ]
}
```

打楽器はnoteの代わりにpad_idを受け付ける。AIが編集前に利用可能な音色、パッドID、パラメータ範囲、導入状態を取得できること。編集は一括Undoに対応し、WebSocketでGUIへ反映する。外部モデルへの音声送信は初期状態で無効にする。

## 30.6 完了条件

1. Docker Composeで起動し、外部音源未導入でも電子音源14プリセットを試聴できる。プリセットごとに実際の出力を検査し、無音、非有限値、意図しないクリップを検出する。
2. ピアノの同じ鍵盤を弱く弾いた時と強く弾いた時に異なる録音が選ばれること、ドラムの連打とハットの開閉が機能することを確認する。
3. Piko Pikoのパルス幅をGUIとMCPで変更し、双方の状態と出力波形が変化することを確認する。APIのみで音源選択からWAV出力まで完結させる。
4. ブラウザ再生とオフライン書き出しで同じ音源定義、DSP、シードを使用する。48kHz・24bit PCM WAVを標準書き出しとし、作業用32bit float WAVも選択可能にする。
5. 保存、再起動、再読込後も音色とパッド割り当てを復元できることを確認する。音源不足時は名称と復旧手順を表示する。
6. READMEに導入、試聴、音源追加、MCP操作、ライセンスを記載する。実際に検証した内容、未取得の音源、未試聴の項目を区別して報告する。


# 31. 操作しながら学べるDAWチュートリアル

既存のWeb DAWに、日本語の対話型チュートリアルを実装する。第29章の自動スライス、第30章の実録音源と電子音源、REST・MCPによるAI編集を実際の画面で体験できるようにする。既存の画面、コマンド、テストを調査し、実装、起動確認、テストまで行う。既存のPROMPT.mdは保持する。

## 31.1 最初の体験

初回に「まず音を鳴らす（約3分）」「録音した音で遊ぶ」「自由に始める」を表示する。以降は「ヘルプ → チュートリアル」と各パネルの「？」から開けるようにする。初回案内を閉じても再開できるようにする。

最初のゴールは、初心者が外部ファイル、マイク、MIDI機器、AI契約なしでピコピコ音を鳴らし、自分で入力した音をループ再生できること。音量は控えめにし、開始ボタンのクリックでAudioContextを有効化する。自動で音を鳴らさない。

## 31.2 ガイドの動作

- 実際のDAW上で対象を枠と矢印で示す。説明は対象を隠さない位置に置き、ドラッグ、右クリック、鍵盤操作を妨げない。画面が狭い場合は下部に折りたたむ。
- 1ステップにつき1操作。「何をするか」「どう変わるか」を短く表示し、「なぜ？」で用語や原理を展開する。英語のUI名には日本語を添える。
- 対象のトラック、クリップ、音源IDと操作後の状態を検証する。ショートカットや別メニューで同じ結果になっても成功とする。クリックだけで合格にしない。聴感は本人が「違いを確認した」で回答する。
- 「戻る」「ヒント」「お手本」「スキップ」「中断」「このレッスンをやり直す」を用意する。お手本は練習用の複製で実演し、終了時に元の状態へ戻す。見学・スキップ・自力で完了を区別する。
- パネルが閉じていれば開き方から案内する。対象が消えたら直前のチェックポイントを復元できるようにする。タイマーで勝手に進めない。
- 練習専用のプロジェクトを作成し、作業中の曲を上書きしない。途中経過はレッスンID、版、ステップ、練習プロジェクトIDとともに保存する。再開時に達成条件を再評価する。完成後は「自分の曲として複製」を選べるようにする。

## 31.3 レッスン一覧

各レッスンは単独でも開始可能にする。必要な練習状態を用意し、完了時に「できるようになったこと」と次のおすすめを表示する。時間は目安とする。

| 番号 | テーマ | 実際に行うこと | 完了条件 |
|---|---|---|---|
| 01 | はじめてのピコピコ音・3分 | Piko Pikoを選び、鍵盤で試聴。ピアノロールに好きな音を置き、1小節をループ | 自分で置いたイベントが再生され、ループ境界を越えた |
| 02 | 録音と波形編集・5分 | マイクを選び、録音待機、録音、停止。前後を切り、短いフェードを付ける | 元素材を保持し、編集後のクリップを再生できた |
| 03 | 動画から音を切り出す・5分 | 練習動画を読み込み、音声ストリームを選び、波形の一部を試聴して保存 | 選択範囲と同じ開始・終了フレームのサンプルが登録された |
| 04 | 音量で自動分割・6分 | ThresholdとMin Silenceを調整し、境界を手で動かし、5音をパッドに割り当てる | 5つの有効なスライスが別々のパッドに割り当てられ、2つ以上を試聴した |
| 05 | 音程を調べて楽器にする・5分 | 安定した単音を選び、Hz・音名・セント差を確認。Root Noteを設定して別の鍵盤で弾く | 基準音と1オクターブ上の両方を発音した |
| 06 | ピアノとドラム・5分 | ピアノを弱く、強く弾く。ドラムで開いたハットを閉じる。自分の素材でパッドを差し替える | 強弱の録音切替、ハットの消音、素材の差し替えを確認した |
| 07 | Kawaii Future Bassの音作り・6分 | Piko Pikoのパルス幅を変更し、Sugar Bellを追加。Cloud Supersawの広がりとダッキングを調整 | 変更前後を聴き比べ、自作プリセットを保存した |
| 08 | Hyperpopの音作り・5分 | Glass Leadの歪みとGlitch Blipのビット深度を調整。出力音量を揃えて比較 | 2音色を編集し、バイパスとの違いを確認した |
| 09 | 録音と伴奏をミックスする・6分 | Solo/Muteでトラックを聴き分け、音量・パン・リバーブを調整 | Soloを解除し、全体を再生してマスターのクリップの有無を確認した |
| 10 | Claude Codeと共同編集・5分 | MCP接続を確認し、自然言語で微調整。差分を確認してUndoする | AI操作のトランザクションを特定し、1回のUndoで変更前に戻せた |
| 11 | WAVで書き出す・3分 | 範囲を選び、48 kHz・24 bit PCM WAVを書き出し、再読込して試聴 | 出力の形式、長さ、非無音を検証し、試聴できた |

## 31.4 ガイド本文の実装例

以下の粒度で全レッスンの日本語本文を作成する。表示名と場所は実装済みのUIに合わせる。

### レッスン01

1. 「音量を小さめにして『練習を始める』を押しましょう。」音声エンジンが利用可能になったら次へ。
2. 「右の音源一覧で『ピコピコ』を検索し、Piko Pikoを選びましょう。」対象トラックの音源IDが chip.pico になったことを確認。
3. 「下の鍵盤を一つ押してみましょう。短く押すと、粒のような音が鳴ります。」発音イベントとメーターの反応を確認。「音が出ない」への導線を常に表示。
4. 「下の『ピアノロール』を開きましょう。」練習用クリップを選択済みにしておく。
5. 「最初の小節の好きな高さに音を一つ置きましょう。上の段ほど高い音になります。」追加したノートのIDを記録。
6. 「ループをオンにしましょう。色の付いた1小節が繰り返されます。」範囲はあらかじめ1小節に設定。
7. 「再生を押して、入れた音がもう一度鳴るのを聴いてみましょう。」同じイベントの2周目の発音を確認。停止操作を案内して完了。

### レッスン04

- 「横線より大きな音が、切り出す候補になります。線を下げて、小さな音も拾ってみましょう。」候補数の変化を表示する。
- 「小さな雑音まで拾ったら、線を少し上げましょう。目標は5つです。」ヒントには練習音声の実測値から算出した推奨範囲を表示する。
- 「一つの音が途中で分かれたら、Min Silenceを長くしましょう。短い休みを同じ音の一部として扱えます。」波形に対象の休みを示す。
- 「頭が欠けて聞こえる音を選び、左端を少し前へ動かして試聴しましょう。」境界変更と試聴を確認する。
- 「5つの音をドラムパッドに割り当てて、好きな順番で押してみましょう。」割り当て結果を照合する。

### レッスン10

接続設定は実際のMCPサーバー構成に合わせて表示する。接続テストと練習プロジェクトIDのコピーを用意する。以下の指示文に実際の練習IDを埋め込み、Claude Codeへコピーできるようにする。

> 練習プロジェクト「{project_id}」だけを対象にしてください。現在の状態を確認し、変更前のスナップショットを作ってください。Piko Pikoの音の長さを少し短くし、そのトラックの音量を今より2 dB下げてください。操作は一括で取り消せるようにまとめ、変更前後の値を教えてください。

AIが利用できない場合は同じコマンドをローカルで実行する「操作のデモ」を提供する。AI接続済みの実習とは進捗を区別する。音声や録音データを外部に送信しない。

## 31.5 練習素材とつまずき対策

- Docker内で再生成できる短い練習素材を同梱する。独自合成した単音、打音、ノイズを使い、FFmpegで波形と発音番号が見える練習動画も作る。第三者の楽曲や動画は不要。
- 自動分割用には音量の異なる5音を約350msずつ、250ms以上の無音を挟んで配置する。1音の途中に60msの休みを入れ、別の間隔に小さな雑音を入れる。初期設定で5分割、短いMin Silenceで過分割、低すぎるThresholdで雑音を拾うことを実際の解析処理でテストする。
- 音程解析用に440Hzの単音と無音を用意し、A4と判定不能の違いを体験させる。打音の音程を無理に確定させない。
- マイクはユーザーが録音を選んだ時だけ許可を求める。モニターは初期OFF。拒否時は練習素材で編集を続けられるようにして、録音部分は未実施と記録する。
- 実録音源が未導入なら導入画面へ案内し、後で再開可能にする。電子音で代替した場合に実録の強弱切替を合格扱いにしない。
- 「音が出ない」では音声エンジンの状態、素材の読込、Mute/Solo、トラックとマスターのメーターを順に確認する。メーターが振れていればOSの出力先とブラウザのタブ消音を案内する。

## 31.6 実装とテスト

- レッスン定義をTypeScriptまたはJSONで管理し、ID、前提条件、初期状態、対象UI、本文、ヒント、達成判定、復元方法を分離する。判定は登録済み関数を参照する。画面座標や翻訳文に依存せず、安定した要素IDと既存の状態管理を使う。
- キーボードだけでも進められるようにし、Escで中断できるようにする。色と文字を併用し、1366×768と1920×1080で対象と案内の重なりを確認する。
- Playwrightで初回起動、手順外操作、途中再読込、再開、やり直し、スキップ、終了後の元プロジェクト復帰を検証する。別トラックでの操作を誤判定しないこと、元プロジェクトの内容が変わらないことを確認する。
- 実装順は01 → 04 → 05 → 11を優先し、続いて残りを完成させる。READMEに起動方法、各レッスンへの入り方、進捗のリセット、練習素材生成方法を追記する。自動検証の結果、実機での試聴結果、未確認項目を分けて報告する。


# 31.1 Vocal Mode Tutorial

第31章のチュートリアルに以下の実践型レッスンを追加する。

## Lesson 1: 自分の声を録音してみよう

- マイクの選択
- 入力レベルの調整
- Vocal Modeの有効化
- 伴奏に合わせた録音
- 録音結果の確認

## Lesson 2: 音程を自動補正してみよう

- Pitch Curveの見方
- Key / Scaleの設定
- Retune Speedの調整
- NaturalとHard Tuneの比較

## Lesson 3: 声質を自由に変えてみよう

- PitchとFormantの違い
- かわいらしい声の作成
- 低く太い声の作成
- ロボットボイスの作成

## Lesson 4: Hyperpopボーカルを作ろう

- Hard Tuneの適用
- Formant Shift
- Distortionによる意図的な音割れ
- Bit Crusherによるデジタル加工
- CompressorとLimiterによる音量調整
- 加工前後の比較

## Lesson 5: ハモリとダブリングを作ろう

- 3度上のハモリ
- オクターブ下のボーカル
- 左右へのダブリング
- Stereo Widthの調整

## Lesson 6: 自分の声を楽器にしよう

- ボーカルの録音
- Auto Slicing
- Vocal Chopの作成
- サンプラーへの登録
- ピアノロールでの演奏
- Kawaii Future Bass風のフレーズ制作

各レッスンは既存のチュートリアルエンジンに統合し、実際のDAW操作、音声の試聴、操作結果の自動判定を行う。

マイクを利用できない環境でも学習できるように、利用許諾を確認した練習用Dry Vocal素材を同梱する。

# 32. 音楽制作講座「バッハにドラムとベースを入れてみよう」

既存のWeb DAWに「音楽制作講座」を実装してください。第31章の操作ガイドと並べて「学ぶ」メニューから開けるようにします。教材本文、試聴、編集可能な練習プロジェクト、理解度チェック、進捗保存、テストまで実装してください。既存のプロンプトやユーザーのプロジェクトは保持してください。

## 32.1 最初に完成形を聴かせる

最初の画面に「同じピアノが、どこからロックに聴こえる？」と表示する。再生を押すとバッハの前奏曲の冒頭8小節がループする。次のボタンで再生位置を保ったまま切り替える。初心者は楽譜を読めなくても始められること。

| ボタン | 聞こえるパート | 聴くポイント |
|---|---|---|
| ピアノだけ | 楽譜に基づくピアノ | 細かい音の下で、低い音はどのくらい動く？ |
| ＋ドラム | 同じピアノとドラム | スネアに合わせて手を叩くと何拍目になる？ |
| ＋ベース | 上記にベースを追加 | キックとベースが重なる瞬間はどこ？ |
| ロック版 | 上記に短いリフと後半の展開を追加 | 5小節目から何が変わった？ |
| 自分の演奏 | 学習者が編集した版 | お手本から残したいもの、変えたいものは？ |

各版は同じテンポ、同じピアノ演奏、同じ小節位置で比較する。音量差で判断が偏らないよう試聴用の音量補正を用意し、編集値には反映しない。各楽器のソロとミュートにも対応する。完成形は複製可能な見本として保護し、練習はピアノだけの状態から始める。

## 32.2 題材と出典

J.S.バッハ《平均律クラヴィーア曲集》第1巻 第1番 ハ長調 BWV 846 の前奏曲、第1〜8小節を使用する。フーガは含めない。

- 底本は Franz Kroll 校訂、Bach-Gesellschaft Ausgabe 第14巻、Leipzig, Breitkopf und Härtel, 1866年、Plate B.W. XIV、IMSLP #02206（Public Domain）。
- [IMSLP 楽譜一覧](https://imslp.org/wiki/Prelude_and_Fugue_in_C_major%2C_BWV_846_%28Bach%2C_Johann_Sebastian%29) の Scores → Complete から上記の版を特定する。教材に出典、版、対象小節と編曲箇所を表示する。
- この版の譜面を確認して、各声部の音高、発音位置、保持時間をローカルの編集可能なイベントに入力する。音を一律に短く切って低声の持続を消さない。各小節の低音と分散和音を照合する。市販録音、現代の編曲譜、ネット上の演奏MIDIは流用しない。
- 第30章のピアノまたは内蔵鍵盤で発音する。新たに作るドラム、ベース、リフは「講座用アレンジ」と明示する。テンポは練習用の設定。原曲の速度指定として教えない。
- 指定版を確認できない環境では、独自の分散和音練習曲で講座を動作させ、曲名を「オリジナル練習曲」と表示する。未照合データをバッハの原譜として扱わない。確認済み教材はローカルで再生可能にする。

## 32.3 講座の進め方

対象はピアノ未経験で「コードって何？」から始める人。各回5〜10分が目安。各回の冒頭に短い問いを出し、聴く → 予想する → 一つ変える → もう一度聴く → 自分の曲に残す、の順で進める。毎回、解説、実演、自由課題、ヒント、解答と理由を用意する。

楽譜の横にピアノロールと鍵盤を表示し、ドレミ・英語音名・オクターブの表示を切り替えられるようにする。演奏中の拍、コード構成音、実際の最低音を文字と図形で区別する。標準は4/4拍子、練習用テンポ96 BPM、四分音符960 ticks。遅くして練習できるようにする。

| 回 | 問いと学ぶこと | 自分で試す課題 |
|---|---|---|
| 01 | どこで「1」に戻る？ 拍、小節、BPM | 拍に合わせて4回タップし、テンポを落として同じ位置を追う |
| 02 | ドラムの3つの音は何をしている？ | キック、スネア、ハイハットを一つずつ重ね、抜いた場合も聴く |
| 03 | 同じ速さなのに、なぜノリが変わる？ | 8ビートとハーフタイムを同じBPMで比較し、好きな方を保存する |
| 04 | 3音でどう響きが変わる？ 三和音 | ド・ミ・ソのミを半音下げ、CとCmを弾き比べる |
| 05 | 次にどのコードへ進みたい？ | C、F、G、Amで4小節を作り、最後の1コードを交換する |
| 06 | 同じコードを滑らかにつなげるには？ | 共通音を残し、近くの鍵盤へ移す。基本形と転回形を比較する |
| 07 | ベースは何の音を弾く？ | コードの根音から作り、最後に5度かオクターブを加える |
| 08 | キックとベースを重ねるとどうなる？ | 同時に鳴らす版と裏拍で応答する版を作り、休符を一つ入れる |
| 09 | バッハの細かい音にコードが隠れている？ | 冒頭4小節を分散和音と同時に鳴らす和音に切り替え、最低音を追う |
| 10 | クラシックをロックにするには？ | 8小節のピアノに自分でドラムとベースを追加する |
| 11 | 後半を盛り上げるには？ | 4小節目にフィル、5小節目にアクセント。短いリフの有無を比較する |
| 12 | 自分のアレンジはどこが違う？ | 8小節を仕上げ、変更点を一言で説明し、プロジェクトとWAVを保存する |

## 32.4 そのまま教材に使える実習

### A. ドラムを組み立てる（第2〜3回）

「キックは足で踏む低い音。スネアは手拍子を入れたくなる音。ハイハットはその間を刻む音です。まずは3つを別々に聴きましょう。」

1小節を8マスに分け、1、1裏、2、2裏、3、3裏、4、4裏と表示する。下表の丸は発音、点は休み。画面上では各マスを押して切り替えられるようにする。

| 音 | 1 | 1裏 | 2 | 2裏 | 3 | 3裏 | 4 | 4裏 |
|---|---|---|---|---|---|---|---|---|
| キック | ● | ・ | ・ | ・ | ● | ・ | ・ | ・ |
| スネア | ・ | ・ | ● | ・ | ・ | ・ | ● | ・ |
| 閉じたハット | ● | ● | ● | ● | ● | ● | ● | ● |

- 初めは空のグリッドにする。キックとスネアを入れたら「裏にもハットを置くと、テンポは変わる？」と尋ねる。BPMは同じでも細かい動きが増えることを再生カーソルで示す。
- ハットの裏を弱めた版を聴く。次にスネアを3拍目だけに変える。他は同じまま比較し、ゆったり感じることがあると説明する。
- お手本を再現した後で、キックを一つ自由に増減する。自分の選んだリズムを後の課題に持ち越す。

### B. コード進行を耳で選ぶ（第4〜6回）

「コードは複数の音が作る響きです。コード進行は、その響きがどんな順番で変わっていくかを表します。」

| コード | 構成音 | ハ長調で試す役割 |
|---|---|---|
| C | ド・ミ・ソ | 出発点、戻ってくる場所 |
| F | ファ・ラ・ド | 出発点から離れる |
| G | ソ・シ・レ | Cに戻りたくなる響きを試す |
| Am | ラ・ド・ミ | Cと2音を共有しながら色合いを変える |

- 1小節に一つずつ C → F → G → C を置く。最後をAmに差し替え、ループを切って余韻まで聴く。「どちらが終わった感じがした？」には好みで答えてもらう。
- 「Gのシを半音上げると、Cの何の音になる？」の答えはド。鍵盤で2音を点灯してから、進行全体でも聴く。
- Cのド・ミ・ソからFのド・ファ・ラへ移ると、ドを残せる。ファ・ラ・高いドへ全体を動かす場合と比較する。転回してもFの根音はファのまま。実際の最低音とは別々に表示する。
- 4小節目を空欄にした自由課題を出す。役割を固定的な規則として採点しない。この練習進行をバッハの和声として表示しない。

### C. ベースとキックでリズムを作る（第7〜8回）

「キックは短い衝撃、ベースは音程を持つ低音です。二つを一緒に鳴らしたとき、キックの後にどの音が残るか聴いてみましょう。」

- 前の4小節にSoft Subを追加し、各小節の最初にコードの根音を低い音域で入れる。Cならド、Fならファ。低音の聞こえにくい端末向けに1オクターブ上の試聴を用意する。
- 1・3拍目のキックに合わせてベースを2回鳴らす。次に2回目だけを3拍目の裏へ移す。音程、音長、強さを揃えて音の位置だけを比較する。
- さらに音を短くして休符を作る。低音が途切れる場所をピアノロールに示す。自由課題では5度、オクターブ、休符から一つ選ぶ。
- 確認問題「Fのコードでいちばん低い音がドなら、根音もド？」答えはファ。鍵盤でFの構成音を再表示する。

### D. バッハをロックに編曲する（第9〜12回）

1. ピアノの第1小節を遅く再生する。音が出た順に鍵盤を点灯し、オクターブ違いをまとめる。ド・ミ・ソの響きを一度に弾き、分散和音と比較する。
2. 冒頭4小節の低い声部だけを聴く。教材用の和声分析は C → Dm7/C → G7/B → C を出発点に底本と照合する。スラッシュ右側はベース音。第2小節ではコードの根音レと低音ドの両方を試す。第3小節でも根音と最低音を区別する。
3. 8小節全体に先ほどのドラムを重ねる。打楽器を足しただけの変化を確認してから、ベースを追加する。最初は原譜の低声を参考にし、音域が重なる場合はオクターブや長さを調整する。
4. 第4小節の最後の1拍だけを短いタムのフィルに置き換え、第5小節頭にクラッシュを加える。フィルとは区切りを知らせる短い演奏だと説明する。第5小節からハットの開きや強さを変えてみる。
5. 任意の追加課題として、後半に根音と完全5度を中心とした短いリフを作る。内蔵シンセに軽く歪みを加え、ピアノの隙間を選ぶ。ピアノが埋もれたらリフを短くするか休符を増やす。
6. 「パートを増やす」「直前に一度音を減らす」の2版を保存し、どちらが盛り上がるか比べる。第8小節は抜粋の終端。原曲がここで終止するとは説明しない。ループまたは自作の終止部付きで書き出せるようにする。

## 32.5 自由制作とAI講師

修了後に「同じ8小節を別ジャンルへ」を開く。Kawaii Future Bassなら分散和音をSugar Bellに替えてCloud Supersawのダッキングを比較する。HyperpopならGlitch Blipを合いの手に使い、Crunch Bassの歪みを調整する。元のロック版は保持する。

AIは任意。標準の教材と判定はオフラインで動作させる。「ヒント」では現在の演奏を読み、一つの観察と次に試す一つの変更を提案する。例「ベースが8小節ずっと伸びています。まず2小節目だけ、次のキックの直前に休みを入れてみましょう」。音声を聴けない場合はイベント情報に基づくことを明示する。お手本の適用は本人が選んだ時だけ行い、1回でUndoできるようにする。

## 32.6 実装と完了確認

- 第31章の進捗、ヒント、再開、練習用複製を再利用する。第30章のCandy Kit、Toy Keys、Soft Subで追加ダウンロードなしでも基礎課題を実行可能にする。実録版は導入済みなら選択可能にする。
- 教材データは本文、試聴差分、学習者用初期状態、正誤判定、ヒント、解説、出典を分離する。各回から単独で開始でき、通し受講では前回の編集を引き継ぐ。
- 知識問題には理由を返す。再現課題は音名、拍位置、長さなど対象だけを判定する。自由課題は試した変更、比較再生、本人の選択を記録し、好みを点数化しない。
- 単体テストで拍変換、コードの根音と最低音、転回形、進捗復元を確認する。音声テストで各試聴版の非無音、意図したトラック差分、切替時の同期、書き出し範囲を検証する。
- Playwrightで初回試聴、ドラム入力、和音変更、ベース追加、途中再開、完成版の複製とWAV出力を確認する。元のユーザープロジェクトを変更しないことも検証する。
- READMEに講座の開き方、使用音源、出典、実行手順を記載する。動作確認した範囲、底本と照合済みの小節、未試聴の箇所を明記する。


# 33. ゼロから作曲する基礎講座「自分の8小節を作ろう」

Claude Codeへの実装指示。既存Web DAWの「学ぶ」に、第32章のクラシック編曲と独立して始められる作曲講座を追加する。以下の本文を受講者向け教材として組み込み、各実習を実際のエディタで再生・編集できるようにする。既存の章とプロジェクトは保持する。

## 33.1 何から作ればいい？

「まだ何も浮かばないときは、机を指で2回叩いてみてください。間を少し空けて、もう一度。今のリズムは、ドラムにもメロディーにも使えます。」

最初に「響きから」「鼻歌から」「ビートから」を選べるようにする。響きからなら第2回、鼻歌からなら第4回、ビートからなら第7回を先に体験し、未受講の回に戻れるようにする。鼻歌は自分で鍵盤に写すか、1音でリズムだけ入力する。マイクは不要。

練習はハ長調、4/4拍子、100 BPMから開始。コード、メロディー、ドラム、ベースの4トラックを空で用意する。Toy Keys、Piko Piko、Candy Kit、Soft Subを初期音色にする。各回で作ったものを次の回に持ち越し、最後に8小節の曲として保存する。

## 33.2 基礎教材と実習

### 第1回　音の高さと時間を分けて考える

ピアノロールの横は時間、縦は高さ、横棒の長さは音を伸ばす時間です。4/4拍子では四分音符4つで1小節。100 BPMなら1拍は0.6秒、1小節は2.4秒です。

- 実習：同じ高さで4拍を刻み、2拍目だけ消す。次は元に戻して2拍目だけ高くする。リズムの変化と音の高低を聴き分ける。
- 確認：BPMを上げると、1小節の拍数は変わる？　答えは「変わらない」。同じ4拍を短い時間で演奏する。

### 第2回　コードを自分で組み立てる

ハ長調の音階はド・レ・ミ・ファ・ソ・ラ・シ。白鍵を一つおきに3つ重ねると、その調で使いやすい三和音ができます。出発点にした音を根音と呼びます。

| 度数 | コード | 構成音 | 根音 |
|---|---|---|---|
| I | C | ド・ミ・ソ | ド |
| ii | Dm | レ・ファ・ラ | レ |
| iii | Em | ミ・ソ・シ | ミ |
| IV | F | ファ・ラ・ド | ファ |
| V | G | ソ・シ・レ | ソ |
| vi | Am | ラ・ド・ミ | ラ |
| vii° | Bdim | シ・レ・ファ | シ |

表を押すと鍵盤に構成音を点灯し、同時に鳴らす。音名の大文字Cはコード名にも単音名にも使われるので、画面では「コード C」「単音 C4」と区別する。

- 実習：Cのミだけを半音下げてCmにする。ドとソはそのまま。次にAmとCを比べ、共通するドとミを見つける。
- 発見：メジャーとマイナーの違いを聴くときは、同じ根音、同じ強さ、同じ音色で比べると違いを追いやすい。

### 第3回　コード進行に行き先を作る

コードをどんな順に鳴らすかがコード進行です。ハ長調で、Cを落ち着く場所、FやDmをそこから離れる響き、GをCへ向かう響きとして使ってみましょう。

| 試すこと | 進行例 | 耳を向ける場所 |
|---|---|---|
| 落ち着いて終わる | C → F → G → C | GのシがCのドへ動くところ |
| 先へ続ける | C → F → G → Am | 最後の1個を変えた効果 |
| 同じ場所に別の道で戻る | C → Dm → G → C | FとDmに共通するファとラ |

1小節に一つ置き、ループを切って最後まで聴く。好きな進行を保存する。次にCの「ド・ミ・ソ」からFの「ド・ファ・ラ」へ移ってみる。ドを押さえたまま、残り2音が近くへ動く。このように構成音の上下を入れ替える転回形を試す。Fの最低音がドでも根音はファ。

### 第4回　メロディーはリズムから作れる

メロディーの種になる短いまとまりをモチーフと呼びます。まず鍵盤一つで、声に出してまねできるリズムを作ります。

1. 2小節をループし、1小節目に同じ高さで好きな打点を3〜5個置く。
2. 一つ消して、口ずさむときに息を吸える隙間を作る。
3. 最後の音だけ伸ばした版と短くした版を比較する。
4. 2小節目へ複製し、最後の一つだけ高さを変える。繰り返しが聞こえるか確認する。

何も浮かばなければ自分の名前を自然に話し、その強弱と間を鍵盤一つで写してみる。音の数に正解はない。

### 第5回　コードに合う音を探す

その瞬間のコードに含まれる音がコードトーンです。長く伸ばす音や拍の頭に置く音の候補になります。ほかの音も、次の音へ進む途中に使えます。

- Cの上でミを伸ばした版とファを伸ばした版を比較する。ファからミへ動くと響きがどう変わるか聴く。
- Cの上でドとミの間をレでつなぐ。こうして隣の音へ順に進んで間を埋める音を経過音と呼ぶ。
- 自分の2小節に戻り、各小節の長い音を一つ選ぶ。今のコードに含まれる音に変えた版と元の版を比較する。
- ヒント：コードに含まれない音を自動修正しない。「この音を短くすると？」「次の音を隣にすると？」と提案する。

### 第6回　覚えやすい4小節にする

2小節を問いかけ、次の2小節を返事として考えます。最初から全部を変えると、何が繰り返されたか聞き取りにくくなります。

- 自分の2小節を複製する。後半は「最後の音」「リズム」「一番高い音」から一つだけ変える。
- 音を隣へ動かす順次進行と、大きく離す跳躍進行を試す。跳んだ直後に反対方向へ一つ戻る版も聴く。
- 伴奏を消して口ずさむ。覚えにくければ、一度に変えた要素を一つ減らす。伴奏を戻し、後半のコードとの相性を確かめる。

### 第7回　ドラムで曲の歩き方を決める

キックは低い打音、スネアは手拍子のようなアクセント、ハイハットは細かい時間の目印。まず1小節を8等分し「1、1裏、2、2裏、3、3裏、4、4裏」と数えます。

| 版 | キック | スネア | 閉じたハット |
|---|---|---|---|
| 基本の8ビート | 1・3拍目 | 2・4拍目 | 8マスすべて |
| 四つ打ち | 毎拍 | 2・4拍目 | 8マスすべて |
| ハーフタイムの練習 | 1・3拍目 | 3拍目 | 8マスすべて |

基本版から一つずつ切り替える。四つ打ちはキック、ハーフタイムはスネアだけが変わる。BPM表示と体感の違いを確かめる。

- 実習：裏のハットだけ弱くする。次に、4小節目の最後の1拍を短いタムの連打に変える。区切りを知らせる短い演奏がフィルイン。
- ヒント：メロディーの目立たせたいところにフィルが重なったら、フィルを半拍短くして比較する。

### 第8回　ベースでコードとドラムをつなぐ

ベースは低い音で和音を支えながら、音の出る位置と長さでリズムも作ります。最初は各コードの根音を低い位置に置くだけで始められます。

1. 各小節の頭に根音を一つ置く。Cならド、Fならファ、Gならソ、Amならラ。
2. キックと同時に弾き直す版を作る。次に2回目のベース音だけを裏へ移し、キックとの隙間を聴く。
3. 高さを動かしたければCの上で完全5度上のソか、1オクターブ上のドを試す。ほかのコードでも鍵盤に候補を表示する。
4. 次の小節の直前で音を短く切る。音程を変えずに、低音だけでリズムの変化を作れるか試す。

低音が聞こえにくい端末では試聴だけ1オクターブ上げられるようにし、保存データを変えない。

### 第9回　4小節を8小節に広げる

4トラックを一緒に複製し、後半だけに変化を付けます。前半との違いを感じやすくするため、最初は一つだけ試しましょう。

- 盛り上げたいときは、前半のハットを減らして5小節目で戻す。
- 返事を作りたいときは、7〜8小節目だけメロディーの終わりを変える。
- 終わりたいときは、最後のコードをCにして伸ばす。ループしたいときはGで止めて先頭のCへ戻る版と比較する。先頭がC以外なら自分の出発点とのつながりを聴く。

### 第10回　自分の曲を仕上げる

全体を再生し、1パートずつ消して「何がなくなったか」を言葉にする。戻したときにメロディーが埋もれるなら、伴奏を少し下げる、和音の高さを変える、音数を減らす、の順に一つずつ試す。

曲名を付け、編集可能なプロジェクトとWAVを保存する。最後に「一番気に入ったところ」「一つだけ変えたところ」「次に試すこと」を記録できるようにする。

## 33.3 制作中のヒント集

| 困ったこと | 最初に試す比較 |
|---|---|
| コードが変わるたびに音が大きく飛ぶ | 共通音を同じ高さに残し、ほかの音だけ近くへ動かす |
| メロディーが単調 | 高さを固定し、休符を一つだけ増やす |
| 音が外れたように感じる | その音を伸ばす版と隣のコードトーンへ進む版を比べる |
| ドラムが機械的 | ハットの裏だけ弱くする |
| 低音が濁る | キックの直前にベースの音が残っていないか確認する |
| サビに入った感じがしない | 直前の半拍だけ伴奏を休ませる |

## 33.4 実装・受け入れ条件

- 受講者が何度でも読める「基礎知識」と、DAWを使う「やってみる」を各回に用意する。各回から単独で開始できるようにする。未作成の伴奏は独自の練習用データを仮表示し、本人の入力と区別する。
- コードを押すと、鍵盤とピアノロールの該当小節だけに構成音を表示する。根音、最低音、コード外の音を色と文字で区別する。転回しても根音名を維持する。
- 「変更前」「変更後」を同じ再生位置で切り替える。「この版を残す」を押すまで元の演奏は維持する。自由課題では好みを採点せず、具体的な変更と比較試聴を確認する。
- AI講師は任意。助言は現在の入力に基づく一つの観察と一つの実験に絞る。本人が完成させる余地を残す。外部AI、MIDIファイル、録音機器なしで全回を完走可能にする。
- 4/4・100 BPMで8小節の本体が19.2秒になること、余韻が別扱いになること、スネア位置、転回形の根音、途中保存、複製後の独立編集、比較の取り消しをテストする。3つの開始経路から完成・保存まで確認し、READMEに起動方法と検証結果を残す。
