# クレジット

録音音源はリポジトリに含めず、利用者の環境で配布元から取得する。例外は、同梱している「練習用の歌2本」。

## MuldjordKit (FreePats版, 2020-10-18)
- 録音・制作: Lars Muldjord / FreePats版の編集: roberto@zenvoid.org
- 配布元: https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html
- ライセンス: [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)
- 加えた変更: 44.1kHz/24bitから48kHz/32bit floatへの変換、鍵盤割り当てのGM配列への変更、クローズドハットでオープンハットを減衰させる設定の追加。再生時にキット全体を-3dB。個別の音量正規化はしていない。

このキットを使った録音を配布・公開するときは、上のクレジットを添えてください。

## Upright Piano KW (FreePats, 2022-02-21)
- 録音: Gonzalo, Roberto / 編集: Roberto
- 配布元: https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html
- ライセンス: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (表示義務なし)
- 加えた変更: 44.1kHz/24bitから48kHz/32bit floatへの変換。

## 追加の録音音源17種 (FreePats)
すべて [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (表示義務なし)。配布元は https://freepats.zenvoid.org/ 。作者・版・加えた変更は `shared/instruments.json` の `license` と `manifest` に記録している。
- エレキギター(クリーン/ジャズ/歪み): FSBS Electric Guitar / クラシックギター: roberto@zenvoid.org / エレキベース(指弾き/ピック): Andrea Biasior
- パイプオルガン: Aeolusから録音, roberto@zenvoid.org / ドローバーオルガン: setBfreeから録音, roberto@zenvoid.org / ロックオルガン: setBfreeから録音, Strix SoundFont Team
- テナーサックス・ハープ・シロフォン・チューブラーベル: Versilian Studios LLC (VCSL) / クラリネット: Tyler Dence, Kaili Dence / リコーダー: Eugene Vlaskin
- カリンバ: Xavimart, Gonzalo, Roberto / ホンキートンクピアノ: Piotr Barcz

## ストリングス5種 (VSCO 2 Community Edition 1.1.0)
- 録音: Sam Gossner, Simon Dalzell / 編集: Elan Hickler (Soundemote) / 制作: Versilian Studios LLC
- 配布元: https://versilian-studios.com/vsco-community/ と https://github.com/sgossner/VSCO-2-CE (SFZブランチ、コミット 6dd651d)
- ライセンス: [CC0 1.0](https://github.com/sgossner/VSCO-2-CE/blob/6dd651d55dde97fd4028699be9d4481f26917891/LICENSE) (表示義務なし)。配布元は、録音そのものを売らないことと、クレジットの記載を「お願い」している。
- 加えた変更: 48kHz/32bit floatへの変換、持続音のループと頭出しの追加、鍵盤ごとの音量のばらつきの補正、独奏バイオリンの音程の補正、チェロ合奏とバイオリン合奏を鍵盤で分けて1つにまとめたこと。

## ダン・チャイン (VCSL)
- 制作: Versilian Studios LLC (Versilian Community Sample Library)
- 配布元: https://github.com/sgossner/VCSL (コミット 7f9e4b5、`Chordophones/Zithers/Dan Tranh`)
- ライセンス: [CC0 1.0](https://github.com/sgossner/VCSL/blob/7f9e4b50cf48d03092cbcb8091c77bc67cd81409/LICENSE) (表示義務なし)
- 加えた変更: 48kHz/32bit floatへの変換、鍵盤と強さの割り当ての追加、音程の補正、頭の無音の切り詰め、音量のばらつきと強弱の差の縮小、録音の範囲の外への引き伸ばし。

## 管楽器・コントラバス・ウッドベース・ティンパニ (VSCO 2 Community Edition 1.1.0)
フルート、オーボエ、ファゴット、トランペット、トロンボーン、ホルン、チューバ、コントラバス、ウッドベース、ティンパニ。作者・配布元・ライセンス(CC0 1.0)は上のストリングスと同じ。
- 加えた変更: 48kHz/32bit floatへの変換、鍵盤と強さの割り当ての作り直し、管楽器とコントラバスのループと頭出しの追加、音程と音量の補正。

## マリンバ・グロッケン・ビブラフォン・パーカッション (VCSL)
作者・配布元・ライセンス(CC0 1.0)は上のダン・チャインと同じ。
- 加えた変更: 48kHz/32bit floatへの変換、鍵盤・強さ・パッドの割り当ての追加、音程と音量の補正、頭の無音の切り詰め。

## 尺八 (CC BY 4.0、表記が必要)
- 演奏・録音の公開: Bruno Deschênes「Daiwa gaku」
- 配布元: https://zenodo.org/records/7902879 (DOI 10.5281/zenodo.7902879)
- ライセンス: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。この音源を使った曲を公開する時は、上の名前・配布元・ライセンスと、切り出して加工したことを表記する。
- 加えた変更: 演奏から伸ばしている10音を切り出し、片側の録音だけを使ってモノラル化。48kHz/32bit floatへの変換、鍵盤の割り当てとループの追加、音程と音量の補正、録音の無い高さの補完。

## チェンバロ・ハーモニカ (VCSL)
作者・配布元・ライセンス(CC0 1.0)は上のダン・チャインと同じ。チェンバロは `Harpsichord, French`、ハーモニカは `Harmonica-Hohner-Super64`。
- 加えた変更: 48kHz/32bit floatへの変換、鍵盤の割り当ての追加、ハーモニカのループの追加、音程と音量の補正。

## アコーディオン・オカリナ (FreePats)
- アコーディオン: 録音 Jeff Stauffer / 編集 michael02022 / 配布元 https://github.com/freepats/button-accordion-HN (2024-03-29)
- オカリナ: 演奏 Xavimart / 録音 Xavimart, Gonzalo, Roberto / 配布元 https://freepats.zenvoid.org/Wind/ocarina.html (2024-10-02)
- ライセンス: どちらも [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (表示義務なし)
- 加えた変更: 48kHz/32bit floatへの変換、割り当ての作り直し、ループの継ぎ目の重ね合わせ、音程と音量の補正。

## バンジョー・スチールドラム・アコギ・男声合唱 (sfzinstruments)
- バンジョー(6弦のギターバンジョー): itsclipping / https://github.com/sfzinstruments/ganjo (コミット ccff5cd) / CC0 1.0
- スチールドラム: jlearman / https://github.com/sfzinstruments/jlearman.SteelDrum (コミット dc15a36) / [Unlicense](https://unlicense.org/) (表示義務なし)
- アコギ: Karoryfer Samples (演奏 D. Smolken)「Shinyguitar」/ https://github.com/sfzinstruments/karoryfer.shinyguitar (コミット 57243cc) / CC0 1.0
- 男声合唱: Karoryfer Samples「Hadzi-Fia」の母音「a」/ https://github.com/sfzinstruments/legato_vocal_tutorial (コミット fac6461) / CC0 1.0
- 加えた変更: 48kHz/32bit floatへの変換、使う録音の選別、割り当ての作り直し、音程と音量の補正。男声は、1人の録音を高さの違う2本ずつ左右に重ね、ループを追加した。

## 練習用の歌2本 (CC BY 4.0、表記が必要)
- 録音: Julia Wilkins, Prem Seetharaman, Alison Wahl, Bryan Pardo「VocalSet: A Singing Voice Dataset (1.2)」(2018)
- 配布元: https://zenodo.org/records/1442513 (DOI 10.5281/zenodo.1442513)。ファイルは複製 https://huggingface.co/datasets/Bill13579/vocalset-mirror から取得した。
- ライセンス: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。この歌を使った曲を公開する時は、上の名前・配布元・ライセンスと、切り出したことを表記する。
- 使った録音: `f5_row_straight.wav`(女声 `voice_female`、0.50〜8.90秒)、`m1_row_straight.wav`(男声 `voice_male`、0.12〜7.50秒)
- 曲: 「Row, Row, Row Your Boat」の前半。19世紀のアメリカの歌で、Public Domain。
- 加えた変更: 冒頭の2フレーズの切り出し、44.1kHzから48kHzへの変換、全体の音量の調整(女声 +24.1dB、男声 +19.3dB)、16bit FLACへの変換。音程・音色・雑音は加工していない。

## 電子音源16種
DJTK17-DTMのための独自合成。録音素材は使っていない。

## 音楽制作講座の楽譜
- 曲: J.S.バッハ 前奏曲 ハ長調 BWV 846(平均律クラヴィーア曲集 第1巻)、第1〜8小節。Public Domain。
- 底本: Franz Kroll 校訂、Bach-Gesellschaft Ausgabe 第14巻、Leipzig, Breitkopf und Härtel, 1866年、Plate B.W. XIV(IMSLP #02206)。版面を見て音を入力した。市販録音、現代の編曲譜、公開MIDIは使っていない。
- ドラム、ベース、リフ、コード練習、終止部は、DJTK17-DTMのための「講座用アレンジ」。

## ログイン前のページ
- Space Grotesk (The Space Grotesk Project Authors) と Noto Sans JP (Adobe): [SIL Open Font License 1.1](https://openfontlicense.org/)。使う文字だけに絞ったものを `frontend/src/landing/fonts/` に置き、ライセンスの全文も同じ場所に収めた。動画の文字用に、絞っていない可変フォントを `backend/fonts/` に同梱している(ライセンスの全文も同じ場所)。
- アイコン: [Lucide](https://lucide.dev/) (ISC License、一部はFeather由来のMIT License)。使う12個の輪郭だけを `frontend/src/landing/visuals.tsx` に写した。
- 画面写真の曲は `examples/kawaii_future_bass.py` で作ったデモ曲、歌詞は撮影用に書いたもの。

## Bravura (音楽記号の形)
- 作者: Steinberg Media Technologies GmbH / 配布元: https://github.com/steinbergmedia/bravura
- ライセンス: [SIL Open Font License 1.1](https://openfontlicense.org/)
- 使い方: ト音記号・符頭・休符など15記号の輪郭だけを、SVGのパスとして `frontend/src/course/glyphs.ts` に収めた。フォントファイルは含まない。
