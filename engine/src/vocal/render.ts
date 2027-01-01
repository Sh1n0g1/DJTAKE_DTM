/** 音程エディタの編集を、再生の前に音にする。
 *  有声はTD-PSOLA(声帯の1周期ずつ切り出して並べ直す)。録った波形をそのまま使うので、声の質感と子音が残り、声質(フォルマント)も自然に保たれる。
 *  Phase Vocoderは子音とアタックがにじみ、フォルマントの補正が別に要る。WORLDは大きな変更に強いが、息の成分まで作り直すので、触っただけで音が変わる。単声で数半音の補正が主な用途なので、PSOLAを選んだ。
 *  弱点は、重なった声・強い残響・がなり声(周期を決められない所は無声として元のまま通す)と、1オクターブ近い移動。
 *  無声音は音程を動かさず、声質だけをSTFTのスペクトル包絡で動かす。 */
import { Rand, fft } from '../dsp.ts';
import { freqToMidi } from '../music.ts';
import type { Asset, VocalEdit, VocalNote } from '../types.ts';
import { HOP, smooth, trackVoice, type Progress, type VoiceTrack } from './analyze.ts';

const MIN = 480, XF = 240, STEP = 240; // 音符の最短(10ms) / 継ぎ目(5ms) / 無声の切り出し間隔(5ms)
interface Item { n: VocalNote; s: number; e: number; ts: number; te: number; edited: boolean }
interface Grain { o: number; m: number; hl: number; hr: number; r: number; g: number; v: boolean; own: number }
/** srcとdstの折れ線。範囲の外はそのまま */
interface Warp { s: number[]; d: number[] }

const inert = (n: VocalNote) => !n.curve?.length && !n.shift && (n.vibrato ?? 1) === 1 && !n.drift && !n.formant;
const still = (n: VocalNote) => (n.to_start ?? n.start) === n.start && (n.to_end ?? n.end) === n.end;
/** 音が変わる編集か */
export const isEdited = (n: VocalNote) => !(inert(n) && still(n));

const kept = new WeakMap<Asset, { all: Map<string, Float32Array[]>; past: Set<string>[] }>();

export function renderVocal(asset: Asset, edit: VocalEdit, stretch = 1, progress?: Progress): Asset {
  const notes = edit.bypass ? [] : Object.values(edit.notes).filter(n => n.end > n.start).sort((a, b) => a.start - b.start || a.end - b.end);
  if (!notes.some(isEdited)) return asset;
  const N = asset.length, T = trackVoice(asset, p => progress?.(p * 0.5)), F = T.f0.length, fr = (x: number) => Math.max(0, Math.min(N, Math.round(x * stretch)));
  const items: Item[] = notes.map(n => ({ n, s: fr(n.start), e: fr(n.end), ts: fr(n.to_start ?? n.start), te: fr(n.to_end ?? n.end), edited: !inert(n) })).filter(i => i.e > i.s);
  // 位置を変える時は、文書に無い隣の音符も動かない目印にする
  if (notes.some(n => !still(n))) { const own = [...items]; for (const v of T.notes) if (!own.some(i => i.s < v.end && i.e > v.start)) items.push({ n: { start: v.start, end: v.end, source: v.source }, s: v.start, e: v.end, ts: v.start, te: v.end, edited: false }); items.sort((a, b) => a.s - b.s || a.e - b.e); }
  const { warp, holes, moved } = timing(items, T.kind, N);
  const dm = new Float64Array(F), fm = new Float64Array(F), own = new Float64Array(F), who = new Int32Array(F).fill(-1);
  items.forEach((it, k) => { if (it.edited) contour(it, k, stretch, T, asset.sampleRate, dm, fm, own, who); });
  items.forEach((it, k) => { if (it.edited) { edge(k, Math.ceil(it.s / HOP), 1, it, T, dm, fm, who); edge(k, Math.ceil(it.e / HOP), -1, it, T, dm, fm, who); } });
  // 変わる範囲。離れた範囲は別々に作り、中身が同じなら前の結果を使う
  const spans = [...items.filter(i => i.edited).map(i => [Math.min(i.s, i.ts), Math.max(i.e, i.te)]), ...moved].sort((a, b) => a[0] - b[0]), regions: number[][] = [];
  for (const [a, b] of spans) { const l = regions[regions.length - 1]; if (l && a <= l[1]) l[1] = Math.max(l[1], b); else regions.push([a, b]); }
  return paint(asset, T, regions, warp, holes, dm, fm, own, progress);
}

