# 音源パック (第30章)

定義は `shared/instruments.json`。編集は `shared/gen_instruments.py` で行い、`python shared/gen_instruments.py` で生成する。
発音は `engine/src/pack.ts` の1実装で、ブラウザ再生・書き出し・試聴APIのすべてが使う。

## 音源
| 種類 | ID | 状態 |
|---|---|---|
| 電子音源16種 | `chip.pico` `chip.square` `chip.bubble` `chip.sparkle` `kawaii.bell` `kawaii.pluck` `kawaii.keys` `future.saw` `future.pad` `future.sub` `choir.aah` `choir.ooh` `hyper.lead` `hyper.bass` `hyper.glitch` `drums.pop` | 導入不要。常に使える |
| ピアノ | `piano.upright_kw` (66録音, 強弱2層, 低音ループ) | 導入が必要 (32 MiB) |
| 生ドラム | `drums.muldjord` (19パッド, 777ゾーン, 240録音) | 導入が必要 (157 MiB) |

| 追加の録音音源17種 | `guitar.clean` `guitar.jazz` `guitar.dist` `guitar.nylon` `bass.finger` `bass.pick` `organ.pipe` `organ.rock` `organ.drawbar` `wind.tenor_sax` `wind.clarinet` `wind.recorder` `strings.harp` `mallet.xylophone` `mallet.tubular` `mallet.kalimba` `piano.honky` | 使うときに導入 (合計 約480 MiB、すべてCC0) |

| ストリングス5種 | `strings.ensemble` `strings.violin` `strings.cello` `strings.spiccato` `strings.pizzicato` | 使うときに導入 (1種 21〜75 MiB、すべてCC0) |

| ダン・チャイン | `strings.dan_tranh` (琴に近い音。48録音、強弱3段) | 使うときに導入 (34 MiB、CC0) |

| 尺八 | `wind.shakuhachi` (10録音、ループ) | 使うときに導入 (4 MiB、**CC BY 4.0: 公開時に表記が必要**) |

| 管楽器7種 | `wind.flute` `wind.oboe` `wind.bassoon` `wind.trumpet` `wind.trombone` `wind.horn` `wind.tuba` (ループあり) | 使うときに導入 (1種 18〜51 MB、CC0) |
| 低音弦・鍵盤打楽器6種 | `strings.contrabass` `bass.upright` `mallet.timpani` `mallet.marimba` `mallet.glockenspiel` `mallet.vibraphone` | 使うときに導入 (1種 17〜48 MB、CC0) |
| パーカッション | `drums.percussion` (26パッド、82録音、GM配列) | 使うときに導入 (25 MB、CC0) |
| 鍵盤・管・民族楽器ほか8種 | `acoustic.harpsichord` `organ.accordion` `wind.harmonica` `wind.ocarina` `guitar.banjo` `mallet.steel_drum` `guitar.steel` `choir.male` | 使うときに導入 (1種 4〜81 MB、CC0。スチールドラムはUnlicense) |

