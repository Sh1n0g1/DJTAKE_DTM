/** 引数の多いボーカル用エフェクトの、項目の並べ方と選択肢の名前 */
import { spec, withDefaults, type Params } from '@engine';
export const NOTE_KEYS = Array.from({ length: 12 }, (_, i) => `note_${i}`);
export interface Group { /** 声の番号。声ごとの項目だけに付く */ voice?: number; keys: string[]; /** 12音の選択を出す */ notes?: boolean }
export const GROUPED = ['vocal_tune', 'harmony', 'vocoder'];
/** いまの設定で意味のある項目だけを、まとまりごとに返す。shown に入れた項目(オートメーションがあるものなど)は必ず出す */
export function groupsOf(type: string, params: Params, shown: string[] = []): Group[] {
  const defs = spec.effects[type].params, p = withDefaults(defs, params), custom = p.scale === 'custom', hide = new Set(NOTE_KEYS);
  if (custom) hide.add('key');
  if (type === 'vocal_tune') { if (p.mode !== 'midi') hide.add('midi'); if (p.mode !== 'robot') hide.add('robot_note'); if (p.mode === 'midi' || p.mode === 'robot') for (const k of ['key', 'scale']) hide.add(k); }
  if (type === 'harmony' && ![1, 2, 3, 4].some(n => p[`v${n}_on`] && p[`v${n}_interval`] === 'midi')) hide.add('midi');
  if (type === 'vocoder') { if (p.source !== 'midi') hide.add('midi'); if (p.source !== 'fixed') hide.add('note'); }
  for (const k of shown) hide.delete(k);
  const keys = Object.keys(defs).filter(k => !hide.has(k)), notes = custom && !hide.has('scale'), main = keys.filter(k => !/^v\d_/.test(k)), out: Group[] = [{ keys: main, notes }];
  if (type === 'harmony') for (const n of [1, 2, 3, 4]) out.push({ voice: n, keys: keys.filter(k => k.startsWith(`v${n}_`) && k !== `v${n}_on` && (p[`v${n}_on`] || shown.includes(k))) });
  return out;
}
/** 選択肢の名前(日本語をキーに翻訳する)。無いものは、そのまま見せる */
export const OPTIONS: Record<string, string> = {
  project: '曲の設定', custom: '自分で選ぶ', chromatic: '全部の音', major: 'メジャー', minor: 'マイナー', harmonic_minor: 'ハーモニックマイナー', dorian: 'ドリアン', mixolydian: 'ミクソリディアン', lydian: 'リディアン', phrygian: 'フリジアン', major_pentatonic: 'メジャーペンタ', minor_pentatonic: 'マイナーペンタ',
  natural: '自然', smooth: 'なめらか', hard: 'はっきり', robot: 'ロボット', midi: 'MIDIの音', low_latency: '低遅延', balanced: '標準', high: '高音質',
  soft_clip: 'ソフト', hard_clip: 'ハード', overdrive: 'オーバードライブ', tube: '真空管', wavefold: '折り返し', digital: 'デジタル', unison: '同じ高さ', octave_up: 'オクターブ上', octave_down: 'オクターブ下', third_up: '3度上', third_down: '3度下', fifth_up: '5度上', fifth_down: '5度下',
  saw: 'ノコギリ波', square: '矩形波', supersaw: 'スーパーソー', noise: 'ノイズ', talkbox: 'トークボックス', voice: '声の高さ', fixed: '固定', single: '単音', octaves: 'オクターブ', fifth: '5度', project_triad: '曲の和音', telephone: '電話', megaphone: '拡声器', radio: 'ラジオ', broken: '壊れた音', drop: '下がる', rise: '上がる',
  all: '全部', offbeat: '裏拍', gallop: 'ギャロップ', tresillo: 'トレシーロ', dotted: '付点', build: 'だんだん細かく', hold: '止めるまで', off: 'オフ',
};
/** 同じ言葉でも、項目によって意味が違うもの */
export const optionName = (key: string, o: string) => /_interval$/.test(key) && o === 'custom' ? '移調で決める' : key === 'chord' && (o === 'major' || o === 'minor') ? OPTIONS[o] + 'コード' : OPTIONS[o] ?? o;
