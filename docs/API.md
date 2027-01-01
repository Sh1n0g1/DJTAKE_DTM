# REST API

ベースURL `http://localhost:5041/api/v1`。OpenAPI: `/api/openapi.json`、対話ドキュメント: `/api/docs`。

## 認証
`Authorization: Bearer <token>`。トークンは `.env` の `WAVEFORGE_API_TOKEN`、未設定なら初回起動時に自動生成
(`docker compose exec backend cat /data/api_token`)。ブラウザUIは `GET /session` で同一オリジン限定のHttpOnly Cookieを受け取る。

### 公開モード ([DEPLOY.md](DEPLOY.md))
`WAVEFORGE_SITE_URL` を設定すると、上のトークンは使えなくなり、利用者ごとのトークン(`djtk_…`、アカウントの画面で作る)かGoogleログインのCookieが必要になる。
- 他人のものは、IDが合っていても404。素材・ジョブ・書き出し・プリセットなど全てに持ち主がある。講座の教材と内蔵音源だけは共通。
- `GET /me` (容量・トークンの一覧)、`GET /me/id`。次はログインした画面からだけ: `PUT|DELETE /me/ai-key`、`PUT /me/ai-model` `{model}`、`POST /me/tokens`、`DELETE /me/tokens/{id}`、`POST /me/logout-all`、`DELETE /me` `{email}` (退会)。
- 待機リスト: `POST /auth/waitlist` `{email}` (ログイン不要。載っているかどうかに関わらず202)。
- 管理者だけ: `GET /admin/users`、`PATCH /admin/users/{id}` `{disabled}`、`GET /admin/waitlist`、`DELETE /admin/waitlist/{id}`、`data/import` からの取り込み、音源の導入。
- `403 admin_only|ai_own_key|browser_only|vocal_off`、`408 timeout`、`413 quota|too_large|too_heavy`、`422 too_long`、`429 too_many_jobs|ai_shared_limit`。
- 管理者以外の1回の上限: 書き出し15分、解析10分、伸縮・切り出し・結合30分、1つの編集20秒、プロジェクト16MB、MIDI 1MB。JSONの本文は全員8MBまで。1人の同時要求は12件(重いものは2件)で、超えた分は順番を待つ。書き出しなどの処理は、1人につき1件ずつ動く。
- ログイン: `GET /auth/login` → Google → `GET /auth/callback` → (初回だけ) `POST /auth/signup` `{password,name,agree}`。`POST /auth/logout`。規約は `/terms` と `/privacy`。

## 共通
- `X-Actor: human | ai | api` (既定 `api`)。履歴に記録される。
- 個別の編集APIには `?base_revision=N` と `Idempotency-Key` ヘッダーを付けられる。
- エラー: `{"error": {"code": "revision_conflict", "message": "…", "details": …}}`。
  400/422=入力不正, 401/403=認証, 404, 409=競合・使用中・Undo対象なし, 504=時間切れ。
- 編集APIの戻り値: `{revision, transaction_id, results:[…], changes:[[path, old, new]], dry_run}` + 主な結果(`track_id` など)を最上位にも展開。
- 時間: 音楽的位置は tick (960=4分音符)、素材内の位置は 48kHz フレーム。

## Command (全編集の本体)
| | |
|---|---|
| `POST /projects/{id}/commands` | `{commands:[{type,parameters}], base_revision?, dry_run?, on_conflict?:"reject"\|"merge", idempotency_key?, label?}` |
| `GET /commands/schema` | 全コマンドの説明とJSON Schema |
| `GET /spec` | エフェクト/シンセ/サンプラー/スライサーのパラメータ定義とプリセット |

同じバッチの前の結果は `"$0.track_id"` で参照できる。1バッチ=1 Undo。

