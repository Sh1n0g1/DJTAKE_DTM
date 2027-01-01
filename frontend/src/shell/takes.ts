import { type AudioClip, type Project, type TempoMap } from '@engine';
const SR = 48000;
export interface Cut { /** 置く位置(秒) */ at: number; offset: number; length: number }
/** 連続した録音をループごとのテイクに切る。戻り値は素材フレーム。 */
export function cutTakes(total: number, startSec: number, loop: { start: number; end: number } | null, latency: number) {
  const out: Cut[] = [], lat = Math.round(latency * SR);
  if (!loop || startSec >= loop.end - 1e-6) { if (total > lat) out.push({ at: startSec, offset: lat, length: total - lat }); return out; }
  let off = lat, at = startSec;
  while (off < total) { const n = Math.min(Math.round((loop.end - at) * SR), total - off); if (n > 480) out.push({ at, offset: off, length: n }); off += Math.max(1, n); at = loop.start; }
  return out;
}
/** パンチイン。少し前から録った素材から、決めた範囲だけを取り出す。範囲に届いていなければ空 */
export function cutPunch(total: number, startSec: number, p: { start: number; end: number }, latency: number): Cut[] {
  const at = Math.max(startSec, p.start), offset = Math.max(0, Math.round(latency * SR) + Math.round((at - startSec) * SR)), length = Math.min(total - offset, Math.round((p.end - at) * SR));
  return length > 480 ? [{ at, offset, length }] : [];
}
/** ループ録音で、最初に鳴らすテイク。止めた時の短い切れ端は選ばず、最長の半分以上あるもののうち最後のものにする */
export function keepTake(ts: Pick<Cut, 'length'>[]) { const m = Math.max(...ts.map(t => t.length)); for (let i = ts.length - 1; i >= 0; i--) if (ts[i].length * 2 >= m) return i; return 0; }

/** 録音中に前のテイクを聞かないための文書。トラックの [a, b) 秒にあるオーディオクリップを鳴らなくする。範囲の外は残す。元の文書は変えない */
export function muffled(d: Project, tracks: string[], a: number, b: number, tm: TempoMap): Project {
  const clips: Project['clips'] = {};
  for (const [id, c] of Object.entries(d.clips)) {
    if (c.type !== 'audio' || c.muted || !tracks.includes(c.track_id)) { clips[id] = c; continue; }
    const s = tm.toSec(c.start), e = s + c.length * c.stretch / SR; if (e <= a || s >= b) { clips[id] = c; continue; }
    const part = (p: number, q: number): AudioClip => { const f = Math.round((p - s) * SR / c.stretch), n = Math.min(c.length - f, Math.round((q - p) * SR / c.stretch)); return { ...c, start: tm.toTick(p), length: n, offset: c.reverse ? c.offset + c.length - f - n : c.offset + f, fade_in: p > s ? 0 : c.fade_in, fade_out: q < e ? 0 : c.fade_out }; };
    if (s < a) clips[id] = part(s, a); if (e > b) clips[s < a ? id + '~' : id] = part(b, e);
  }
  return { ...d, clips };
}

// ---- テイクの選択 ----
export interface Lane { key: string; name: string; /** 同じテイクから切り出したクリップ。左から順 */ clips: { id: string; c: AudioClip; start: number; end: number }[] }
/** 重なっているクリップを、テイクごとの段に並べる。同じ録音の同じ位置から切ったものは、1つの段にまとめる。重なりの無いクリップは含めない */
export function takeLanes(d: Project, track: string, tm: TempoMap): Lane[] {
  const all = Object.entries(d.clips).filter((x): x is [string, AudioClip] => x[1].type === 'audio' && x[1].track_id === track).map(([id, c]) => { const s = tm.toSec(c.start), e = s + c.length * c.stretch / SR; return { id, c, s, e, start: c.start, end: Math.round(tm.toTick(e)) }; });
  const over = (x: (typeof all)[number], y: (typeof all)[number]) => x !== y && x.s < y.e - .001 && y.s < x.e - .001, lanes = new Map<string, Lane & { s: number }>();
  for (const x of all.sort((p, q) => p.s - q.s)) {
    // 素材の頭が曲のどこにあるか。切っても変わらない
    const o = x.c.reverse ? x.s + (x.c.offset + x.c.length) * x.c.stretch / SR : x.s - x.c.offset * x.c.stretch / SR; let k = `${x.c.media_id}@${Math.round(o * 200)}${x.c.reverse ? 'r' : ''}`;
    for (const n of [-1, 1]) { const q = `${x.c.media_id}@${Math.round(o * 200) + n}${x.c.reverse ? 'r' : ''}`; if (!lanes.has(k) && lanes.has(q)) k = q; }
    while (lanes.get(k)?.clips.some(p => p.start < x.end && x.start < p.end - 1)) k += '+';
    const l = lanes.get(k) ?? { key: k, name: x.c.name, clips: [], s: x.s }; l.clips.push({ id: x.id, c: x.c, start: x.start, end: x.end }); lanes.set(k, l);
  }
  const has = new Set(all.filter(x => all.some(y => over(x, y))).map(x => x.id));
  return [...lanes.values()].filter(l => l.clips.some(p => has.has(p.id)));
}
/** 段の [a, b) を選んだ時に、comp_takes へ渡す範囲とクリップ。クリップが無い所は含めない */
export const compParts = (l: Lane, a: number, b: number) => l.clips.map(p => ({ clip_id: p.id, start: Math.max(a, p.start), end: Math.min(b, p.end) })).filter(p => p.end > p.start);
