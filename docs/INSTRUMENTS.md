# 音源パック (第30章)

定義は `shared/instruments.json`。編集は `shared/gen_instruments.py` で行い、`python shared/gen_instruments.py` で生成する。
発音は `engine/src/pack.ts` の1実装で、ブラウザ再生・書き出し・試聴APIのすべてが使う。

## 音源
| 種類 | ID | 状態 |
|---|---|---|
| 電子音源14種 | `chip.pico` `chip.square` `chip.bubble` `chip.sparkle` `kawaii.bell` `kawaii.pluck` `kawaii.keys` `future.saw` `future.pad` `future.sub` `hyper.lead` `hyper.bass` `hyper.glitch` `drums.pop` | 導入不要。常に使える |
| ピアノ | `piano.upright_kw` (66録音, 強弱2層, 低音ループ) | 導入が必要 (32 MiB) |
| 生ドラム | `drums.muldjord` (19パッド, 777ゾーン, 240録音) | 導入が必要 (157 MiB) |

| 追加の録音音源17種 | `guitar.clean` `guitar.jazz` `guitar.dist` `guitar.nylon` `bass.finger` `bass.pick` `organ.pipe` `organ.rock` `organ.drawbar` `wind.tenor_sax` `wind.clarinet` `wind.recorder` `strings.harp` `mallet.xylophone` `mallet.tubular` `mallet.kalimba` `piano.honky` | 使うときに導入 (合計 約480 MiB、すべてCC0) |

- **追加の録音音源**: 定義に `optional` が付き、起動時の `install-all` では取得しない。音源ブラウザの「公式配布元から導入」か `POST /instruments/{id}/install` で入れる。`range` は音が出る鍵盤の範囲。
- **補正**: パイプオルガンは元の録音が古典調律なので、`retune` の実測値で平均律に直している。ベースは録音の上限(A#2)より上をG3まで伸ばしている。オルガン3種は、弾く強さで音量が変わらないのが初期値(「強弱の幅」で変えられる)。
- **見送り**: FreePatsのウクレレ(7zの圧縮形式が展開ツールで未対応)とアコーディオン(離鍵トリガーなど未対応の命令を使う)。
- **パラメータ**: `GET /instruments/{id}` の `params` に範囲・単位・初期値がある。`macros` は効果の大きい4つで、`params` と同じ名前空間。
- **ダッキングの区別**: `ducking` はテンポ同期の音量変化。実際のキックで下げるときは、トラックに `compressor` を挿して `sidechain` にキックのトラックを指定する。
- **ドライ**: `dry=true` で空間系とダッキングを外す。歪みやビットクラッシュは音色の一部なので残る。
- **シード**: 同じ音源・パラメータ・シード・位置なら同じ結果になる。
- **歪み**は4倍オーバーサンプリング、パルス波とノコギリ波は1/3オクターブごとの帯域制限テーブル。

## 録音音源の導入
```bash
docker compose exec backend python -m app.services.instruments install-all   # 2回目以降は検証して再利用
```
- 個別には `POST /api/v1/instruments/{id}/install`。オフラインでは配布アーカイブを `data/import/` に置き、`{"archive": "ファイル名"}` を渡す。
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
