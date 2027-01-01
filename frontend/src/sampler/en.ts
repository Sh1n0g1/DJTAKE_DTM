import { addTranslations } from '../i18n.ts';
/** 「日本語|英語」を1行に1つ */
const T = `
1つを全鍵盤に|One slice across all keys
PCキーボードで演奏する(Z〜/ と Q〜P、[ ] でオクターブ移動)|Play with the computer keyboard (Z–/ and Q–P, [ ] shifts octave)
ZIPに書き出す|Export ZIP
data/import に置いた配布アーカイブのファイル名|File name of the archive placed in data/import
{n}個|{n} slices
{n}個をZIPに書き出しました|Exported {n} slices to a ZIP
{n}鍵に割り当て。クリックで元の音を試聴|Mapped to {n} keys. Click to hear the original
お気に入り|Favorites
ここから再生|Play from here
ここで分割|Split here
この素材のクリップが配置されていません|No clip of this media is on the timeline
この音源は見つかりません|Instrument not found
すべて|All
すべてに|Apply to all
すべての音を止める|Stop all sound
もう一度導入する|Retry install
やり直し|Redo
アコースティック|Acoustic
ピアノ|Piano
ギター・ベース|Guitar & Bass
オルガン|Organ
管楽器|Winds
ストリングス|Strings
ハープ・木琴・ベル|Harp, Mallets & Bells
音が出る範囲|Playable range
インストゥルメントトラックを選ぶと使えます|Select an instrument track first
エラー|Error
オクターブを上げる|Octave up
オクターブを下げる|Octave down
オシレーター|Oscillators
カテゴリ|Category
キーとベロシティの割り当て|Key and velocity map
クリックで試聴、ダブルクリックで選択中のパッドへ、ドラッグで任意のパッドへ|Click to hear, double-click to assign to the selected pad, drag to any pad
クリップとして並べる|Place as clips
グループまたはFXトラックを作ると選べます|Create a group or FX track to choose an output
ゲイン|Gain
サンプラーを作りました。鍵盤で演奏できます|Sampler created. Play it on the keyboard
サンプラーを作成|Create sampler
サンプラー名|Sampler name
シード|Seed
スペースキー。選択があれば順に、無ければ全体を再生|Space. Plays the selection in order, or the whole file
スライス|Slice
スライスはありません。波形の上をドラッグすると範囲を追加できます|No slices. Drag on the waveform to add one
スライス一覧|Slices
スライス元|Slice source
スライス名|Slice name
ゾーン|Zones
ゾーンを削除|Delete zone
ゾーンを追加|Add zone
チップチューン|Chiptune
トラック|Track
ドライ|Dry
ドラム|Drums
ドラムパッド|Drum pads
ノイズ|Noise
ノイズの大きさからしきい値を推定して分割し直す|Estimate the threshold from the noise level and slice again
ノーマライズ|Normalize
ノーマライズ目標|Normalize target
バンク|Bank
パッド|Pads
パッドを選ぶか、素材をパッドへドロップすると差し替わります|Select a pad, or drop media onto a pad to replace it
ピッチ|Pitch
フィルター|Filter
フィルターと調律|Filter and tuning
フェードや音程補正も反映して鳴らす|Play with fades and pitch correction applied
フェードアウト|Fade out
フェードイン|Fade in
フェード長|Fade length
プリセット|Preset
プリセット…|Preset…
プリセットを保存しました|Preset saved
プリセットを削除|Delete preset
プリセット名|Preset name
プロジェクトに反映しました|Applied to the project
ベロシティ|Velocity
モード|Mode
ライセンス|License
ランダム|Random
リセット|Reset
リバース|Reverse
ルート音|Root note
ルート音を手動で指定してください|Set the root note by hand
ループ|Loop
ループ始|Loop start
ループ終|Loop end
ロックを外す|Unlock
中|Medium
仕上がりを試聴|Preview processed
使う|Use
使うスライス|Slice to use
使わない|Exclude
保存|Save
保存…|Save…
保存したもの|Saved
停止|Stop
元に戻す|Undo
元のタイミングのMIDIも作る|Also create MIDI with the original timing
元の音に戻す|Restore the original sound
全体を表示|Show all
全文|Full text
公式配布元から導入|Install from the official site
公開時に作者表示が必要|attribution required when publishing
内蔵の残響・ディレイ・ダッキングを外す|Remove built-in reverb, delay and ducking
内蔵ドラムキット。音ごとに合成しています。パラメータはありません。|Built-in synthesized drum kit. It has no parameters.
内蔵音源から選ぶ|Choose a built-in instrument
再生|Play
再生位置から、元の間隔で新しいトラックに並べる|Place on a new track from the playhead, keeping the original spacing
出力先|Output
分割するクリップ|Clip to split
分割する波形|Waveform to slice
分割モード|Split mode
初期値|Defaults
削除|Delete
前と結合|Merge with previous
割り当ての見込み|Mapping preview
半音ずつ順番に|Chromatic
原音|Original
取消|Cancel
同じ値なら同じ揺らぎになります|The same value gives the same variation
同じ名前のプリセットがあります|A preset with this name exists
同じ音程が複数あるとき|When pitches repeat
名前|Name
基本シンセ|Basic synths
境界をロック|Lock edges
安定した区間|Stable segments
導入中|Installing
差し替え|Replace
差し替え先: {n}|Replacing: {n}
弱|Soft
強|Hard
強さ|Velocity
強さ 上限|Vel. high
強さ 下限|Vel. low
強さで切り替え|Velocity layers
手元のファイルから|From a local file
手動|Manual
手動の調整とロックを捨てて検出し直す(元に戻せます)|Discard manual edits and locks, then detect again (can be undone)
拍で分割|Beat grid
推奨|Suggested
新しいトラックで使う|Use on a new track
既存クリップを分割|Split existing clip
書き出し形式|Export format
最低音|Lowest key
最高音|Highest key
未導入|Not installed
条件に合う音源がありません|No matching instruments
検出した音程に|Detected pitch
検索(ピコピコ、キラキラ、ふわふわ…)|Search instruments…
次と結合|Merge with next
波形を読み込んでいます…|Loading waveform…
消音|Panic
演奏|Keys
無音+立ち上がり|Hybrid
無音で分割|Silence
無音を詰める|Trim silence
確度|Conf.
立ち上がりで分割|Transients
立上 ms|Attack ms
端の境界は消せません。スライスを選んでDeleteで除きます|This outer edge cannot be removed. Select the slice and press Delete
端をドラッグで範囲、クリックで試聴、ホイールで拡大、Shift+ホイールで移動|Drag the edges to set the range, click to hear, wheel to zoom, Shift+wheel to scroll
素材|Media
素材からサンプラーを作成|Create sampler from media
素材がありません(右のメディアから読み込めます)|No media yet (import it from the Media tab)
素材をここへドロップするか、一覧から選ぶと、鍵盤で弾けるサンプラーになります。音程は自動で検出します。|Drop media here or pick one to make a playable sampler. The pitch is detected automatically.
素材をここへドロップすると音が割り当てられます|Drop media here to add sounds
素材を自動スライスすると、ここからパッドへドラッグできます|Auto-slice some media to drag slices onto pads
素材を選択…|Choose media…
終了|End
終了(秒)|End (s)
編集|Edit
自作|My samples
自作素材(パッドやサンプラーへドラッグ)|Your media (drag to a pad or sampler)
自分で選ぶ|Choose manually
自動検出|Auto detect
自動検出に戻す|Back to auto detection
解析中…|Analyzing…
試聴|Preview
試聴のとき内蔵の残響などを外して比べる|Preview without built-in effects for comparison
読み込み中…|Loading…
読み込み中… {n}|Loading… {n}
読み込んだあと、下のサンプラー画面でパッドごとに自作の音へ差し替えられます|After loading, each pad can be replaced with your own sound in the Sampler tab
連番で命名|Number names
連番の名前|Base name
適用|Apply
選択したものだけ|Selected only
選択をまとめて結合|Merge selection
選択トラックに読み込む|Load to selected track
選択中の{n}個に|Apply to {n} selected
選択中の保存プリセットを削除|Delete the selected saved preset
配布情報|Distribution details
配置済みのクリップをこの境界で切り分ける|Cut the placed clip at these edges
重心 Hz|Centroid Hz
鍵盤で弾く|Play on keys
鍵盤への割り当て|Key mapping
長さ ms|Length ms
長さを保つモードでは、初めて弾く音程の変換に少し時間がかかります。変換が済むまでは近い音程で鳴ります。|In length-preserving mode a new pitch takes a moment to convert. A nearby pitch plays until it is ready.
閉じる|Close
開始|Start
開始(秒)|Start (s)
開始の鍵盤|First key
音名|Note
音源|Instruments
音源を導入しました|Instrument installed
音源を検索|Search instruments
音源トラックを選ぶと演奏できます|Select an instrument track to play
音源ブラウザを開く|Open instrument browser
音程の変化で分割|Pitch changes
歌のフレーズで分割(息継ぎ・休み)|Vocal phrases (breaths and rests)
歌の音節で分割|Vocal syllables
音程を再検出|Redetect pitch
音程を判定できない{n}個は割り当てません|{n} without a clear pitch will not be mapped
音程を判定できません|Pitch could not be determined
音程を判定できません(手動で指定できます)|No clear pitch (you can set it by hand)
音程を変えた演奏は、サンプラーを作ると下の鍵盤で弾けます|Create the sampler to play it at other pitches
音程を補正|Correct pitch
音程を解析|Detect pitch
音程補正|Correct pitch
音量|Level
音量の分布|Level distribution
音量の山で分割|Peaks
順に試聴|Play in order
順番に鳴らす|Round robin
差し替え済み|Replaced
選択があれば選択だけ、無ければ使うスライスすべて|Exports the selection, or all slices in use
捨てる|Remove
隣とつなぐ|Merge
1小節|1 bar`;
addTranslations(Object.fromEntries(T.trim().split('\n').map(l => l.split('|') as [string, string])));