/** 素材全体の声質だけを動かす(サンプラーのゾーン用)。音程と長さは変わらない */
export function renderFormant(asset: Asset, semitones: number, progress?: Progress): Asset {
  if (!semitones || !asset.length) return asset;
  const T = trackVoice(asset, p => progress?.(p * 0.5)), F = T.f0.length, fm = new Float64Array(F).fill(semitones);
  return paint(asset, T, [[0, asset.length]], { s: [0, asset.length], d: [0, asset.length] }, [], new Float64Array(F), fm, fm, progress);
}

// ---- 位置と長さ ----
function timing(items: Item[], kind: string, N: number) {
  for (let i = 0; i + 1 < items.length; i++) {
    const a = items[i], b = items[i + 1], ea = a.te !== a.e, sb = b.ts !== b.s, gap = b.s - a.e;
    if (gap < MIN) { // くっついた音符は、境目を一緒に動かす
      if (ea && !sb) b.ts = a.te; else if (sb && !ea) a.te = b.ts; else if (ea && sb && b.ts < a.te) a.te = b.ts = Math.round((a.te + b.ts) / 2);
    } else if ((ea || sb) && b.ts - a.te < MIN) {
      if (ea && !sb) b.ts = a.te + MIN; else if (sb && !ea) a.te = b.ts - MIN; else { const c = Math.round((a.te + b.ts) / 2); a.te = c - MIN / 2; b.ts = c + MIN / 2; }
    }
  }
  let s = [0], d = [0]; const holes: number[][] = [], moved: number[][] = [];
  const put = (x: number, y: number) => { if (x >= s[s.length - 1]) { s.push(x); d.push(y); } };
  for (const i of items) { put(i.s, i.ts); put(i.e, i.te); } put(N, N); d[d.length - 1] = N;
  const room = (k: number) => Math.min(s[k] - s[k - 1], MIN / 2);
  for (let k = 1; k < d.length - 1; k++) d[k] = Math.max(d[k], d[k - 1] + room(k));
  for (let k = d.length - 2; k > 0; k--) d[k] = Math.min(d[k], d[k + 1] - room(k + 1));
  const S = [0], D = [0], add = (x: number, y: number) => { S.push(x); D.push(y); };
  for (let k = 1; k < s.length; k++) {
    let a = s[k - 1], b = s[k], p = d[k - 1], q = d[k];
    if (a === p && b === q) { if (b > a) add(b, q); continue; }
    // 長い休みは、動いた音符の近くだけを伸び縮みさせる
    if (b - a > 48000 && (a === p || b === q)) { const mv = Math.max(24000, 4 * Math.max(Math.abs(p - a), Math.abs(q - b))); if (b - a > mv + 4800) { if (a === p) { a = p = b - mv; add(a, p); } else { const c = a + mv; fill(a, c, p, c); moved.push([Math.min(a, p), c]); add(b, q); continue; } } }
    if (b - a < MIN && q - p > b - a + MIN) holes.push([p, q]);
    fill(a, b, p, q); moved.push([Math.min(a, p), Math.max(b, q)]);
  }
  return { warp: { s: S, d: D } as Warp, holes, moved };
  /** 子音は長さを保ち、母音と休みを伸び縮みさせる */
  function fill(a: number, b: number, p: number, q: number) {
    const cut: [number, number][] = []; let w = 0;
    for (let x = a; x < b;) { const t = Math.min(kind.length - 1, Math.round(x / HOP)), c = kind[t]; let u = t; while (u + 1 < kind.length && kind[u + 1] === c) u++; const e = Math.min(b, Math.max(x + 1, Math.ceil((u + 0.5) * HOP))), k = c === 'u' ? 0.1 : c === 'b' ? 0.6 : 1; cut.push([e, k]); w += (e - x) * k; x = e; }
    const k = w ? (q - p - (b - a)) / w : 0;
    if (cut.length > 1 && cut.every(c => 1 + k * c[1] > 0.15)) { let x = a, y = p; for (const [e, c] of cut) { y += (e - x) * (1 + k * c); x = e; add(e, e === b ? q : y); } } else add(b, q);
  }
}
function lookup(x: number, from: number[], to: number[]) {
  const n = from.length - 1; if (x <= from[0]) return to[0] + x - from[0]; if (x >= from[n]) return to[n] + x - from[n];
  let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (from[m] <= x) lo = m; else hi = m; }
  const w = from[hi] - from[lo]; return w > 0 ? to[lo] + (x - from[lo]) * (to[hi] - to[lo]) / w : to[hi];
}

