# ボーカルモードの契約

仕様は `PROMPT_formant.md`(編集しない)。ここには、実装する全員が守る取り決めだけを書く。

## 考え方
- **加工は普通のエフェクト**。ボーカル用の16種類は `shared/gen_spec.py` の `vocal_fx`。トラックにもクリップにも挿せ、オートメーション・並べ替え・バイパス・書き出しは既存の仕組みのまま動く。
- **録音は常に加工前(Dry)**。加工も音程の編集も、素材のファイルには触れない。
- **再生=書き出し**。音の計算は `engine/` だけ。同じ設定なら、ブラウザと書き出しで同じ音になる。だから「書き出しの時だけ高音質」にはしない。品質は、エフェクトの `quality` か、先に計算しておく音程エディタ(時間をかけた処理)で選ぶ。
- 編集は必ずCommand。無声音や、自信の無い区間は補正しない。分からない値は `null` と理由。

## 文書に足したもの(`engine/src/types.ts`)
- `track.vocal?: {enabled, preset}`: 画面の状態だけ。無ければNormal。音は `track.effects` が作る。
- `audioClip.vocal?: {bypass?, notes: {ID: VocalNote}}`: 音程エディタの編集。位置は**元の素材(stretch=1)のフレーム**。クリップの切り取りや移動では変わらない。`stretch` のかかったクリップでは、エンジンが位置に `stretch` を掛ける。
- サンプラーのゾーン: `formant`(半音)と `drive`(dB)。

## エンジン
| ファイル | 中身 |
|---|---|
| `src/fxbase.ts` | エフェクトの土台 `Fx`、`FxContext` |
| `src/vocal/pitchfx.ts` | `vocal_tune` `voice` `harmony` `vocoder` |
| `src/vocal/colorfx.ts` | 残り12種 |
| `src/vocal/analyze.ts` | 音程の解析と、音符への分割 |
| `src/vocal/render.ts` | 音程エディタの編集を音にする |

- `FxContext` に足す: `key` `scale`(曲の設定)、`notes?: number[]`(`midi` の引数で選んだトラックで、いま鳴っている音。低い順。曲のノートは再生位置から求め、鍵盤で弾いている音も含める。上流の遅延ぶん位置を合わせる)。
- `key: "project"` `scale: "project"` は曲の設定を使う。`scale: "custom"` は `note_0`〜`note_11`(C〜B)で、キーに関係ない音名そのもの。
- 遅延は `quality` で変わる。`low_latency` は960サンプル(20ms)以下。`FxUnit.latency` は設定で変わりうるので、エンジンは設定の変更後に揃え直す。
- 音程エディタの素材キー: `vocalKey(clip)` = `<assetKey>~<編集のハッシュ>`(編集が無いか `bypass` なら元のキー)。`requiredAssets` は**元のキー**を必ず含め、編集があれば編集後のキーも含める。編集後のキーは、ブラウザ(Worker)と書き出しCLIのどちらも、元の素材を読んでから `renderVocal(asset, clip.vocal, stretch)` で作る。サーバーに計算済みのファイルは置かない。編集していない所は、元のサンプルと完全に同じにする。
- ゾーンの `formant` も同じ仕組み: `<assetKey>~f<半音>`。`drive` は発音ごとの波形の丸め。
- 音は自前の実装だけ。外部のライブラリは足さない(足す時は、商用可の条件を `CREDITS.md` に書く)。

### 解析の形 `analyzeVoice(asset) → VoiceAnalysis`
```
{ version, sample_rate: 48000, hop: 480,
  f0: (number|null)[],          // Hz。無声・自信なしは null
  confidence: number[],         // 0〜1
  kind: string,                 // 1枠1文字: v=有声 u=無声子音 b=息 s=無音
  notes: [{start, end, source, confidence, vibrato: {rate_hz, depth_cents}|null, drift_cents}],
  range: {low, high}|null,      // MIDI
  key: {key, scale, confidence}|null, reason: string|null }
```
書き出しCLIのコマンド: `{cmd:"voice", path}` → 上のJSON1行。