## Project
`GET|POST /projects` (POST: `{name,bpm,key,scale}`)、`GET /projects/{id}` → `{revision, saved_revision, document}`、`PATCH`、`DELETE`、
`GET …/summary`、`GET …/tempo` (テンポと拍子の一覧。tick・小節・拍・秒)、`POST …/save|undo|redo`、`GET|POST …/snapshots` (`{name}`)、`POST …/snapshots/{sid}/restore`、
`GET …/history?limit&before&actor`、`GET …/history/{txn}`、`GET …/export-zip`、`POST /projects/import-zip` (multipart file)、
`GET …/export-midi` (`?track_id=` で1トラックだけ。歌詞は音符と同じ位置の歌詞イベント、UTF-8)、`POST …/import-midi` (multipart file, `?start=tick&set_tempo=true`。音色番号に合う音源を選び、CC 1/11/64/74、ベンド、音量・左右・残響も入る。`set_tempo` ならテンポ・拍子・マーカーも。応答の `import.tracks[]` に `{track_id, gm, level: exact・near・missing・none, instrument, notes, silent, replaced, not_installed}`)、`PATCH …/tempo` `{bpm,tick?}`

## Transport
`GET …/transport`、`POST …/transport/play` `{position_ticks?}`、`…/stop`、`…/seek` `{position_ticks}`、`…/loop` `{enabled,start,end}`。
戻り値 `status`: `delivered`(音声有効なブラウザに届いた) / `audio_not_enabled`(ブラウザはあるが未操作) / `no_client`。

## Track / Clip / Note / Mixer
`GET|POST /projects/{id}/tracks`、`GET|PATCH|DELETE /tracks/{id}`、`POST /tracks/{id}/duplicate|clips|effects|automation|sends`、
`PATCH /tracks/{id}/volume|pan`、`GET|PATCH|DELETE /clips/{id}`、`POST /clips/{id}/effects|split|duplicate|trim|normalize|pitch-shift|time-stretch|quantize|transpose|humanize`、
`GET /clips/{id}/notes?start&end&limit`、`POST /clips/{id}/notes` (1件)、`POST /clips/{id}/notes/batch` (`{time_unit:"ticks",ppq,notes}`)、`PATCH|DELETE /notes/{id}`、
`GET /projects/{id}/mixer`、`PATCH|DELETE /effects/{id}`。引数は対応するコマンドの `parameters` と同じ(対象IDはURLから補う)。
エフェクトはトラック(`track_id`)か1つのクリップ(`clip_id`)に挿す。音は クリップ → トラック → グループ/FX → マスター の順に通る。

`trance_gate` の `pattern` は、ステップごとの音量(0〜1、1〜64個)。`[1, 0.5, 0, 1]`、`"1,0.5,0,1"`、`"1101 1011"` のどれでも渡せて、`"1,0.5,0,1"` の形で保存される。`steps` より短い時はくり返す。
オートメーションの `fx:<effect_id>:enabled`(1=オン、0=オフ。全エフェクト共通)と、定義に `step: true` のある選択肢(`trance_gate` の `rate`)は、点の間を補間せず、点の位置で切り替わる。値は `"1/8"` のような名前か番号で渡し、番号で保存される。

## Media
| | |
|---|---|
| `GET /media?query&kind&limit` | 一覧 `{media:[Media]}` |
| `POST /media/probe` | multipart `file` → `{upload_id, name, format, duration, has_video, audio_streams:[…]}`。続けて import に渡す |
| `POST /media/import` | multipart `file`,`stream`,`name` / form `upload_id`,`stream` / JSON `{path,stream}` (`data/import` 内の相対パス) → `Media` |
| `GET /media/{id}` , `DELETE` | DELETEは使用中なら409 |
| `GET /media/{id}/audio?stretch&pitch` | 内部PCM(float32 WAV, 48kHz)。派生はキャッシュ |
| `GET /media/{id}/original` | 元ファイル(動画プレビュー用, Range対応) |
| `POST /media/{id}/extract-audio` | `{stream}` 別の音声ストリームを新しい素材に |
| `POST /media/{id}/slice` | `{start_sec,end_sec}` または `{start_frame,end_frame}`, `name?` → 新しい `Media` |
| `GET /media/{id}/waveform?start&end&points` | フレーム範囲のmin/max |
| `GET /media/{id}/peaks` | 全体ピーク(バイナリ int16LE, `[bucket][channel][min,max]`, 256フレーム/バケット) |

