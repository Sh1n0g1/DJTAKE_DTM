/** 歌声の音程の解析。正規化した自己相関で候補を出し、Viterbiで経路を1本選ぶ(1枠ごとに決めるより、オクターブの取り違えが減る)。 */
import { freqToMidi } from '../music.ts';
import type { Asset } from '../types.ts';

export type Progress = (p: number) => void;
export interface VoiceNote { start: number; end: number; source: number; confidence: number; /** 深さは片側の振れ幅 */ vibrato: { rate_hz: number; depth_cents: number } | null; /** ゆっくりした音程のずれの大きさ(片側) */ drift_cents: number }
export interface VoiceAnalysis {
  version: number; sample_rate: number; hop: number; f0: (number | null)[]; confidence: number[]; kind: string; notes: VoiceNote[];
  range: { low: number; high: number } | null; key: { key: string; scale: string; confidence: number } | null; reason: string | null;
}
/** 枠ごとの結果。f0は無声なら0。枠tの中心は t*HOP */
export interface VoiceTrack { f0: Float64Array; conf: Float32Array; kind: string; mono: Float32Array; notes: VoiceNote[] }
export const VOICE_VERSION = 2, HOP = 480;
const FMIN = 55, FMAX = 1400, CAND = 6, VOICED = 0.5;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y), n = b.length; return n ? (n % 2 ? b[n >> 1] : (b[n / 2 - 1] + b[n / 2]) / 2) : 0; };

/** 左右を混ぜる。逆位相で消える時は大きい方だけを使う */
function toMono(a: Asset) {
  const l = a.channels[0], r = a.channels[1]; if (!r) return l;
  const m = new Float32Array(a.length); let el = 0, er = 0, em = 0;
  for (let i = 0; i < m.length; i++) { m[i] = (l[i] + r[i]) / 2; el += l[i] * l[i]; er += r[i] * r[i]; em += m[i] * m[i]; }
  return em < Math.max(el, er) * 0.15 ? (el >= er ? l : r) : m;
}

const cache = new WeakMap<Asset, VoiceTrack>();
/** 同じ素材は計算し直さない(描き出しも同じ結果を使う) */
export function trackVoice(asset: Asset, progress?: Progress): VoiceTrack {
  let t = cache.get(asset); if (!t) cache.set(asset, t = track(asset, progress)); return t;
}