// ---- 音程 ----
function curveAt(c: [number, number][], f: number) {
  if (f <= c[0][0]) return c[0][1]; const z = c[c.length - 1]; if (f >= z[0]) return z[1];
  let lo = 0, hi = c.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m][0] <= f) lo = m; else hi = m; }
  return c[lo][1] + (c[hi][1] - c[lo][1]) * (f - c[lo][0]) / Math.max(1e-9, c[hi][0] - c[lo][0]);
}
/** 音符の中の、枠ごとの音程の変化量(半音)。無声の枠は0のまま */
function contour(it: Item, k: number, stretch: number, T: VoiceTrack, sr: number, dm: Float64Array, fm: Float64Array, own: Float64Array, who: Int32Array) {
  const n = it.n, a = Math.ceil(it.s / HOP), b = Math.min(T.f0.length, Math.ceil(it.e / HOP)), curve = n.curve?.length ? [...n.curve].sort((x, y) => x[0] - y[0]) : null;
  const vib = n.vibrato ?? 1, drift = n.drift ?? 0, shift = n.shift ?? 0, fps = sr / HOP;
  // stretchのかかった素材では、揺れも同じだけ遅くなる
  const like = T.notes.reduce<{ v: number; r: number }>((o, v) => { const l = Math.min(v.end, it.e) - Math.max(v.start, it.s); return l > o.v && v.vibrato ? { v: l, r: v.vibrato.rate_hz } : o; }, { v: 0, r: 5.5 / Math.max(0.6, Math.min(1.6, stretch)) });
  for (let t = a; t < b; t++) { who[t] = k; fm[t] = own[t] = Math.max(-24, Math.min(24, n.formant ?? 0)); }
  for (let t = a; t < b;) {
    if (!T.f0[t]) { t++; continue; }
    let e = t; while (e < b && T.f0[e]) e++;
    const m = new Float64Array(e - t); for (let i = 0; i < m.length; i++) m[i] = freqToMidi(T.f0[t + i]);
    const slow = vib !== 1 || drift ? smooth(m, fps / like.r) : m;
    for (let i = 0; i < m.length; i++) {
      const near = Math.min(1, (Math.min(i, m.length - 1 - i) + 1) / 5), to = curve ? curveAt(curve, (t + i) * HOP / stretch) : m[i] + shift + near * ((vib - 1) * (m[i] - slow[i]) - drift * (slow[i] - n.source));
      dm[t + i] = Math.max(freqToMidi(40), Math.min(freqToMidi(2400), to)) - m[i];
    }
    t = e;
  }
}
/** 声が途切れずに隣へ続く端では、変化を短くつなぐ。隣が編集されていなければ、この音符の中だけで0に戻す */
function edge(k: number, at: number, dir: 1 | -1, it: Item, T: VoiceTrack, dm: Float64Array, fm: Float64Array, who: Int32Array) {
  const f = T.f0; if (at <= 0 || at >= f.length || !f[at] || !f[at - 1]) return;
  const len = Math.max(1, Math.min(4, Math.floor((it.e - it.s) / HOP / 3)));
  if (who[dir > 0 ? at - 1 : at] < 0) {
    const R = [0, 0.25, 0.6, 0.9]; for (let i = 0; i < len; i++) { const t = dir > 0 ? at + i : at - 1 - i; if (who[t] === k) { dm[t] *= R[i]; fm[t] *= R[i]; } }
  } else if (dir < 0) for (const x of [dm, fm]) { // 両方が編集済みなら、境目の前後20msで混ぜる
    const p = Math.max(0, at - 3), q = Math.min(f.length - 1, at + 2); if (!f[p] || !f[q]) continue;
    const a = x[p], b = x[q]; for (let t = p + 1; t < q; t++) x[t] = a + (b - a) * (t - p) / (q - p);
  }
}