`Media = {id,name,kind:"audio"|"video"|"recording"|"sample",frames,duration_sec,channels,sample_rate,source_sample_rate,peak_dbfs,has_video,audio_streams,stream,source,device,created_at}`

## Recording
`POST /recordings` `{name,channels,sample_rate:48000,info}` → `{id}`、`PUT /recordings/{id}/chunks/{n}` (float32LE インターリーブの生バイト。再送可)、
`POST /recordings/{id}/finish` → `Media`、`GET /recordings` (未完了の一覧。復旧用)、`DELETE /recordings/{id}`

## Analysis (`{media_id, start_sec?, end_sec?}` または `{clip_id}` または `{export_id}` を対象に指定)
| | 追加引数 → 結果 |
|---|---|
| `POST /analysis/pitch` | `reference_frequency, algorithm:"pyin"\|"yin", include_curve` → `{status:"ok"\|"undetermined", reason, frequency_hz, note, octave, midi_note, cents, voiced_probability, voiced_ratio, reference_frequency, polyphonic_suspected, warnings, curve:[{t,f,m,p,v}], stable_segments:[{start_sec,end_sec,frequency_hz,note,midi_note,cents}]}` |
| `…/spectrum` | `fft_size, max_points` → `{fft_size, frequencies, db, peaks:[{frequency_hz,db,note,cents}]}` (Hann, 平均, dBFS) |
| `…/spectrogram` | `fft_size, width, height, scale:"log"\|"linear", min_hz, max_hz` → `{width,height,start_sec,end_sec,min_hz,max_hz,min_db,max_db,data(base64 uint8, 行0=高域)}` |
| `…/loudness` | → 下の「音響指標」 |
| `…/peaks` `…/silence` `…/onsets` `…/bpm` | → `{peaks:[{time_sec,dbfs}]}` / `{silences:[{start_sec,end_sec}],total_sec}` / `{onsets_sec:[]}` / `{bpm:null\|n,confidence}` |

音響指標: `peak_dbfs, rms_dbfs, lufs_integrated, lufs_short_term_max, lufs_momentary_max, true_peak_dbtp, clipping_count, dynamic_range_db(LRA), crest_factor_db, band_energy_db{sub,low,low_mid,mid,high_mid,high}, stereo_correlation, silence_sec, estimated_pitch, estimated_bpm, duration_sec`。測れない値は `null`。定義は `GET /analysis/metrics`。

## Sampler
`GET|POST /projects/{id}/samplers`、`GET|PATCH|DELETE /samplers/{id}`、`POST /samplers/{id}/zones`、`PATCH|DELETE /samplers/{id}/zones/{zid}`、
`POST /samplers/{id}/auto-tune` `{zone_id?}`、`POST /samplers/{id}/preview` `{notes:[{pitch,start,duration,velocity}]}` → Job(WAV)。
互換: `POST /samplers` は `{project_id, …}`。

## Auto Slice (スライスセッション)
| | |
|---|---|
| `POST /media/{id}/auto-slice` | 分割パラメータ(spec.slicer)を平坦に + `start_frame?,end_frame?`, `preset?`, `detect_pitch?`(=pitch_detection), `mapping?` → `Session`。`mode` は silence / transient / peak / pitch / phrase(歌を息継ぎや休みで) / syllable(歌を音節で。子音は次の音に付く) / grid / hybrid / manual |
| `POST /media/{id}/detect-silence` `…/detect-transients` `…/detect-threshold` | 保存せず検出だけ。`detect-threshold` → `{noise_floor_db, signal_db, snr_db, threshold_db, release_threshold_db, reliable, message, histogram:[{db,count}]}` |
| `GET /slice-sessions/{id}?envelope=true` | `Session` + `envelope:{hop_frames, db:[…]}` |
| `PATCH /slice-sessions/{id}` | `{op, …}` 下表。1回=1 Undo |
| `POST …/reanalyze` | `{params, preset?, auto_threshold?}` 部分更新して再検出。ロック境界は維持 |
| `POST …/undo` `…/redo` | |
| `POST …/auto-map` | `{project_id, mapping:{mode,start_note,duplicates:"round_robin"\|"velocity"\|"random"\|"manual",root_slice_id?}, slice_ids?, sampler_name?, create_track?:true, create_midi?:false, track_id?, start?}` → `{sampler_id, track_id, clip_id?, mapping:[{slice_id,key_low,key_high,root_note}]}` |
| `POST …/apply` | `{project_id, target:"sampler"\|"clips"\|"split_clip", track_id?, clip_id?, start?, mapping?, …}`。clips=スライスを元の間隔でオーディオトラックに並べる。split_clip=既存クリップを境界で分割 |
| `POST …/export` | `{slice_ids?, format:"wav16"\|"wav24"\|"wav32f"}` → `{export_id, url, filename, count}` (ZIP) |
| `GET|PATCH|DELETE /slices/{id}` , `POST /slices/{id}/split` `{frame}` , `…/merge` `{with?: id, direction?:"next"\|"prev"}` , `…/analyze` , `…/preview` → `{url}`(WAV) | |

