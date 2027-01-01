/** 解析できない理由。決まった符号は文章にし、文章で来たものはそのまま見せる */
const TEXT: Record<string, string> = {
  too_short: '素材が短すぎます', silence: '無音です', silent: '無音です',
  no_voice: '歌声が見つかりません。1人の歌だけが入った素材で試してください', no_stable_pitch: '安定した音程がありません(打撃音・ノイズなど)', unstable_pitch: '音程が安定していません', no_pitch: '安定した音程がありません(打撃音・ノイズなど)',
  polyphonic: '複数の音が重なっているようです。1人の歌だけが入った素材で試してください', polyphonic_suspected: '複数の音が重なっているようです。1人の歌だけが入った素材で試してください',
};
/** まだ解析していないだけの時は、理由として見せない(vocal_mode.py の pitch) */
const QUIET = new Set(['まだ解析していません', 'not_analyzed']);
export const reasonText = (r: string | null | undefined): string | null => !r || QUIET.has(r) ? null : TEXT[r] ?? r;
/** キーを決められない理由のうち、候補の名前が入るもの(analyze.ts)。訳せるように名前を外へ出す */
export function keyReason(r: string): [string, Record<string, string>] { const m = /^キーの候補\((\S+) (\S+) と (\S+) (\S+)\)の差が小さく/.exec(r); return m ? ['キーの候補({a} と {b})の差が小さく、決められません', { a: `${m[1]} ${m[2]}`, b: `${m[3]} ${m[4]}` }] : [r, {}]; }
