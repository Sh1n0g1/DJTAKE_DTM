import type { Project, TempoPoint, TimeSig } from './types.ts';
export const PPQ = 960;

/** Tick ⇔ 秒 の変換。全レイヤーでこのクラスだけを使う。 */
export class TempoMap {
  private seg: { tick: number; sec: number; spt: number }[] = [];
  constructor(points: TempoPoint[]) {
    const pts = [...points].sort((a, b) => a.tick - b.tick);
    if (!pts.length || pts[0].tick > 0) pts.unshift({ tick: 0, bpm: pts[0]?.bpm ?? 120 });
    let sec = 0, prev = pts[0];
    for (const p of pts) {
      sec += (p.tick - prev.tick) * (60 / prev.bpm / PPQ);
      this.seg.push({ tick: p.tick, sec, spt: 60 / p.bpm / PPQ });
      prev = p;
    }
  }
  private find(key: 'tick' | 'sec', v: number) {
    let lo = 0, hi = this.seg.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.seg[m][key] <= v) lo = m; else hi = m - 1; }
    return this.seg[lo];
  }
  toSec(tick: number) { const s = this.find('tick', tick); return s.sec + (tick - s.tick) * s.spt; }
  toTick(sec: number) { const s = this.find('sec', sec); return s.tick + (sec - s.sec) / s.spt; }
  /** tickより後で、次にテンポが変わるtick */
  nextChange(tick: number) { const i = this.seg.indexOf(this.find('tick', tick)) + 1; return this.seg[i]?.tick ?? Infinity; }
  bpmAt(tick: number) { return 60 / this.find('tick', tick).spt / PPQ; }
}

export interface BarPos { bar: number; beat: number; tick: number; num: number; den: number; barStart: number }
export function barPosition(sigs: TimeSig[], tick: number): BarPos {
  const list = sigs.length ? [...sigs].sort((a, b) => a.tick - b.tick) : [{ tick: 0, num: 4, den: 4 }];
  let bar = 0, cur = list[0];
  for (let i = 1; i < list.length && list[i].tick <= tick; i++) {
    bar += Math.ceil((list[i].tick - cur.tick) / (cur.num * PPQ * 4 / cur.den));
    cur = list[i];
  }
  const beatLen = PPQ * 4 / cur.den, barLen = beatLen * cur.num, rel = Math.max(0, tick - cur.tick);
  const b = Math.floor(rel / barLen), inBar = rel - b * barLen, beat = Math.floor(inBar / beatLen);
  return { bar: bar + b + 1, beat: beat + 1, tick: Math.floor(inBar - beat * beatLen), num: cur.num, den: cur.den, barStart: cur.tick + b * barLen };
}
/** from以降の小節頭を列挙する */
export function* bars(sigs: TimeSig[], from: number, to: number) {
  let t = barPosition(sigs, from).barStart;
  for (let guard = 0; t < to && guard < 100000; guard++) {
    const p = barPosition(sigs, t);
    yield p;
    let next = t + p.num * PPQ * 4 / p.den;
    for (const s of sigs) if (s.tick > t && s.tick < next) next = s.tick;
    t = next;
  }
}
/** "1/8." のような拍指定をTickに変換 */
export function divisionTicks(d: string): number {
  const m = /^(\d+)\/(\d+)([.t]?)$/.exec(d);
  if (!m) return 0;
  const base = PPQ * 4 * +m[1] / +m[2];
  return m[3] === '.' ? base * 1.5 : m[3] === 't' ? base * 2 / 3 : base;
}
export function clipEndTick(c: Project['clips'][string], tm: TempoMap): number {
  if (c.type === 'midi') return c.start + c.length;
  return tm.toTick(tm.toSec(c.start) + c.length * c.stretch / 48000);
}
export function projectEndTick(p: Project): number {
  const tm = new TempoMap(p.tempo_map);
  let e = 0;
  for (const c of Object.values(p.clips)) if (!c.muted) e = Math.max(e, clipEndTick(c, tm));
  return e;
}