`Session = {id, media_id, media:{…}, revision, params, slices:[Slice], count, can_undo, can_redo, warnings}`
`Slice = {id, session_id, source_media_id, index, name, start_frame, end_frame, sample_rate, duration_ms, pitch_hz, note, root_note, cents, pitch_confidence, peak_dbfs, rms_dbfs, spectral_centroid_hz, zero_crossing_rate, attack_ms, gain_db, fade_in_ms, fade_out_ms, reverse, pitch_correction, enabled, locked}`

Sessionには `preset, mapping, range` も含まれる。`auto-slice` に `auto_threshold:true` を付けると推定しきい値で検出する。`auto-map` の戻り値には `warnings, revision, transaction_id` が付き、`mapping.selection:"round_robin"|"random"` で重複音の鳴らし分けを選ぶ。`preview` と `load_instrument` は同期応答。

PATCH の op: `update`(`slices:[{id, start_frame?, end_frame?, name?, gain_db?, fade_in_ms?, fade_out_ms?, reverse?, enabled?, locked?, root_note?, pitch_correction?}]`) / `split`(`id,frame`) / `merge`(`ids`) / `add`(`start_frame,end_frame`) / `remove`(`ids`) /
`batch`(`ids?, action:"normalize"|"trim_silence"|"fade_in"|"fade_out"|"reverse"|"pitch_correction"|"detect_root"|"rename", value?`) / `reset`。

## Instruments (音源パック)
| | |
|---|---|
| `GET /instruments?category&query` | `{instruments:[{id,name,name_ja,category:"acoustic"\|"guitar"\|"organ"\|"strings"\|"wind"\|"mallet"\|"drums"\|"chiptune"\|"future"\|"hyperpop"\|"user", tags, kind:"synth"\|"kit"\|"sampled", playable:"keys"\|"pads", version, status:"ready"\|"not_installed"\|"installing"\|"error", message, favorite, license}]}`。「ピコピコ」等でも検索可 |
| `GET /instruments/{id}` | 上記 + `params`(spec.jsonと同じParamDef形式の辞書), `defaults`, `macros:[{id,label,label_ja,min,max,default,unit}]`(macroもparamsと同じ名前空間), `pads:[{id,name,name_ja,note}]`, `manifest`(配布URL・SHA-256・作者・変更点) |
| `PUT\|DELETE /instruments/{id}/favorite` | |
| `POST /instruments/{id}/install` | `{archive?}` (data/import内の相対パス。省略時は公式URL) → Job |
| `GET /instruments/{id}/definition` | エンジン用の定義(録音音源は内部ゾーン表) |
| `GET /instruments/{id}/samples/{file_id}` | 内部PCM(float32 WAV) |
| `POST /instruments/{id}/preview` | `{note?\|pad_id?, strength, duration_ms, params?, seed?, dry?}` → `{url, analysis, note, velocity, cached}` (同期。サーバーでレンダリングしたWAV) |
| `GET /tracks/{id}/pads` | 差し替え状態と出力先を含むパッド一覧 |

