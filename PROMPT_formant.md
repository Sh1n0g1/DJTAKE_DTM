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