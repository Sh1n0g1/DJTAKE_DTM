# クレジット

録音音源はリポジトリに含めず、利用者の環境で配布元から取得する。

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

## 電子音源14種
DJTK17-DTMのための独自合成。録音素材は使っていない。

## 音楽制作講座の楽譜
- 曲: J.S.バッハ 前奏曲 ハ長調 BWV 846(平均律クラヴィーア曲集 第1巻)、第1〜8小節。Public Domain。
- 底本: Franz Kroll 校訂、Bach-Gesellschaft Ausgabe 第14巻、Leipzig, Breitkopf und Härtel, 1866年、Plate B.W. XIV(IMSLP #02206)。版面を見て音を入力した。市販録音、現代の編曲譜、公開MIDIは使っていない。
- ドラム、ベース、リフ、コード練習、終止部は、DJTK17-DTMのための「講座用アレンジ」。

## Bravura (音楽記号の形)
- 作者: Steinberg Media Technologies GmbH / 配布元: https://github.com/steinbergmedia/bravura
- ライセンス: [SIL Open Font License 1.1](https://openfontlicense.org/)
- 使い方: ト音記号・符頭・休符など15記号の輪郭だけを、SVGのパスとして `frontend/src/course/glyphs.ts` に収めた。フォントファイルは含まない。