コマンド: `load_instrument {track_id?, instrument_id, params?, seed?, name?}`(track_id省略で新規トラック) / `set_instrument_params {track_id, params?, seed?, dry?}` /
`replace_pad_sample {track_id, pad_id, slice_id? \| media_id?,start?,end?, reset?}` / `set_pad_output {track_id, pad_id, output}` /
`add_performance_events {track_id, clip_id?, start?, instrument_id?, params?, events:[{note?\|pad_id?, start_tick, duration_ticks, strength}]}`。
トラックの保存形式: `instrument = {type:"pack", instrument_id, version, params, seed, dry, pads:{pad_id:{media_id,start,end,root_note,fine_tune,name,gain}}, pad_outputs:{pad_id:track_id}}`。
エンジン: `engine.setDefinition(id, def)`、`engine.onMissingDefinition(id)`、素材キーは `pack:<instrument_id>/<file_id>`。

## Render / Job / Export
`POST /projects/{id}/render` `{format:"wav24"(既定)\|"wav16"\|"wav32f"\|"mp3"\|"flac", sample_rate, range:"project"\|"loop"\|"custom", start_tick?, end_tick?, track_ids?, include_tail:true, tail_sec?, copyright_holder?:"DJTAKE17", wait?:false}`、
`…/render-preview` (同じ引数。mp3・既定で先頭30秒まで・`analysis` 付き)、`…/export-stems` (`track_ids?, include_master_fx?`)。
→ `Job = {id, project_id, kind, status:"queued"\|"running"\|"done"\|"error"\|"cancelled", progress, result, error}`。`result = {export_id, url, filename, duration_sec, sample_rate, frames, analysis, missing_assets, copyrights}`。
`POST /projects/{id}/video` は曲名・作者・エコライザー・歌詞の入ったMP4(H.264/AAC、30fps)を作り、`Job` を返す。`{orientation:"landscape"|"portrait", style?:"circle"|"bars"|"clips", range, start_tick?, end_tick?, title?, author?, lyrics, lyrics_track_id?, artwork?, copyright_holder?}`。`artwork` はサムネ用の正方形の画像(JPEG/PNG/WebPのbase64。正方形でなければ中央を切り抜く)で、動画の最初の約1秒に曲名・作者と一緒に出し、エコライザーかクリップに変わる。画像は動画を作る間だけ使い、保存しない。`style` は中央の絵で、省略すると縦が円、横が棒のエコライザー。`clips` は、鳴っているクリップの波形と音符を流す(トラック順。複数なら1段を低くして全部を収める。ミュートとソロ外は出さない。歌詞が無い時は下まで広げる)。`title` と `author` は、省略するとプロジェクト名と利用者の名前、空文字なら出さない。歌詞は音符の `lyric` から作り、同じ時間に複数あれば歌詞の多いクリップを使う。範囲が曲の最後まで届かない時は、終わりの1秒で音と絵をフェードアウトする。公開モードの管理者以外は1回10分まで。`…/video-still` は同じ引数で、文字の配置を確かめる1枚(JPEG)をすぐ返す(棒の形は見本で、曲の音ではない。`cover:true` なら最初の画面)。 テープストップ(`tape_stop`)とピッチベンド(`pitch_bend` と、MIDIクリップの `cc.bend`)を使った所では、音の動きに合わせて絵も止まり・曲がる。`clips` では、スタッター(クリップが同じ所へ戻る)、トランスゲート・リズムゲート(刻みに合わせてバーが点滅)、グリッチ(横にずれて乱れる)、リバース(バーが逆向きに流れる)、ローパス・ハイパス(EQの分も。こもるほど暗くぼやける)、ディレイ・リバーブ(センド先の分も。残像)も見た目に出る。指定は要らない。
`POST /projects/{id}/listen` はスマホの再生画面で聴くMP3(192kbps、曲全体)を用意し、`Job` を返す(`result = {export_id, url, revision, duration_sec, missing_assets, …}`)。曲が変わっていなければ前のものをすぐ `done` で返し、変わっていれば作り直して前のものを消す。`GET /exports` には出ない。`GET /exports/{id}?inline=true` で再生する。
`copyrights = {export_id, url, filename}` は「ファイル名_copyrights.txt」(使った音源・歌声・素材の権利。プレビューには無い)。ステムではZIPの中に入る。作るのは `backend/app/services/rights.py`。
`GET /jobs/{id}?wait=秒`(最大60)、`DELETE /jobs/{id}` で中止、`GET /exports/{id}` でダウンロード、`GET /exports?project_id&limit&offset` で一覧(新しい順。`{total, exports: [{id, filename, url, created_at, size, kind, duration_sec, project_id, project_name}]}`。`created_at` はUNIX秒、試聴用は出ない、曲を消しても残り `project_name` が `null` になる)、`DELETE /exports/{id}`、`DELETE /exports` (自分の書き出しを全て消す)。
書き出したWAV・MP3・FLAC(ステムとスライスのZIP内も)には、制作ソフト名 `DJTK17-DTM` が入る(WAV: `ISFT`、MP3: `TSSE`、FLAC: `ENCODER`)。名前は `backend/app/services/tags.py` の `SOFTWARE`。