## Command(`backend/app/services/vocal_mode.py`、`commands.REG` に登録)
| 名前 | 引数 | 内容 |
|---|---|---|
| `set_vocal_mode` | `track_id, enabled` | 切り替え。オーディオトラックだけ。オンにしてもエフェクトは足さない |
| `apply_vocal_preset` | `track_id か clip_id, preset(内蔵のIDか自作のID), chain?` | ボーカル系の並び(`spec.vocal.chain` にある種類)を置き換える。ほかのエフェクトは残す |
| `set_vocal_knob` | `track_id か clip_id, knob, value 0〜1` | かんたん画面のつまみ。無いエフェクトは `spec.vocal.chain` の順の場所に、`knob_base` の設定で足す。0なら、足さない |
| `edit_vocal_pitch` | `clip_id, notes?: {ID: VocalNoteの一部 か null(消す)}, replace?, bypass?` | 音程エディタの編集。`notes` は部分更新 |
| `split_vocal_note` `join_vocal_notes` | `clip_id, note_id, at` / `clip_id, note_ids` | 分割・結合 |
| `auto_tune_clip` | `clip_id, note_ids?, key?, scale?, amount, vibrato?, drift?, snap?` | 音符を音階に寄せた編集を作る。保存済みの解析を使う |
| `create_harmony` | `track_id, voices:[{interval,pitch?,formant?,level_db?,pan?,delay_ms?,detune?,humanize?}], clip_ids?, group?` | 声ごとに独立したオーディオトラックを作る。クリップを写し、`harmony`(元の声は無音、声1つ)を挿す |
| `create_double` | `track_id, spread?, detune?, delay_ms?` | 左右に1本ずつ |
| `comp_takes` | `track_id, start, end, clip_id` | 範囲で切り、重なっているテイクのうち1つだけを鳴らす(ほかはミュート) |

つまみの値の求め方: `spec.vocal.knobs[k]` の `param` を `from`〜`to` で割り戻し、0〜1に収める。エフェクトが無い・バイパス中は0。同じ計算を、画面(`frontend/src/vocal/knobs.ts`)とPythonに1つずつ置き、同じ例で確かめる。

自作のプリセットは既存の `PresetRow`、`kind="vocal"`、`data={"chain":[{type,mix,params}]}`。トラックを指す引数(`track` 型)は保存しない。

## REST(`backend/app/api/vocal_mode.py`)
PROMPTの16.1のとおり。`GET /tracks/{id}/vocal` は `{enabled, preset, knobs:{名前:値}, chain:[{effect_id,type,mix,bypass,params}], pitch_correction, formant_shift, distortion, bitcrusher, output_limiter, latency_ms}`。`PATCH` はPROMPTの設定例の形も `knobs` も受け取り、必要なCommandに直して1回で実行する。`analyze` は処理(job)として返し、結果は素材ごとに保存する(同じ素材は計算し直さない)。`GET /clips/{id}/vocal/pitch` は `{analysis|null, edit, reason}`。`render` は `{source: dry|tuned|processed, start_tick?, end_tick?, new_track?}` で新しい素材を作る。`tuned` は音程エディタの編集と `vocal_tune` だけ、`processed` はトラックの並び全部。
公開モードの約束(CLAUDE.md): `quota`、`HEAVY`、持ち主の確認。

## 画面
下のタブ「ボーカル」(`data-tour="lower:vocal"`、`LowerTab` は `'vocal'`)。`frontend/src/vocal/`:
`VocalEditor.tsx`(外枠、かんたん/くわしい)、`RecordPanel.tsx`、`CharacterPanel.tsx`、`HarmonyPanel.tsx`、`ChainPanel.tsx`、`PresetPanel.tsx`、`PitchEditor.tsx`、`knobs.ts`、`store.ts`、`en.ts`。
見た目は `DESIGN.md`。文字列は `t()` と英訳。

## 品質と遅延(実装者が測って書く)
### 音程系(`vocal_tune` `voice` `harmony` `vocoder`)
`vocal_tune` `voice` `harmony` は `quality` で遅延が決まる。`vocoder` は遅延0。遅延を増やすほど、音を鳴らす前に先の音まで見て周期を決められる。48kHzでの値。