- **管楽器・低音弦・鍵盤打楽器・パーカッション**: VSCO 2 CEとVCSLから、版を固定して使うファイルだけを取る。割り当て・ループ・音程と音量の補正は `shared/measure_orchestra.py` → `shared/orchestra_source.json` から作る(`manifest.sfz_text`)。雑音の目立つ一番弱い段(トロンボーン、チューバ)と、音程の揺れるチューバのF1の録音は使わない。グロッケンの録音はG5〜C8で、それより低い鍵盤は引き下げた音。低いウッドブロックは高い方を下げた音、マラカスは小さいシェイカーで代用。
- **鍵盤・管・民族楽器ほか8種**: 測定は `shared/measure_more.py` → `shared/more_source.json`。アコーディオンとオカリナは配布元のアーカイブを使い、割り当て(`sfz_text`)だけ自作のものに替える。バンジョーは6弦のギターバンジョー。
- **アコギ**: `guitar.steel` はアーチトップギターをマイクで録ったもので、フォークギターより丸い音。FreePatsのスチール弦ギター(FSS)は、GPLv3以降+特別な例外という条件なので入れていない。曲に使う分には例外が効くが、このアプリは録音をブラウザへ配信するため、GPLの配布の条件(改変した録音とその元の提供)がかかる。
- **合唱**: 自由に配布できる合唱の録音が見つからないので、`choir.aah` `choir.ooh` はノコギリ波6本に、母音の共鳴をイコライザで付けた合成。言葉は歌わない。`choir.male` は男声1人の録音を左右に2本重ねたもので、音が出るのはA#1〜G4。
- **MIDIの打楽器**: 生ドラムのキットに無い音(ボンゴなど)は、`drums.percussion` があれば別のトラックに分ける。
- **尺八**: 1音ずつの録音で自由に配布できるものが無いので、独奏の録音から伸ばしている10音を切り出す(`manifest.cuts`。位置・音程・ループ点は `shared/measure_shakuhachi.py` → `shared/shakuhachi_source.json`)。録音はB3〜C6、音が出るのはG3〜G6。強弱は1段で、ムラ息やユリ(首振り)の専用の音は無い。オフラインでは、MP3を `data/import/zenodo-7902879/` に置いて `{"archive": "zenodo-7902879"}` を渡す。
- **ダン・チャイン**: ベトナムの箏で、日本の琴ではない。自由に配布できる本物の箏の録音が見つからないので、代わりに入れている。VCSLの配布物にSFZが無いので、`shared/measure_tranh.py` の実測値(`shared/tranh_source.json`)から割り当て(`manifest.sfz_text`)を作る。録音はB2〜B5で、E2〜A#2とC6〜E6は端の録音を伸ばしたもの。
- **ストリングス**: VSCO 2 Community Edition。楽器別のアーカイブが無いので、コミットを固定した公式リポジトリから使うファイルだけを取り、1つずつサイズとSHA-256を照合する(`manifest.files`)。`manifest.sha256` はその一覧のハッシュ。合奏・短く弾む奏法・ピチカートは、A#3までがチェロ合奏、B3からがバイオリン合奏。
- **ストリングスの補正**: 元のSFZにループが無いので、録音の後半を0.5秒重ねてつなぐ(`loop_xfade` と、2つの音の似かた `loop_corr`)。頭出し・ループ点・音程・鍵盤ごとの音量のばらつきは `shared/measure_strings.py` で測り、`shared/strings_source.json` を経て `fix` に入る。
- **見送った弦の音源**: Sonatina Symphonic Orchestra(CC Sampling Plus 1.0。素材の出所も混ざる)、FreePats(弓で弾く弦が無い)、Karoryfer(CC0だが低音弦と特殊な音色が中心)。VSCO 2 CEにはチェロの独奏が無いので、チェロは合奏だけ。
- **追加の録音音源**: 定義に `optional` が付き、起動時の `install-all` では取得しない。音源ブラウザの「公式配布元から導入」か `POST /instruments/{id}/install` で入れる。`range` は音が出る鍵盤の範囲。
- **補正**: パイプオルガンは元の録音が古典調律なので、`retune` の実測値で平均律に直している。ベースは録音の上限(A#2)より上をG3まで伸ばしている。オルガン3種は、弾く強さで音量が変わらないのが初期値(「強弱の幅」で変えられる)。
- **見送り**: FreePatsのウクレレ(7zの圧縮形式が展開ツールで未対応)。
- **パラメータ**: `GET /instruments/{id}` の `params` に範囲・単位・初期値がある。`macros` は効果の大きい4つで、`params` と同じ名前空間。
- **ダッキングの区別**: `ducking` はテンポ同期の音量変化。実際のキックで下げるときは、トラックに `compressor` を挿して `sidechain` にキックのトラックを指定する。
- **ドライ**: `dry=true` で空間系とダッキングを外す。歪みやビットクラッシュは音色の一部なので残る。
- **シード**: 同じ音源・パラメータ・シード・位置なら同じ結果になる。
- **歪み**は4倍オーバーサンプリング、パルス波とノコギリ波は1/3オクターブごとの帯域制限テーブル。

## 録音音源の導入
```bash
docker compose exec backend python -m app.services.instruments install-all   # 2回目以降は検証して再利用
```
- 個別には `POST /api/v1/instruments/{id}/install`。オフラインでは配布アーカイブを `data/import/` に置き、`{"archive": "ファイル名"}` を渡す。ストリングスは、[この版のリポジトリ](https://github.com/sgossner/VSCO-2-CE/tree/6dd651d55dde97fd4028699be9d4481f26917891)を展開したフォルダを `data/import/VSCO-2-CE` に置き、`{"archive": "VSCO-2-CE"}` を渡す。ダン・チャインは [VCSL](https://github.com/sgossner/VCSL/tree/7f9e4b50cf48d03092cbcb8091c77bc67cd81409) を `data/import/VCSL` に置き、`{"archive": "VCSL"}` を渡す。
- どちらの経路でも、サイズとSHA-256をマニフェストと照合する。展開前に全パスを検査し、展開先の外・リンク・特殊ファイル・1GiB超を拒否する。
- 未対応のSFZ命令や欠損ファイルがあれば、導入完了にせずエラーにする。結果は `GET /instruments/{id}` の `report` で確認できる。
- 保存先は `/data/instruments/<id>/`。元のFLACを保持し、48kHz float WAVへの変換は、その録音が最初に使われたときに行う。
- 失敗しても電子音源は使える。

## SFZの解釈
実物の2ファイルで使われている命令はすべて解釈する:
`sample key lokey hikey pitch_keycenter ampeg_attack lovel hivel lorand hirand loop_mode loop_start loop_end ampeg_release amp_veltrack cutoff fil_type(lpf_2p) width(100=変化なし)`。
ほかに `seq_* offset end volume pan tune transpose resonance pitch_keytrack default_path #define` に対応。`ampeg_decay` は `ampeg_sustain` が100%のとき音に影響しないので受け付ける。左右が別々のゾーン(pan=±100)になっている音源は両方を同時に鳴らす。`#include`、離鍵トリガー、その他のフィルターは未対応として報告する。

元データに関する注意:
- ピアノのF#2強音の録音は、元SFZの設計でF2〜A2の5鍵を受け持つ。
- MuldjordKitの配布物には370録音が入っているが、付属SFZが参照するのは240。残りは使わない。
- MuldjordKitの元SFZにはハットを止める設定が無い。クローズドハットでオープンハットを60msで減衰させる設定は、このアプリで追加した。
- 録音ごとの正規化はしない。MuldjordKitは最大音量の録音が0dBFSに達するため、キット全体を一律-3dBにしている。

## ユーザー音源
`POST /presets` に `{kind:"pack:<元の音源ID>", name, data:{params, seed, dry, pads}}` を保存すると、`user:<プリセットID>` として一覧(カテゴリ `user`)に出て、`load_instrument` で読める。