## Vocal (歌声)
| | |
|---|---|
| `GET /vocal` | `{available, reason, version, default_style_id, singers:[{style_id, singer, style, speaker_uuid}]}`。エンジンが無い時は `available:false` と理由 |
| `GET /vocal/singers/{style_id}` | 声の利用規約。`{…, policy, credit}`。クレジットを規約の文から読み取れなければ `credit:null` |
| `GET /vocal/samples` | 試聴の種類 `{kinds:[{id,name,range}], ready}`。idは `long` `notes` `low` `high` |
| `GET /vocal/samples/{style_id}/{kind}` | 試聴のWAV(48kHz/16bit)。無ければ作って `/data/vocal-samples` に残す。素材の一覧には出ない |
| `POST /vocal/samples` | 全部の声の試聴を先に作る → `Job`。`result = {total, failed}` |
| `POST /projects/{id}/vocal` | `{clip_id, style_id?:3002, mute_source?:true}` → `Job`。`result = {media_id, clip_id, track_id, replaced, duration_sec, notes, filled, dropped, credit}`。素材の `vocal.lead_frames` は先頭から元クリップの頭までのフレーム数(負もある)。別の場所に置いた複製も、その場所で新しい歌声に替わる。歌えない歌詞は422で、その歌詞を返す |

歌声の素材は、最初の子音を切らないため頭に最大0.256秒の余白がある。`create_audio_clip` は `offset` を省くと、余白の分だけ早く置き、`start` に元クリップの頭を合わせる(結果の `start` が実際の位置)。`offset` を渡すと補正しない。`GET /media?vocal=true` で余白の分かる歌声だけを返す。

## Vocal mode (歌声の加工)
取り決めは [VOCAL.md](VOCAL.md)。加工は普通のエフェクト、音程の編集は `clip.vocal` で、録音した素材は変わらない。編集は全てCommandで、`base_revision` と `X-Actor` は他の編集と同じ。