function track(asset: Asset, progress?: Progress): VoiceTrack {
  const mono = toMono(asset), N = asset.length, T = Math.ceil(N / HOP), sr = asset.sampleRate, D = Math.max(1, Math.round(sr / 12000)), lsr = sr / D;
  // 低い標本化周波数で候補を探し、決まった経路だけを元の細かさで測り直す
  const taps = 16 * D + 1, h = new Float64Array(taps); let hs = 0;
  for (let i = 0; i < taps; i++) { const x = i - (taps - 1) / 2, w = 0.5 + 0.5 * Math.cos(2 * Math.PI * x / (taps + 1)); h[i] = w * (x ? Math.sin(Math.PI * x * 0.8 / D) / (Math.PI * x) : 0.8 / D); hs += h[i]; }
  const PAD = 1024, M = Math.ceil(N / D), x = new Float32Array(M + PAD * 2); let dc = 0;
  for (let i = 0; i < N; i++) dc += mono[i]; dc /= Math.max(1, N);
  for (let i = 0; i < M; i++) { let s = 0; const c = i * D - (taps - 1) / 2; for (let k = Math.max(0, -c), e = Math.min(taps, N - c); k < e; k++) s += h[k] * (mono[c + k] - dc); x[i + PAD] = s / hs; }
  const sq = new Float64Array(x.length + 1); for (let i = 0; i < x.length; i++) sq[i + 1] = sq[i] + x[i] * x[i];
  const full = new Float64Array(N + 1); for (let i = 0; i < N; i++) full[i + 1] = full[i] + mono[i] * mono[i];
  const rms = new Float64Array(T), hi = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const a = Math.max(0, t * HOP - 480), b = Math.min(N, t * HOP + 480), e = (full[b] - full[a]) / Math.max(1, b - a); rms[t] = Math.sqrt(e);
    const la = PAD + Math.round(a / D), lb = PAD + Math.round(b / D); hi[t] = e > 1e-12 ? Math.max(0, 1 - (sq[lb] - sq[la]) / Math.max(1, lb - la) / e) : 0;
  }
  const ref = [...rms].sort((a, b) => a - b)[Math.floor(T * 0.95)] || 0, quiet = Math.max(1e-4, ref * 0.006);

  const W = Math.round(0.03 * lsr), lo = Math.max(3, Math.floor(lsr / FMAX)), hiLag = Math.ceil(lsr / FMIN), r = new Float64Array(hiLag + 2);
  const cf = new Float64Array(T * CAND), cs = new Float64Array(T * CAND).fill(-1), best = new Float32Array(T), ptr = new Int8Array(T * CAND), score = new Float64Array(CAND), next = new Float64Array(CAND);
  // 元の細かさでの自己相関
  const WF = Math.round(0.03 * sr), fine = (c: number, g: number) => {
    const p = c - ((WF + g) >> 1); let s = 0, e = 1e-9; for (let i = Math.max(p, 0), z = Math.min(p + WF, N - g); i < z; i++) { const a = mono[i], b = mono[i + g]; s += a * b; e += a * a + b * b; } return 2 * s / e;
  };
  // 候補0は「無声」。コストの考え方はPraatと同じ(短い周期を少し優先、跳ぶほど損)
  for (let t = 0; t < T; t++) {
    const o = t * CAND; cs[o] = VOICED;
    if (rms[t] < quiet) cs[o] = 1.5;
    else {
      const c = PAD + Math.round(t * HOP / D);
      for (let g = lo - 1; g <= hiLag + 1; g++) {
        const p = c - ((W + g) >> 1); let s = 0; for (let i = p, e = p + W; i < e; i++) s += x[i] * x[i + g];
        r[g] = 2 * s / (sq[p + W] - sq[p] + sq[p + W + g] - sq[p + g] + 1e-9);
      }
      for (let g = lo; g <= hiLag; g++) if (r[g] > 0.3 && r[g] >= r[g - 1] && r[g] > r[g + 1]) {
        const a = r[g - 1], b = r[g], d = r[g + 1], q = a - 2 * b + d, dx = q < 0 ? 0.5 * (a - d) / q : 0, f = lsr / (g + dx); let v = Math.min(1, b - 0.25 * (a - d) * dx);
        if (g < 30) { const c0 = Math.round((g + dx) * D); for (let u = c0 - 2; u <= c0 + 2; u++) v = Math.max(v, fine(t * HOP, u)); } // 高い声は、粗い標本では山の高さを低く見積もる
        const s = v - 0.03 * Math.log2(g / lo);
        if (v > best[t]) best[t] = v;
        let w = 1; for (let k = 2; k < CAND; k++) if (cs[o + k] < cs[o + w]) w = k;
        if (s > cs[o + w]) { cs[o + w] = s; cf[o + w] = f; }
      }
      cs[o] += Math.max(0, 0.5 - rms[t] / (ref * 0.03)); // とても小さい音は無声に寄せる
    }
    for (let k = 0; k < CAND; k++) {
      if (cs[o + k] < 0) { next[k] = -1e9; continue; }
      let m = 0, mv = -1e18;
      if (!t) mv = 0; else for (let j = 0; j < CAND; j++) { if (score[j] < -1e8) continue; const fa = cf[o - CAND + j], fb = cf[o + k], v = score[j] - (!fa !== !fb ? 0.14 : fa ? 0.5 * Math.abs(Math.log2(fa / fb)) : 0); if (v > mv) { mv = v; m = j; } }
      next[k] = mv + cs[o + k]; ptr[o + k] = m;
    }
    score.set(next); if (progress && t % 500 === 0) progress(t / T * 0.9);
  }
  const f0 = new Float64Array(T), conf = new Float32Array(T); let k = 0; for (let j = 1; j < CAND; j++) if (score[j] > score[k]) k = j;
  for (let t = T - 1; t >= 0; t--) { f0[t] = cf[t * CAND + k]; k = ptr[t * CAND + k]; }
  // 元の標本化周波数で周期を測り直す
  for (let t = 0; t < T; t++) {
    if (!f0[t]) { conf[t] = 0; continue; }
    const c = t * HOP, g0 = Math.round(sr / f0[t]), at = (g: number) => fine(c, g);
    let g = g0, v = at(g), a = at(g - 1), b = at(g + 1);
    for (let n = 0; n < D + 2 && (a > v || b > v); n++) { if (a > b) { g--; b = v; v = a; a = at(g - 1); } else { g++; a = v; v = b; b = at(g + 1); } }
    const q = a - 2 * v + b; f0[t] = sr / (g + (q < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - b) / q)) : 0)); conf[t] = Math.max(0, Math.min(1, v));
  }
  // 短すぎる有声(3枠以下)と、信頼度の低い枠は使わない
  for (let t = 0; t < T; t++) if (f0[t] && conf[t] < 0.35) f0[t] = 0;
  for (let t = 0; t < T;) { if (!f0[t]) { t++; continue; } let e = t; while (e < T && f0[e]) e++; if (e - t <= 3) for (let i = t; i < e; i++) f0[i] = 0; t = e; }
  // 有声の中の1〜2枠の抜けは、両側が近い高さなら埋める
  for (let t = 1; t < T - 1; t++) if (!f0[t] && f0[t - 1]) { let e = t; while (e < T && !f0[e]) e++; if (e < T && e - t <= 2 && rms[t] > quiet && Math.abs(Math.log2(f0[e] / f0[t - 1])) < 0.12) for (let i = t; i < e; i++) f0[i] = f0[t - 1] * (f0[e] / f0[t - 1]) ** ((i - t + 1) / (e - t + 1)); t = e; }
  // 歌の中心から10半音を超えて離れた、とても小さい音は、息や子音の雑音に出た偶然の周期とみなす
  const sung: [number, number][] = []; for (let t = 0; t < T; t++) if (f0[t]) sung.push([Math.log2(f0[t]) * 12, rms[t]]);
  if (sung.length) {
    sung.sort((a, b) => a[0] - b[0]); const all = sung.reduce((q, v) => q + v[1], 0); let q = 0, mid = 0; for (const [m, w] of sung) { q += w; if (q >= all / 2) { mid = m; break; } }
    for (let t = 0; t < T;) { if (!f0[t]) { t++; continue; } let e = t, lv = 0; const ms: number[] = []; while (e < T && f0[e]) { lv += rms[e]; ms.push(Math.log2(f0[e]) * 12); e++; } if (lv / (e - t) < ref * 0.12 && Math.abs(median(ms) - mid) > 10) for (let i = t; i < e; i++) f0[i] = conf[i] = 0; t = e; }
  }
  // 無声の種類。息は、長く・小さく・高域に偏らない
  const kind: string[] = new Array(T);
  for (let t = 0; t < T;) {
    if (f0[t]) { kind[t++] = 'v'; continue; }
    if (rms[t] < quiet) { kind[t++] = 's'; continue; }
    let e = t, lv = 0, hf = 0; while (e < T && !f0[e] && rms[e] >= quiet) { lv += rms[e]; hf += hi[e]; e++; }
    const n = e - t, b = n >= 12 && lv / n < ref * 0.25 && hf / n < 0.85; for (; t < e; t++) kind[t] = b ? 'b' : 'u';
  }
  const v: VoiceTrack = { f0, conf, kind: kind.join(''), mono, notes: [] }; v.notes = split(v, N, sr); progress?.(1); return v;
}