// ---- 声の周期 ----
interface Run { a: number; b: number; marks?: Float64Array }
const runs = new WeakMap<VoiceTrack, Run[]>();
function runsOf(T: VoiceTrack) {
  let r = runs.get(T); if (r) return r;
  r = []; const f = T.f0; for (let t = 0; t < f.length;) { if (!f[t]) { t++; continue; } let e = t; while (e < f.length && f[e]) e++; r.push({ a: t, b: e }); t = e; }
  runs.set(T, r); return r;
}
/** 枠の値を、声の続く範囲の中で補間する */
function on(x: Float64Array, run: Run, s: number) { const p = Math.max(run.a, Math.min(run.b - 1, s / HOP)), i = Math.floor(p), u = p - i; return u && i + 1 < run.b ? x[i] * (1 - u) + x[i + 1] * u : x[i]; }
/** 1周期ごとの目印。前の周期と最もよく重なる位置をたどるので、切り出しの位相が揃う */
function marksOf(run: Run, T: VoiceTrack, sr: number): Float64Array {
  if (run.marks) return run.marks;
  const x = T.mono, N = x.length, S = Math.max(0, (run.a - 0.5) * HOP), E = Math.min(N - 1, (run.b - 0.5) * HOP), mid = Math.round(Math.max(S, Math.min(E, (run.a + run.b) / 2 * HOP))), P = sr / on(T.f0, run, mid);
  let m0 = mid, pk = -1; for (let i = Math.max(0, Math.round(mid - P / 2)); i <= Math.min(N - 1, mid + P / 2); i++) if (Math.abs(x[i]) > pk) { pk = Math.abs(x[i]); m0 = i; }
  const go = (dir: 1 | -1) => {
    const out: number[] = []; let m = m0;
    for (let guard = 0; guard < 1e6; guard++) {
      const p = sr / on(T.f0, run, m + dir * sr / on(T.f0, run, m) / 2), c = Math.round(m), g0 = Math.round(p), R = Math.max(3, Math.ceil(p * 0.07)), W = Math.round(p * 0.6), v = new Float64Array(2 * R + 1);
      let b = 0; for (let j = 0; j <= 2 * R; j++) { let s = 0, e = 1e-9; const o = c + dir * (g0 - R + j); for (let i = -W; i <= W; i++) { const u = x[c + i] ?? 0, w = x[o + i] ?? 0; s += u * w; e += u * u + w * w; } v[j] = 2 * s / e; if (v[j] > v[b]) b = j; }
      const q = b > 0 && b < 2 * R ? v[b - 1] - 2 * v[b] + v[b + 1] : 0, g = v[b] > 0.3 && q < 0 ? g0 - R + b + 0.5 * (v[b - 1] - v[b + 1]) / q : p;
      m += dir * g; if (m < S || m > E) break; out.push(m);
    }
    return out;
  };
  return run.marks = Float64Array.from([...go(-1).reverse(), m0, ...go(1)]);
}
function nearest(a: Float64Array, x: number) { let lo = 0, hi = a.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m; else hi = m; } return Math.abs(a[lo] - x) <= Math.abs(a[hi] - x) ? lo : hi; }