| メソッド・パス | 内容 |
|---|---|
| `GET /tracks/{id}/vocal` | `{track_id, project_id, revision, enabled, preset, knobs:{tune,robot,cute,deep,distortion,width,reverb,delay: 0〜1}, chain:[{effect_id,type,mix,bypass,params}], pitch_correction, formant_shift, distortion, bitcrusher, output_limiter, latency_ms, latency_reason}`。`latency_ms` は、エフェクトが動いていれば `null` と理由(遅れはエンジンだけが知る) |
| `PATCH /tracks/{id}/vocal` | `{enabled?, preset?, knobs?, pitch_correction?:{enabled,mode,key,scale,retune_speed_ms,correction_amount,humanize}, formant_shift?, distortion?:{enabled,type,drive_db,mix}, bitcrusher?:{enabled,bit_depth}, output_limiter?}`。書いた項目だけを、プリセット→つまみ→個別の値の順に変える。1 Undo。戻り値に `vocal`(変更後の設定)が付く |
| `POST /tracks/{id}/vocal/apply-preset` | `{preset か chain}` → Command `apply_vocal_preset` |
| `POST /clips/{id}/vocal/analyze` | `{wait?}` → `Job`(202)。`result = {media_id, duration_sec, voiced_ratio, key, range, note_count, notes(200件まで), reason, cached}`。素材ごとに1回だけ計算し、済んでいれば `id:null, status:"done"` をすぐ返す |
| `GET /clips/{id}/vocal/pitch` | `{clip_id, media_id, offset, length, stretch, pitch, analysis, edit, reason}`。`analysis` は VOCAL.md の `VoiceAnalysis` で、`notes` に `id`(`n<開始フレーム>`)が付く。未解析なら `null` と `reason:"not_analyzed"` |
| `PATCH /clips/{id}/vocal/pitch` | `{notes?:{ID: 変える項目 か null}, replace?, bypass?}` → Command `edit_vocal_pitch` |
| `POST /clips/{id}/vocal/auto-tune` | `{note_ids?, key?, scale?, amount?, vibrato?, drift?, snap?}` → `auto_tune_clip`。未解析なら `409 not_analyzed` |
| `POST /clips/{id}/vocal/harmony` `…/double` | `{voices:[…], group?, copy_effects?}` / `{spread?, detune?, delay_ms?, level_db?, group?, copy_effects?}`。そのクリップだけを写す(201) |
| `POST /clips/{id}/vocal/render` | `{source:"dry"\|"tuned"\|"processed", start_tick?, end_tick?, new_track?, wait?}` → `Job`(202)。`result = {media_id, name, source, frames, duration_sec, start_tick}`、`new_track` なら `track_id, clip_id, revision, transaction_id` も。トラックの音量・パン・センドとマスターは通さない。`processed` だけ、終わりに余韻が付く |
| `GET\|POST /vocal/presets` | 一覧(内蔵+自作) / 保存 `{name, description?, chain \| track_id \| clip_id \| copy_from のどれか1つ}`。戻り値の `skipped` は、ボーカル系でないため入れなかったエフェクト |
| `GET\|PATCH\|DELETE /vocal/presets/{id}`、`POST …/duplicate` | `{id, name, name_ja, description_ja, builtin, chain:[{type,mix,params}]}`。内蔵は変更・削除できない |
| `GET /vocal/presets/{id}/export`、`POST /vocal/presets/import` | `{format:"djtk-vocal-preset", version:1, name, description, chain}`。知らない種類・項目や範囲外の値は `422` と理由 |

Command: `set_vocal_mode` `apply_vocal_preset` `set_vocal_knob` `set_vocal_effect` `edit_vocal_pitch` `split_vocal_note` `join_vocal_notes` `auto_tune_clip` `create_harmony` `create_double` `comp_takes`。引数は `GET /commands/schema`。
- `set_vocal_effect` `{track_id か clip_id, type, params?, mix?, bypass?, add?:true}`: 種類で指定して直し、無ければ標準の順の場所に足す。
- 音程の編集が入ったクリップを `join_clips` で新しい素材にまとめる時や、`normalize_clips` で測る時は、エンジンで描いた音を使う。まとめた後のクリップには、直した音がそのまま入る。
- 自作のプリセットは `/presets` の `kind:"vocal"` と同じ保存場所にある。

## Tutorial (31章)
| | |
|---|---|
| `GET /tutorial/materials` | `{materials:{five,clicks,tone,silence,hit,take,voice_female,voice_male: {media_id,name,frames,…}}}`。`five` は5音の正解位置 `sounds`、休み `rest`、雑音 `noise`、5分割になるしきい値の実測範囲 `threshold_range` を持つ。`voice_female` `voice_male`(人の歌)は `bpm` `key` `scale` `first_beat`(1拍目のフレーム) `bars` `voice`(歌っている範囲) `credit`(表示が必要なクレジット)を持つ |
| `GET /tutorial/video` | 練習動画(WebM、音声2本) |
| `POST /tutorial/projects` | `{lesson:"01"〜"12", version}` → `{id, lesson, refs, materials}`。準備済みの練習プロジェクトを作る。履歴は空から始まる |
| `GET /tutorial/projects` | 練習プロジェクトの一覧 |
| `POST /tutorial/mcp-test` | MCPサーバーに実際に接続して `{ok, server, tools, message}` |
| `POST /projects/{id}/duplicate` | `{name?, demo?}` → `{id, name, ids, refs}`。IDを全て振り直して複製する。`demo` はお手本用で、練習プロジェクトだけに使える |