| quality | 遅延 | 検出できる一番低い音 | 雑音の混じった合成の声での検出のずれ(中央値 / 95%) | 音質の違い |
|---|---|---|---|---|
| `low_latency` | 960サンプル / 20ms | 75Hz | 1.8 / 5.3 cent | 録音の返し用。低い声やかすれ声、声の出始めで、音程の取り違えが一番多い |
| `balanced` | 1920サンプル / 40ms | 60Hz | 1.6 / 4.4 cent | ふだん用 |
| `high` | 2880サンプル / 60ms | 60Hz | 1.7 / 4.3 cent | 前後5回の検出の多数決で、オクターブの取り違えを減らす |

きれいな声では品質の差はほとんど無い。合成音声(VOICEVOX 2人、計9秒)で音程が5半音以上跳んだ回数は、合わせて 40 / 29 / 12 回(同じ順)。この中には声の本当の跳びも含む。

処理時間(1つのCPUで、実時間に対する割合。i5-14400F、Node 22、Docker)。表の順は low_latency / balanced / high。

| 種類 | 割合 |
|---|---|
| `vocal_tune` | 1.2 / 1.6 / 1.6 % |
| `voice`(+4、フォルマント+3) | 1.2 / 1.5 / 1.7 % |
| `harmony` 1声 | 1.5 / 1.8 / 2.1 % |
| `harmony` 4声 | 3.1 / 3.4 / 3.9 % |
| `vocoder` saw・20帯域 | 3.4 % |
| `vocoder` supersaw・和音・32帯域 | 6.9 % |

- 無声音・息・無音は、遅らせるだけで元のサンプルのまま。例外は、声質(フォルマント)を動かした時で、言葉を残すため無声音の声質も半分だけ動かす。
- 数字は `engine/test/vocal-pitch.test.ts` が毎回測って出す(VOICEVOXの回数だけは手で測った)。本物の歌での測定は下の「本物の歌での測定」。聴感の確認はまだ。

### 音程エディタ(先に計算する処理)
測った環境は、開発機のDocker(Node 22)。声は合成したもの(`engine/test/vocal-edit.test.ts`)で、録音した声での聴感評価はまだ。
- 3分のモノラルの歌: 解析 約2秒、全音符の編集 約2秒、1音だけの直し 0.1秒以下。
- F0の誤差は中央0.1 cent・95%で5 cent(ビブラートとしゃくりを含む)。shift後の誤差は0.1 cent未満、手描きの曲線との差は2 cent。
- くっついた音符の片側だけを動かすと、境目が一緒に動き、隣の音符も伸び縮みする。両方を離すと、間は無音になる。
- 文書に無い隣の音符は、エンジンの解析の結果を動かない目印にする。手描きの曲線の外側は、端の値のまま。

### 本物の歌での測定
同梱の練習素材(VocalSet 1.2、女声8.4秒・男声7.4秒)を、環境は上と同じで測った。聴感の評価ではない。

| 音階(Cメジャー)からのずれ | 女声 中央 / 90% | 男声 中央 / 90% |
|---|---|---|
| 元の歌 | 17.6 / 48.8 cent | 24.6 / 48.5 cent |
| Natural Pop | 14.4 / 42.4 cent | 17.2 / 46.8 cent |
| Hyperpop | 1.7 / 17.5 cent | 1.4 / 10.3 cent |
| Hard Tune | 0.2 / 18.1 cent | 0.3 / 6.3 cent |

- 音符の検出は、女声・男声とも歌った8音と一致(同じ高さで続く「ド」は1音にまとまる)。推定キーはCメジャー(`engine/test/vocal-real.test.ts`)。
- 歌の中心から10半音を超えて離れた、ごく小さい音は、息の雑音とみなして音符にしない。
- プリセットの音量(元との差、LUFS): そのままの録音で -7.4〜+2.3dB、12dB小さい録音で +1.2〜+9.8dB。トゥルーピークは全て -4.8dBTP以下。処理は1つのCPUで1.2〜9.7%、遅延は最大124ms(Hyperpop系。再生時は自動で補正される)。
- 遅延のあるエフェクトの後ろでも、拍に合うエフェクトとオートメーションは、音と同じだけ遅らせて合わせる(`engine/test/vocal-sync.test.ts`)。