// ---- 並べ直し ----
function paint(asset: Asset, T: VoiceTrack, regions: number[][], warp: Warp, holes: number[][], dm: Float64Array, fm: Float64Array, own: Float64Array, progress?: Progress): Asset {
  const out = asset.channels.map(c => c.slice()), N = asset.length; let mem = kept.get(asset); if (!mem) kept.set(asset, mem = { all: new Map(), past: [] });
  const used = new Set<string>();
  regions.forEach(([a, b], i) => {
    a = Math.max(0, a); b = Math.min(N, b); if (b - a < 8) return;
    const p = Math.max(0, Math.floor(a / HOP) - 4), q = Math.ceil(b / HOP) + 4, near = warp.s.flatMap((s, k) => (warp.d[k] >= a && warp.d[k] <= b ? [s, warp.d[k]] : []));
    const key = hash([a, b, ...near, 0.5, ...holes.flat().filter(x => x >= a && x <= b), 0.5, ...dm.subarray(p, q), ...fm.subarray(p, q), ...own.subarray(p, q)]);
    let y = mem.all.get(key); if (!y) mem.all.set(key, y = region(asset, T, a, b, warp, holes, dm, fm, own)); used.add(key);
    const L = b - a, xf = Math.min(XF, L >> 2);
    y.forEach((v, c) => { const o = out[c]; for (let j = 0; j < L; j++) { const g = Math.min(1, a > 0 ? (j + 1) / (xf + 1) : 1, b < N ? (L - j) / (xf + 1) : 1); o[a + j] = g < 1 ? o[a + j] * (1 - g) + v[j] * g : v[j]; } });
    progress?.(0.5 + 0.5 * (i + 1) / regions.length);
  });
  // 直前の数回ぶんだけ残す(同じ素材を使う別のクリップと、Undoのため)
  mem.past.push(used); if (mem.past.length > 4) mem.past.shift(); for (const k of mem.all.keys()) if (!mem.past.some(s => s.has(k))) mem.all.delete(k);
  return { sampleRate: asset.sampleRate, channels: out, length: N };
}
function region(asset: Asset, T: VoiceTrack, A: number, B: number, warp: Warp, holes: number[][], dm: Float64Array, fm: Float64Array, own: Float64Array): Float32Array[] {
  const sr = asset.sampleRate, L = B - A, out = asset.channels.map(() => new Float32Array(L)), all = runsOf(T), inv = (o: number) => lookup(o, warp.d, warp.s), to = (s: number) => lookup(s, warp.s, warp.d);
  const runAt = (s: number) => { let lo = 0, hi = all.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if ((all[m].b - 0.5) * HOP > s) hi = m; else lo = m + 1; } return all[lo]; }; // sを含むか、次に来る声
  const list: Grain[] = [], fAt = (s: number) => own[Math.max(0, Math.min(own.length - 1, Math.round(s / HOP)))], rnd = new Rand(0x51f15e ^ A);
  let o = Math.max(A - STEP * 2, 0), stop = B + STEP * 2, done: Run | null = null;
  while (o < stop) {
    const s = inv(o), run = runAt(s), marks = run && run !== done && (run.b - 0.5) * HOP > s && (run.a - 0.5) * HOP < s + STEP * 2 ? marksOf(run, T, sr) : null;
    if (marks && marks.length > 2 && s < marks[marks.length - 1] && marks[0] < s + STEP * 1.5) {
      // 声の始まり。元の目印に合わせて置く
      let j = 0; if (marks[0] < s) { j = nearest(marks, s); if (!list.length) while (j > 0 && marks[j] > s - 1) j--; else while (j < marks.length - 1 && to(marks[j]) <= o) j++; }
      const pos: number[] = [], last = marks[marks.length - 1]; let p = to(marks[j]);
      if (!list.length && marks[0] < s) stop = Math.max(stop, B + sr / on(T.f0, run, B) * 2);
      for (;;) {
        pos.push(p); if (p > stop) break;
        const per = (x: number) => sr / on(T.f0, run, x) * 2 ** (-on(dm, run, x) / 12); let g = per(inv(p)); g = per(inv(p + g / 2)); if (inv(p + g) > last + 1) break; p += g;
      }
      // 編集範囲の終わりで声が続く時は、元の声の周期に重なるよう、最後の0.1秒で少しずつずらす
      if (last > inv(B) && (run.b - 0.5) * HOP > inv(B) + 1) {
        const k = pos.findIndex(x => x >= B - XF); if (k > 0) { const d = marks[nearest(marks, pos[k])] - pos[k], from = Math.max(pos[0], pos[k] - 0.1 * sr), w = pos[k] - from; if (Math.abs(d) < sr / 40 && w > 0) for (let i = 1; i < pos.length; i++) { const u = Math.max(0, Math.min(1, (pos[i] - from) / w)); pos[i] += d * u * u * (3 - 2 * u); } }
      }
      for (let i = 0; i < pos.length; i++) {
        const s = inv(pos[i]), c = nearest(marks, s), P = sr / on(T.f0, run, marks[c]), l = c > 0 ? marks[c] - marks[c - 1] : P, r = c + 1 < marks.length ? marks[c + 1] - marks[c] : P;
        const f = 2 ** (on(fm, run, s) / 12), gap = pos.length < 2 ? P : i + 1 < pos.length ? pos[i + 1] - pos[i] : pos[i] - pos[i - 1];
        // 周期が詰まる・開くぶんの音量の変化を戻す
        list.push({ o: pos[i], m: marks[c], hl: l / f, hr: r / f, r: f, g: Math.max(0.4, Math.min(2.2, Math.sqrt(f * gap / ((l + r) / 2)))), v: true, own: 0 });
      }
      o = pos[pos.length - 1] + STEP; done = run; continue;
    }
    const k = T.kind[Math.max(0, Math.min(T.kind.length - 1, Math.round(s / HOP)))], slope = (inv(o + STEP) - s) / STEP;
    // 伸ばした息は、同じ切れ端の繰り返しがうなりにならないよう、切り出す位置を散らす
    list.push({ o, m: s + (k === 'b' && Math.abs(slope - 1) > 0.05 ? rnd.bi() * 90 : 0), hl: STEP, hr: STEP, r: 1, g: 1, v: false, own: fAt(s) }); o += STEP;
  }
  for (let i = 0; i + 1 < list.length; i++) { const a = list[i], b = list[i + 1]; if (!a.v || !b.v) a.hr = b.hl = Math.max(1, b.o - a.o); }
  const shifted = new Map<number, Float32Array[]>(), s0 = Math.max(0, Math.floor(list.reduce((m, g) => Math.min(m, g.m), Infinity)) - 4096), s1 = Math.min(asset.length, Math.ceil(list.reduce((m, g) => Math.max(m, g.m), 0)) + 4096);
  for (const g of list) {
    let src = asset.channels, base = 0;
    if (!g.v && g.own) { let q = shifted.get(g.own); if (!q) shifted.set(g.own, q = envelope(asset.channels, s0, s1, 2 ** (g.own / 12), T.kind)); src = q; base = s0; }
    lay(out, src, g, A, base);
  }
  for (const [p, q] of holes) { const f = Math.min(XF * 2, (q - p) / 2); for (let i = Math.max(p, A); i < Math.min(q, B); i++) { const u = Math.min(1, Math.max(0, 1 - (i - p) / f, 1 - (q - i) / f)); for (const c of out) c[i - A] *= u; } }
  return out;
}

