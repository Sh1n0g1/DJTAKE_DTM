import { barPosition, type Note, type Project } from '@engine';
/** 歌詞を、音符1つ分ずつに分ける。小さい「ゃゅょ」などは前の文字に付け、英数字は単語ごとにする。空白・改行・記号は区切りとして捨てる */
export const morae = (text: string): string[] => text.normalize('NFKC').match(/[ぁ-ゖァ-ヺ][ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]*|ー|[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|\p{L}/gu) ?? [];
export const hasKanji = (text: string) => /\p{Script=Han}/u.test(text);
type Notes = Record<string, Note>;
/** 歌う順の音符。同時に鳴る音は一番高い音だけにする */
export function sung(notes: Notes): string[] {
  const by = new Map<number, string>(); for (const i in notes) { const n = notes[i], k = by.get(n.start); if (!k || notes[k].pitch < n.pitch) by.set(n.start, i); }
  return [...by].sort((a, b) => a[0] - b[0]).map(x => x[1]);
}
/** 歌詞を入れる相手。複数選んでいればその中、1つならそこから後ろ、無ければ全部 */
export function targets(notes: Notes, sel: Set<string>): string[] {
  const all = sung(notes); if (!sel.size) return all; if (sel.size === 1) { const s = notes[[...sel][0]].start; return all.filter(i => notes[i].start >= s); }
  return sung(Object.fromEntries([...sel].map(i => [i, notes[i]])));
}
/** 前の音が終わる前に始まる音の数。歌声合成ソフトは単音しか歌えない */
export function overlaps(notes: Notes): number { let end = -1, n = 0; for (const x of Object.values(notes).sort((a, b) => a.start - b.start)) { if (x.start < end) n++; end = Math.max(end, x.start + x.duration); } return n; }
export interface Section { id: string; name: string; track: string; start: number; end: number; lines: { tick: number; bar: number; text: string }[] }
/** 歌詞のあるクリップを、曲の順に並べる。1行は2小節分。半拍以上の休みは空白、歌詞のない音符は「・」にする */
export function sections(doc: Project): Section[] {
  const out: Section[] = [];
  for (const [id, c] of Object.entries(doc.clips)) {
    if (c.type !== 'midi') continue; const ns = sung(c.notes).map(i => c.notes[i]).filter(n => n.start >= 0 && n.start < c.length); if (!ns.some(n => n.lyric)) continue;
    const bar = (k: number) => barPosition(doc.time_signatures, c.start + k).bar, b0 = bar(0), lines: Section['lines'] = []; let at = -1, end = 0;
    for (const n of ns) {
      const b = bar(n.start), row = Math.floor((b - b0) / 2), w = n.lyric || '・', last = lines.at(-1);
      if (row !== at || !last) lines.push({ tick: c.start + n.start, bar: b, text: w }); else last.text += (n.start - end >= 480 || /[A-Za-z0-9]$/.test(last.text) && /^[A-Za-z0-9]/.test(w) ? ' ' : '') + w;
      at = row; end = n.start + n.duration;
    }
    out.push({ id, name: c.name, track: c.track_id, start: c.start, end: c.start + c.length, lines });
  }
  return out.sort((a, b) => a.start - b.start);
}
export const sheet = (list: Section[]) => list.map(s => `[${s.name}]\n${s.lines.map(l => l.text).join('\n')}`).join('\n\n') + '\n';