/** 音符に分ける。階段で近似し、動いている所(しゃくり・ビブラートの途中)は軽く数える */
function split(v: VoiceTrack, N: number, sr: number): VoiceNote[] {
  const T = v.f0.length, m = new Float64Array(T), out: VoiceNote[] = [], fps = sr / HOP;
  for (let t = 0; t < T; t++) m[t] = v.f0[t] ? freqToMidi(v.f0[t]) : 0;
  for (let a = 0; a < T;) {
    if (!v.f0[a]) { a++; continue; }
    let b = a; while (b < T && v.f0[b]) b++;
    const n = b - a, y = new Float64Array(n), w = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = median([m[a + Math.max(0, i - 1)], m[a + i], m[a + Math.min(n - 1, i + 1)]]);
    for (let i = 0; i < n; i++) { const p = Math.max(0, i - 2), q = Math.min(n - 1, i + 2), d = (y[q] - y[p]) / Math.max(1, q - p) * fps; w[i] = v.conf[a + i] / (1 + (d / 12) ** 2); }
    let cuts = steps(y, w);
    // 平らな所の無い短い区間(しゃくり・フォール)と、なだらかな変化は、隣とまとめる
    for (let again = true; again && cuts.length > 2;) {
      again = false;
      for (let i = 0; i < cuts.length - 1; i++) {
        const s = cuts[i], e = cuts[i + 1], len = e - s; let flat = 0, run = 0; for (let k = s + 2; k < e; k++) { run = Math.abs(y[k] - y[k - 2]) < 0.3 ? run + 1 : 0; flat = Math.max(flat, run); }
        if (len < 7 || (len < 20 && flat < 4)) {
          const mid = (p: number, q: number) => median([...y.subarray(p, q)]), c = mid(s, e), L = i > 0 ? Math.abs(mid(cuts[i - 1], s) - c) : Infinity, R = i < cuts.length - 2 ? Math.abs(mid(e, cuts[i + 2]) - c) : Infinity;
          cuts.splice(i > 0 && L <= R ? i : i + 1, 1); if (cuts.length > 1) { again = true; break; }
        }
      }
      if (!again) for (let i = 1; i < cuts.length - 1; i++) {
        const c = cuts[i], p = median([...y.subarray(Math.max(cuts[i - 1], c - 25), Math.max(cuts[i - 1] + 1, c - 3))]), q = median([...y.subarray(Math.min(cuts[i + 1] - 1, c + 3), Math.min(cuts[i + 1], c + 25))]);
        if (Math.abs(p - q) < 0.55) { cuts.splice(i, 1); again = true; break; }
      }
    }
    for (let i = 0; i < cuts.length - 1; i++) {
      const s = cuts[i], e = cuts[i + 1]; if (e - s < 5) continue;
      out.push(describe(m.subarray(a + s, a + e), v.conf.subarray(a + s, a + e), fps, Math.max(0, Math.round((a + s - 0.5) * HOP)), Math.min(N, Math.round((a + e - 0.5) * HOP))));
    }
    a = b;
  }
  return out;
}
/** 高さの段(0.2半音きざみ)を選ぶViterbi。段が変わるたびに一定の損 */
function steps(y: Float64Array, w: Float64Array): number[] {
  const n = y.length, lo = Math.min(...y), S = Math.floor((Math.max(...y) - lo) / 0.2) + 1, P = 4, c = new Float64Array(S), from = new Int32Array(n * S);
  for (let i = 0; i < n; i++) {
    let b = 0; for (let s = 1; s < S; s++) if (c[s] < c[b]) b = s;
    const base = c[b] + P;
    for (let s = 0; s < S; s++) { let j = s; if (i && base < c[s]) { j = b; c[s] = base; } from[i * S + s] = j; c[s] += w[i] * Math.min(4, Math.max(0, Math.abs(y[i] - lo - s * 0.2) - 0.25)); }
  }
  let s = 0; for (let k = 1; k < S; k++) if (c[k] < c[s]) s = k;
  const cuts = [n]; for (let i = n - 1; i > 0; i--) { const j = from[i * S + s]; if (j !== s) { cuts.push(i); s = j; } }
  cuts.push(0); return cuts.reverse();
}
/** 傾き+正弦波を当てはめ、3.5〜9Hzで最も合うものを返す。r2は、傾きを除いた揺れのうち説明できた割合 */
function wave(y: Float64Array, fps: number) {
  const n = y.length; let best = { rate: 0, depth: 0, r2: 0 }; const c = (n - 1) / 2; let my = 0, st = 0, sty = 0;
  for (let i = 0; i < n; i++) my += y[i] / n; for (let i = 0; i < n; i++) { st += (i - c) ** 2; sty += (i - c) * y[i]; }
  const z = Float64Array.from(y, (v, i) => v - my - sty / st * (i - c)); let e = 1e-12; for (const v of z) e += v * v;
  for (let f = 3.5; f <= 9; f += 0.1) {
    let cc = 0, ss = 0, cs = 0, yc = 0, ys = 0; for (let i = 0; i < n; i++) { const p = 2 * Math.PI * f * i / fps, a = Math.cos(p), b = Math.sin(p); cc += a * a; ss += b * b; cs += a * b; yc += z[i] * a; ys += z[i] * b; }
    const d = cc * ss - cs * cs, A = (yc * ss - ys * cs) / d, B = (ys * cc - yc * cs) / d, r2 = (A * yc + B * ys) / e; if (r2 > best.r2) best = { rate: f, depth: Math.hypot(A, B), r2 };
  }
  return best;
}
/** 音程の曲線を、周期2つぶんの窓でならす。端は片側だけの窓になるので、傾きも一緒に当てはめる */
export function smooth(y: ArrayLike<number>, half: number): Float64Array {
  const n = y.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let w0 = 0, w1 = 0, w2 = 0, y0 = 0, y1 = 0;
    for (let j = Math.max(0, Math.ceil(i - half)); j <= Math.min(n - 1, i + half); j++) { const u = j - i, w = 0.5 + 0.5 * Math.cos(Math.PI * u / (half + 1e-9)); w0 += w; w1 += w * u; w2 += w * u * u; y0 += w * y[j]; y1 += w * u * y[j]; }
    const d = w0 * w2 - w1 * w1; out[i] = d > 1e-6 ? (y0 * w2 - y1 * w1) / d : y0 / w0;
  }
  return out;
}
function describe(y: Float64Array, conf: Float32Array, fps: number, start: number, end: number): VoiceNote {
  const n = y.length, cut = Math.min(8, Math.floor(n * 0.2)), core = y.subarray(cut, n - cut), found: { rate: number; depth: number }[] = []; let total = 0;
  const W = 45; if (core.length >= 30) for (let p = 0; ; p += 15) { const e = Math.min(core.length, p + W), q = Math.max(0, e - W), f = wave(core.subarray(q, e), fps); total++; if (f.depth >= 0.12 && f.r2 > 0.55) found.push(f); if (e === core.length) break; }
  const vib = found.length && found.length >= total * 0.3 ? { rate_hz: Number(median(found.map(f => f.rate)).toFixed(2)), depth_cents: Number((median(found.map(f => f.depth)) * 100).toFixed(1)) } : null;
  const slow = core.length >= 12 ? smooth(core, fps / (vib?.rate_hz ?? 5.5)) : core; let source = median([...slow]);
  if (!Number.isFinite(source)) source = median([...y]);
  const trim = vib && slow.length > 50 ? 15 : 0; // 端では、ビブラートが途中で切れてならしきれない
  const dev = [...slow.subarray(trim, slow.length - trim)].map(v => Math.abs(v - source)).sort((a, b) => a - b); let c = 0; for (const v of conf) c += v / n;
  return { start, end, source: Number(source.toFixed(3)), confidence: Number(c.toFixed(3)), vibrato: vib, drift_cents: Number(((dev[Math.floor(dev.length * 0.95)] ?? 0) * 100).toFixed(1)) };
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function guessKey(notes: VoiceNote[], sr: number): { key: VoiceAnalysis['key']; reason: string | null } {
  // 全体が少しずれて歌われていても数えられるよう、音程のずれの平均を引く
  let c = 0, s = 0; for (const n of notes) { const w = n.end - n.start, p = 2 * Math.PI * n.source; c += w * Math.cos(p); s += w * Math.sin(p); }
  const tune = Math.atan2(s, c) / (2 * Math.PI), pc = new Array(12).fill(0); let sec = 0;
  for (const n of notes) { const d = (n.end - n.start) / sr; sec += d; pc[((Math.round(n.source - tune) % 12) + 12) % 12] += Math.min(d, 1.5); }
  const used = pc.filter(v => v > 0.05 * Math.max(...pc)).length;
  if (notes.length < 6 || sec < 2 || used < 4) return { key: null, reason: 'キーを決めるには、音の種類か長さが足りません' };
  const corr = (p: number[], k: number) => { const mx = pc.reduce((a, b) => a + b) / 12, my = p.reduce((a, b) => a + b) / 12; let xy = 0, xx = 0, yy = 0; for (let i = 0; i < 12; i++) { const a = pc[(i + k) % 12] - mx, b = p[i] - my; xy += a * b; xx += a * a; yy += b * b; } return xy / Math.sqrt(xx * yy + 1e-12); };
  const all = [...Array(24).keys()].map(i => ({ k: i % 12, scale: i < 12 ? 'major' : 'minor', r: corr(i < 12 ? MAJOR : MINOR, i % 12) })).sort((a, b) => b.r - a.r), [a, b] = all;
  if (a.r < 0.6 || a.r - b.r < 0.03) return { key: null, reason: `キーの候補(${NAMES[a.k]} ${a.scale} と ${NAMES[b.k]} ${b.scale})の差が小さく、決められません` };
  return { key: { key: NAMES[a.k], scale: a.scale, confidence: Number(Math.min(1, Math.max(0, (a.r - 0.5) * 1.2 + (a.r - b.r) * 2)).toFixed(3)) }, reason: null };
}

export function analyzeVoice(asset: Asset, progress?: Progress): VoiceAnalysis {
  const v = trackVoice(asset, progress), sure = v.notes.filter(n => n.confidence >= 0.6), g = sure.length ? guessKey(sure, asset.sampleRate) : { key: null, reason: '音程のある声が見つかりません' };
  return {
    version: VOICE_VERSION, sample_rate: asset.sampleRate, hop: HOP, f0: Array.from(v.f0, f => (f ? Number(f.toFixed(3)) : null)), confidence: Array.from(v.conf, c => Number(c.toFixed(3))), kind: v.kind, notes: v.notes.map(n => ({ ...n })),
    range: sure.length ? { low: Math.min(...sure.map(n => n.source)), high: Math.max(...sure.map(n => n.source)) } : null, key: g.key, reason: g.reason,
  };
}