// ---- 切り出しと補間 ----
const HALF = 12, RES = 512, KERNEL = new Float64Array(HALF * RES + 2);
for (let i = 0; i <= HALF * RES; i++) { const x = i / RES; KERNEL[i] = (x ? Math.sin(Math.PI * x) / (Math.PI * x) : 1) * (0.5 + 0.5 * Math.cos(Math.PI * x / HALF)); }
const kern = (x: number) => { x = Math.abs(x) * RES; const i = Math.floor(x); return i >= HALF * RES ? 0 : KERNEL[i] + (KERNEL[i + 1] - KERNEL[i]) * (x - i); };
const coef = new Float64Array(HALF * 2);
function lay(out: Float32Array[], src: Float32Array[], g: Grain, A: number, base: number) {
  const L = out[0].length, a = Math.max(A, Math.ceil(g.o - g.hl)), b = Math.min(A + L - 1, Math.floor(g.o + g.hr)); if (b < a) return;
  const same = Math.abs(g.r - 1) < 1e-9, off = g.m - g.o - base, whole = Math.floor(off + 1e-7), fr = off - whole, plain = same && fr < 1e-6, c = Math.min(1, 1 / g.r), H = HALF / c;
  if (same && !plain) { let s = 0; for (let k = 0; k < HALF * 2; k++) s += coef[k] = kern(k - HALF + 1 - fr); for (let k = 0; k < HALF * 2; k++) coef[k] /= s; }
  for (let i = a; i <= b; i++) {
    const u = i - g.o, w = g.g * (0.5 + 0.5 * Math.cos(Math.PI * u / (u < 0 ? g.hl : g.hr)));
    for (let ch = 0; ch < out.length; ch++) {
      const x = src[ch]; let v = 0;
      if (plain) v = x[i + whole] ?? 0;
      else if (same) { const p = i + whole - HALF + 1; if (p >= 0 && p + HALF * 2 <= x.length) for (let k = 0; k < HALF * 2; k++) v += x[p + k] * coef[k]; else for (let k = 0; k < HALF * 2; k++) v += (x[p + k] ?? 0) * coef[k]; }
      else { const p = g.m - base + u * g.r; for (let k = Math.max(0, Math.ceil(p - H)), e = Math.min(x.length - 1, Math.floor(p + H)); k <= e; k++) v += x[k] * kern((k - p) * c) * c; }
      out[ch][i - A] += v * w;
    }
  }
}
/** 無声音の声質。スペクトルの細かい形と位相は残し、なめらかな包絡だけを動かす。声だけの所は使わないので飛ばす */
function envelope(src: Float32Array[], a: number, b: number, r: number, kind: string): Float32Array[] {
  const n = 2048, H = n / 4, L = b - a, out = src.map(() => new Float32Array(L)), re = new Float64Array(n), im = new Float64Array(n), cr = new Float64Array(n), ci = new Float64Array(n), win = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)), Q = 48, l = src[0], rr = src[1] ?? null, half = n / 2, env = new Float64Array(half + 1);
  for (let p = -n + H; p < L; p += H) {
    let need = false; for (let t = Math.max(0, Math.floor((a + p) / HOP)); t <= Math.min(kind.length - 1, Math.ceil((a + p + n) / HOP)) && !need; t++) need = kind[t] !== 'v'; if (!need) continue;
    for (let i = 0; i < n; i++) { const q = a + p + i; re[i] = (l[q] ?? 0) * win[i]; im[i] = rr ? (rr[q] ?? 0) * win[i] : 0; }
    fft(re, im); // 左を実部、右を虚部に入れて一度に変換する。掛ける量は左右で同じ
    for (let k = 0; k < n; k++) { const j = (n - k) % n; cr[k] = 0.5 * Math.log((re[k] ** 2 + im[k] ** 2 + re[j] ** 2 + im[j] ** 2) / 2 + 1e-12); ci[k] = 0; }
    fft(cr, ci); for (let k = 0; k < n; k++) { const q = Math.min(k, n - k); cr[k] = q < Q ? cr[k] / n * (0.5 + 0.5 * Math.cos(Math.PI * q / Q)) : 0; ci[k] = 0; }
    fft(cr, ci); env.set(cr.subarray(0, half + 1));
    let e0 = 1e-20, e1 = 1e-20;
    for (let k = 0; k <= half; k++) {
      const x = Math.min(half, k / r), i = Math.min(half - 1, Math.floor(x)), g = Math.exp(Math.max(-3.5, Math.min(3.5, env[i] + (env[i + 1] - env[i]) * (x - i) - env[k]))), j = (n - k) % n;
      for (const q of j === k ? [k] : [k, j]) { const e = re[q] ** 2 + im[q] ** 2; e0 += e; e1 += e * g * g; re[q] *= g; im[q] *= g; }
    }
    const g = Math.max(0.25, Math.min(4, Math.sqrt(e0 / e1))) / n / 1.5; for (let i = 0; i < n; i++) im[i] = -im[i]; fft(re, im);
    for (let i = Math.max(0, -p); i < n && p + i < L; i++) { out[0][p + i] += re[i] * win[i] * g; if (rr) out[1][p + i] -= im[i] * win[i] * g; }
  }
  return out;
}

/** 数の列の64bitの印(16進16桁) */
export function hash(v: ArrayLike<number>): string {
  const x = new Int32Array(Float64Array.from(v).buffer); let a = 0xdeadbeef ^ x.length, b = 0x41c6ce57 ^ x.length;
  for (let i = 0; i < x.length; i++) { a = Math.imul(a ^ x[i], 2654435761); a ^= a >>> 15; b = Math.imul(b ^ x[i], 1597334677); b ^= b >>> 13; }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