### 音楽制作講座 (32章)
| | |
|---|---|
| `POST /tutorial/course` | `{lesson:"01"〜"12"\|"kf"\|"hp", version, carry?:{回:練習プロジェクトID}, real?:{piano,drums}}` → `{id, lesson, refs, inherited, carry, notes}`。練習プロジェクトを作る。`carry` を渡すと前の回の編集から始める(講座の練習以外のIDは422、消えたIDは無視)。応答の `carry.groove` は第10回で使える1小節のリズム、`notes` は引き継げなかった理由 |
| `POST /tutorial/course/sample` | `{real?}` → `{id, name}`。ロック版の見本を、普通のプロジェクトとして複製する |
| `POST /tutorial/compose` | `{version}` → `{id, refs}`。作曲講座の練習プロジェクト(100 BPM、空の4トラック)を作る。`refs` は `chords` `melody` `drums` `bass` と、それぞれの `_clip`、`master` |

`GET /projects` の各行と `GET /projects/{id}` の `practice` は、練習用ならレッスン番号(講座は `c01` など、作曲講座は `compose`)。`GET /media` は練習素材を除く(`?practice=true` で含める)。

## Preset / Chat
`GET /presets?kind`、`POST /presets` `{kind:"effect:<type>"\|"synth"\|"sampler"\|"slicer"\|"vocal", name, data}`、`DELETE /presets/{id}`。
`GET /projects/{id}/chat` → `{messages:[{id,role,text,data,created_at}]}`、`POST` `{text, context:{track_id?,clip_id?,range?}}` → 追加された messages。モデルが考えの要約を返した時は、返事の `data.thinking`(文字列、2万文字まで)に残る。
AIの編集案は `data.proposal = {commands, preview:{results,changes,error?}, status:"pending"\|"applied"\|"rejected"\|"undone", transaction_id}`。
歌声の案は `commands:[]` と `vocal:{style_id, voice, mute_source, clips:[{clip_id,name,start,notes,without_lyric,overlapped,lowest_pitch,highest_pitch}]}` を持つ。`apply` と `rerun` は裏で作り、応答に `job` が付く。その間は `status:"running"` と `job_id`、終わると `applied` と `result:{replaced,credit}`、失敗すると元の状態と `error`。
`POST /projects/{id}/chat/{mid}/apply|reject|undo|rerun`、`DELETE /projects/{id}/chat`、`GET /ai/config` → `{provider, model, configured, adapters, shared, models:[{id,name,input,output,long_over,locked}]}` (キーは返さない。`models` は選べるモデルと100万トークンあたりのドル。Anthropic以外では空。`shared` はサーバーのキーで動く時で、`locked` のモデルは自分のキーが要る)。モデルは `PUT /me/ai-model` で選ぶ。
`GET /me/ai-usage` → `{month, this_month:[…], total:[…]}`。各行は `{model,name,requests,input,output,cache_read,cache_write,usd}`。`input` はキャッシュ分を除く。`usd` は使った時の公開価格での目安で、単価が分からなければ `null`。月は日本時間で区切る。

## WebSocket `/ws/projects/{id}`
サーバー→: `hello{revision}` / `patch{revision,patch,actor,label,kind,transaction_id}` / `transport{action:"play"|"stop"|"seek", position_ticks?}` / `job{job}` / `media{media}` / `slices{session_id,revision}` / `chat{}` / `chat_thinking{text}`(AIが考えている間、要約を1区切りずつ) / `instruments{instrument_id}`(導入の終了)。
ブラウザ→: `{type:"state", audio_enabled, playing, position_ticks}`。revisionが飛んだらプロジェクトを再取得する。
