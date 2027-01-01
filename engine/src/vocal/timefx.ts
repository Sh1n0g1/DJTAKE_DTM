import { Fx, type Buf, type FxContext } from '../fxbase.ts';
import { divisionTicks } from '../time.ts';
import { Grid, Synced, Tape, clamp, ease, fin, rnd } from './tape.ts';

/** 拍1つの長さ(サンプル)。遅すぎるテンポでメモリを使いすぎないよう、12秒で止める */
const samples = (ticks: number, c: FxContext, sr: number) => Math.min(sr * 12, ticks / c.ticksPerSample);

/**
 * 升目ごとに、直前の1升ぶんを逆から鳴らす。
 * 未来の音は読めないので、逆再生は1升遅れて聞こえる。遅延としては報告しない(原音と同じ升目に乗るため)。
 * 再生を始めた最初の1升は、逆にする音がまだ無いので無音になる。
 */
class Reverse extends Synced {
  p: any; g = new Grid(); rd = -1; old = -1; x = 0; xn = 1;
  set(p: any) { this.p = p; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const T = this.tape, len = divisionTicks(this.p.sync), N = samples(len, c, this.sr), fade = Math.round(Math.min(this.p.fade * this.sr / 1000, N / 2));
    this.sync(c, n); T.need(2 * N + fade + 256);
    for (let i = 0; i < n; i++) {
      const a = fin(L[i]), b = fin(R[i]); T.push(a, b);
      if (c.playing && this.g.step(c.tick + i * c.ticksPerSample, len, c.ticksPerSample, this.jump && !i)) { this.old = this.rd; this.x = this.xn = fade; this.rd = T.w - 2 - 2 * this.g.s; }
      const w = this.blend(c.playing);
      if (!w) { this.out(L, R, i, a, b); this.rd = -1; continue; }
      let u = T.get(T.l, this.rd), v = T.get(T.r, this.rd);
      if (this.x > 0) { const k = ease(this.x-- / (this.xn + 1)); u += (T.get(T.l, this.old) - u) * k; v += (T.get(T.r, this.old) - v) * k; this.old--; }
      this.rd--; this.out(L, R, i, a + (u - a) * w, b + (v - b) * w);
    }
  }
}

/** 窓の頭の断片をくり返す。1回目は生の音がそのまま鳴り、2回目から録った断片になる */
class Stutter extends Synced {
  p: any; win = new Grid(); slot = new Grid(); /** hold で持っている断片の頭と長さ。-1=なし */ hf = -1; hn = 0; rep = 0; ice = false; rk = NaN; rate = 1;
  set(p: any) { this.p = p; }
  private drop() { if (this.ice) this.tape.forget(); this.ice = false; this.hf = -1; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const p = this.p, T = this.tape, tps = c.ticksPerSample, on = p.on >= 0.5 && c.playing, k = p.at_end ? c.clip : undefined, hold = p.window === 'hold';
    const sl = divisionTicks(p.rate), N = samples(sl, c, this.sr), wl = hold ? 0 : divisionTicks(p.window), W = hold ? N : samples(wl, c, this.sr);
    const tail = k ? Math.round(Math.min(k.back(divisionTicks(p.length)), k.len, this.sr * 12)) : 0, open = N * p.gate, fd = Math.min(this.sr * 0.002, open / 3);
    this.sync(c, n); T.need(Math.max(W, tail) + 2 * N + 256); if (this.jump || !hold || k || !on) this.drop();
    for (let i = 0; i < n; i++) {
      const a = fin(L[i]), b = fin(R[i]); if (!this.ice) T.push(a, b);
      let f = -1, r = 0, s = 0, M = N, act = on;
      if (k) { // クリップの終わり: 終わりの区間の頭から数える
        const q = tail - (k.left - i), h = hold ? 0 : Math.ceil(Math.floor((q + 1e-4) / W) * W - 1e-4), z = q - h;
        act = on && q >= 0 && q < tail; r = Math.floor((z + 1e-4) / N); s = z - Math.ceil(r * N - 1e-4); f = q >= 0 ? T.w - 1 - z : -1;
      } else if (c.playing) {
        const t = c.tick + i * tps, j = this.jump && !i, ns = this.slot.step(t, sl, tps, j); s = this.slot.s;
        if (hold) {
          if (ns && this.hf >= 0) this.rep++;
          if (on && this.hf < 0 && T.w - 1 - s >= T.cut) { this.hf = T.w - 1 - s; this.hn = N; this.rep = 0; }
          if (this.hf >= 0) { f = this.hf; r = this.rep; M = this.hn; if (T.w > f + M + 8) this.ice = true; } // 断片を録り終えたら書くのをやめて、上書きを防ぐ
        } else { this.win.step(t, wl, tps, j); r = this.slot.idx - Math.round(this.win.idx * wl / sl); f = T.w - 1 - this.win.s; }
      }
      if (f < T.cut) { act = false; this.snap(); } // 窓の頭を聞いていない(途中から再生した)時は、次の窓まで素通し
      const w = this.blend(act);
      if (!w) { this.out(L, R, i, a, b); continue; }
      let u = 0, v = 0, g = ease(Math.min((s + 1) / fd, (open - s) / fd));
      if (g > 0 && f >= T.from) {
        const st = clamp(r * p.pitch, -24, 24); if (st !== this.rk) { this.rk = st; this.rate = 2 ** (st / 12); }
        let q = s * this.rate;
        if (q >= M || this.rate > 1) { q %= M; if (s * this.rate >= M) g *= ease(q / fd); g *= ease((M - q) / fd); } // 上げた時は断片が先に終わるので、頭に戻って続ける
        u = T.read(T.l, f + q) * g; v = T.read(T.r, f + q) * g;
      }
      this.out(L, R, i, a + (u - a) * w, b + (v - b) * w);
    }
  }
}

/** グリッチの1升ぶんの鳴らし方。升の頭で決めて、終わるまで変えない */
class Shard {
  kind = 0; /** 升の頭 */ head = 0; s = 0; start = 0; rate = 1; dir = 1; piece = 1; hold = 1; q = 0; fd = 1; reps = false; a = 0; b = 0;
  next(T: Tape) {
    let s = this.s++; if (this.hold > 1) s -= s % this.hold;
    const u = s % this.piece, p = this.start + u * this.rate * this.dir;
    this.a = T.read(T.l, p); this.b = T.read(T.r, p);
    if (this.q) { this.a = Math.round(this.a * this.q) / this.q; this.b = Math.round(this.b * this.q) / this.q; }
    if (this.reps) { const g = ease(Math.min((u + 1) / this.fd, (this.piece - u) / this.fd)); this.a *= g; this.b *= g; }
  }
}
/** 升目ごとに、起きるかどうかと何が起きるかを、パターン番号と位置だけで決める。同じ場所では必ず同じことが起きる */
class Glitch extends Synced {
  p: any; g = new Grid(); cur = new Shard(); old = new Shard(); x = 0;
  set(p: any) { this.p = p; }
  private pick(N: number, s: number) {
    const p = this.p, k = this.g.idx, T = this.tape, d = this.cur, r = (j: number) => rnd(p.seed, k, j), head = T.w - 1 - s;
    d.kind = 0; d.s = s; d.head = head;
    if (r(0) >= p.chance) return;
    let rep = r(1) < p.repeat, rev = r(2) < p.reverse, cr = p.crush > 0 && r(3) < 0.4 + 0.6 * p.crush, pt = p.pitch > 0 && r(4) < 0.4;
    if (!rep && !rev && !cr && !pt) { // 起きると決まったのに何も選ばれなければ、量に応じて1つ選ぶ
      const q = p.pitch / 24, sum = p.repeat + p.reverse + p.crush + q; if (!sum) return;
      const z = r(5) * sum; if (z < p.repeat) rep = true; else if (z < p.repeat + p.reverse) rev = true; else if (z < p.repeat + p.reverse + p.crush) cr = true; else pt = true;
    }
    const st = pt ? Math.max(1, Math.round(r(6) * p.pitch)) * (r(7) < 0.5 ? -1 : 1) : 0, div = rep ? [2, 3, 4, 8][Math.floor(r(8) * 4)] : 1, lead = this.fade + 4;
    d.rate = 2 ** (st / 12); d.dir = rev ? -1 : 1; d.reps = rep; d.piece = rep ? Math.max(32, Math.round(N / div)) : 1e9; d.fd = Math.min(this.sr * 0.002, d.piece / 4);
    // 上げる時は、追い越さないだけ手前から読み始める。くり返しは直前の1片を使う
    d.start = rev ? head - 1 : rep ? head - Math.ceil(d.piece * Math.max(1, d.rate)) : head - Math.ceil(Math.max(0, d.rate - 1) * (N + lead));
    const amt = cr ? p.crush * (0.5 + 0.5 * r(9)) : 0; d.hold = 1 + Math.round(amt * 23); d.q = cr ? 2 ** (11 - 7 * amt) : 0;
    const first = rev ? head - N * d.rate : d.start;
    if (first < T.from) return; // 手前の音がまだ無い
    d.kind = 1;
  }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const T = this.tape, len = divisionTicks(this.p.rate), N = samples(len, c, this.sr), X = Math.min(this.fade, N / 4);
    this.sync(c, n); T.need(N * 5 + 2 * this.fade + 256);
    for (let i = 0; i < n; i++) {
      const a = fin(L[i]), b = fin(R[i]); T.push(a, b);
      if (c.playing && this.g.step(c.tick + i * c.ticksPerSample, len, c.ticksPerSample, this.jump && !i)) { const t = this.old; this.old = this.cur; this.cur = t; this.pick(N, this.g.s); this.x = this.old.kind || this.cur.kind ? 1 : 0; }
      const w = this.blend(c.playing), d = this.cur, o = this.old;
      if (!w) { d.kind = o.kind = 0; this.x = 0; this.out(L, R, i, a, b); continue; }
      let u = a, v = b; if (d.kind) { d.next(T); u = d.a; v = d.b; }
      if (this.x > 0) { let y = a, z = b; if (o.kind) { o.next(T); y = o.a; z = o.b; } const k = ease(this.x); u += (y - u) * k; v += (z - v) * k; this.x -= 1 / X; }
      this.out(L, R, i, a + (u - a) * w, b + (v - b) * w);
    }
  }
}

/**
 * 長さをかけて音程を落とす・上げる。読み出しの速さを変えるので、声の太さも一緒に動く。
 * 落とす時は、だんだん遅れていくだけなので、過去の音で足りる。
 * 上げる時は早回しになり、先の音が要る。そこで始まりに少し前へ戻り、早回しで追いついて、終わりでちょうど元の位置に着く。遅延は無いが、直前の音が一度くり返される。
 * 戻る幅が0.6秒を超える時は、0.6秒ごとに何度か戻る。
 */
class PitchBend extends Synced {
  p: any; private t = new Float64Array(257); private d = new Float64Array(257); private key = [NaN, NaN, NaN];
  private lag = 0; private a = 0; private live = false; private m = -1; private R0 = 0; private old = 0; private slope = false; private x = 0; private g = 1;
  set(p: any) {
    this.p = p; const sg = p.direction === 'rise' ? 1 : -1, k = this.key; if (k[0] === sg && k[1] === p.range && k[2] === p.curve) return;
    k[0] = sg; k[1] = p.range; k[2] = p.curve;
    // 読み出し位置のずれ=「1倍との速さの差」を積み上げたもの
    for (let i = 0; i <= 256; i++) { this.d[i] = Math.abs(2 ** (sg * p.range * (i / 256) ** p.curve / 12) - 1); this.t[i] = i ? this.t[i - 1] + (this.d[i - 1] + this.d[i]) / 512 : 0; }
  }
  private sum(u: number) { const z = clamp(u, 0, 1) * 256, i = Math.min(255, Math.floor(z)), f = z - i; return this.t[i] + (this.d[i] * f + (this.d[i + 1] - this.d[i]) * f * f / 2) / 256; }
  private leap(to: number, slope: boolean) { this.old = this.lag; this.slope = slope; this.x = 1; this.lag = to; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const p = this.p, T = this.tape, sr = this.sr, rise = p.direction === 'rise', k = p.at_end ? c.clip : undefined, ticks = divisionTicks(p.length), X = this.fade;
    const top = 2 ** (p.range / 12), lead = rise ? Math.ceil((top - 1) * X) + 4 : 0, cap = sr * 8, full = clamp(ticks / c.ticksPerSample, 64, cap);
    const tail = k ? Math.round(clamp(k.back(ticks), 64, Math.min(cap, Math.max(64, k.len)))) : 0, all = this.t[256] * tail;
    const C = k ? Math.max(lead + sr * 0.06, Math.min(all + 1, sr * 0.6, k.len - tail - lead)) : lead + sr * 0.25, far = sr * 2;
    this.sync(c, n); if (this.jump && T.from < T.w) T.splice(X); T.need((k ? (rise ? C + lead : all) : rise ? C + lead : far) + X * 2 + 256);
    for (let i = 0; i < n; i++) {
      const a = fin(L[i]), b = fin(R[i]); T.push(a, b); let dl = 0, gt = 1;
      const q = k ? tail - (k.left - i) : -1;
      if (k && c.playing && q >= 0) {
        if (!rise) { this.lag = tail * this.sum(q / tail); gt = clamp((tail - q) / (2 * X), 0, 1); this.g = Math.min(this.g, gt); } // 終わりで消す。残りを鳴らすと、遅れたぶんがクリップの後にはみ出る
        else {
          const r = Math.max(0, all - tail * this.sum(q / tail)), m = q >= tail ? 0 : Math.floor(r / C), to = r - m * C + (m > 0 ? lead : 0);
          if (this.live && !(this.jump && !i)) dl = r - this.R0;
          if (m !== this.m) { if (this.jump && !i) this.lag = to; else this.leap(to, this.live); this.m = m; } else this.lag = to;
          this.R0 = r;
        }
        this.live = true;
      } else {
        const t = !k && c.playing ? p.amount : 0;
        if (t <= 0.001) { if (this.live) { this.leap(0, false); this.live = false; this.a = 0; this.m = -1; } }
        else {
          this.live = true; this.a += clamp(t - this.a, -1 / (sr * 0.02), 1 / full); // 急に上げても、長さをかけて動く
          dl = 1 - 2 ** ((rise ? 1 : -1) * p.range * this.a ** p.curve / 12); this.lag += dl;
          if (this.x <= 0) { if (rise && this.lag < lead) this.leap(this.lag + C, true); else if (!rise && this.lag > far) this.leap(0, true); }
        }
      }
      if (gt >= 1 && this.g < 1) this.g = Math.min(1, this.g + 1 / X);
      let u = a, v = b;
      if (this.lag > 0) { const z = T.w - 1 - this.lag; u = T.read(T.l, z); v = T.read(T.r, z); }
      if (this.x > 0) { if (this.slope) this.old += dl; const z = T.w - 1 - Math.max(0, this.old), e = ease(this.x); u += (T.read(T.l, z) - u) * e; v += (T.read(T.r, z) - v) * e; this.x -= 1 / X; }
      this.out(L, R, i, u * this.g, v * this.g);
    }
  }
}

const HANN = Float32Array.from({ length: 1026 }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * Math.min(i, 1024) / 1024));
/** 直前の音を粒に切って重ねる。粒の始まりと散らばり方は再生位置で決まる。density は同時に鳴る粒の数 */
class Granular extends Synced {
  static MAX = 48;
  p: any; pos = new Float64Array(Granular.MAX); inc = new Float64Array(Granular.MAX); ph = new Float64Array(Granular.MAX); dp = new Float64Array(Granular.MAX); gl = new Float64Array(Granular.MAX); gr = new Float64Array(Granular.MAX);
  /** 升の数え始め */ t0 = 0; g0 = 0; iv = 0; g = -1; /** 止めた位置。-1=動いている */ ice = -1; /** 録った音のうち、鳴っていた長さ */ heard = 0;
  constructor(sr: number) { super(sr, new Tape(sr * 3.2)); this.ph.fill(1); }
  set(p: any) { this.p = p; }
  /** ago=粒が始まってから経ったサンプル数 */
  private spawn(k: number, ago = 0) {
    const p = this.p, G = Math.round(p.size * this.sr / 1000), T = this.tape; let j = 0; while (j < Granular.MAX && this.ph[j] < 1) j++; if (j === Granular.MAX) return;
    const st = p.pitch + (rnd(77, k, 0) * 2 - 1) * p.pitch_random, r = 2 ** (st / 12), rev = rnd(77, k, 1) < p.reverse, pan = (rnd(77, k, 2) * 2 - 1) * p.spread;
    const now = this.ice >= 0 ? this.ice : T.w - Math.max(1, ago), back = Math.round(rnd(77, k, 3) * p.spray * this.sr / 1000);
    // 上げる粒は早回しなので、追い越さないだけ手前から読む
    this.pos[j] = now - back - (rev ? 0 : Math.ceil(Math.max(0, r - 1) * G) + (r === 1 ? 0 : 3)); this.inc[j] = rev ? -r : r; this.pos[j] += ago * this.inc[j]; this.dp[j] = 1 / G; this.ph[j] = ago / G;
    // そろって重なる時は足し算、ばらばらな時は二乗和で音量が決まる
    const co = !st && !rev ? Math.exp(-p.spray / 4) : 0, d = p.density, g = Math.min(1.2, 2 / d * co + Math.sqrt(8 / (3 * d)) * (1 - co));
    this.gl[j] = g * Math.min(1, 1 - pan); this.gr[j] = g * Math.min(1, 1 + pan);
  }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const p = this.p, T = this.tape, tps = c.ticksPerSample, len = p.size * this.sr / 1000 / p.density * tps, fz = p.freeze >= 0.5 && c.playing;
    this.sync(c, n);
    if (this.jump) { const start = T.from === T.w; if (start) { this.heard = 0; this.ice = -1; this.ph.fill(1); } else T.splice(this.fade); this.t0 = this.g0 = 0; this.iv = len; this.g = Math.floor((c.tick - tps + 1e-6) / len);
      if (start) for (let k = this.g; k > this.g - 18; k--) { const e = Math.floor((c.tick + 1e-6 - k * len) / tps); if (e < Math.round(p.size * this.sr / 1000)) this.spawn(k, e); } } // 始まる前からの粒も置き、どこから鳴らしても同じ重なりにする
    else if (len !== this.iv && c.playing) { if (this.g >= 0) { this.t0 += (this.g - this.g0) * this.iv; this.g0 = this.g; } this.iv = len; } // 途中で粒の間隔が変わったら、最後の粒から数え直す
    const full = (p.size + p.spray) * this.sr / 1000;
    if (!fz && this.ice >= 0) { if (T.w >= this.ice + this.sr * 0.35) T.splice(this.fade); this.ice = -1; }
    for (let i = 0; i < n; i++) {
      const a = fin(L[i]), b = fin(R[i]); if (fz && this.ice < 0 && this.heard >= full) this.ice = T.w; // 粒1つぶんの音を録るまでは止めない。無音で固まるのを防ぐ
      if (this.ice < 0 || T.w < this.ice + this.sr * 0.35) { T.push(a, b); if (Math.abs(a) + Math.abs(b) > 1e-3) this.heard++; } // 止めた後も、鳴っている粒が読み終わるまでは録る
      const w = this.blend(c.playing); if (!w) { this.ph.fill(1); this.out(L, R, i, a, b); continue; }
      if (c.playing) { const k = this.g0 + Math.floor((c.tick + i * tps - this.t0 + 1e-6) / len); if (k !== this.g) { this.g = k; this.spawn(k); } }
      let u = 0, v = 0;
      for (let j = 0; j < Granular.MAX; j++) {
        const h = this.ph[j]; if (h >= 1) continue;
        const z = h * 1024, y = z | 0, e = HANN[y] + (HANN[y + 1] - HANN[y]) * (z - y);
        u += T.read(T.l, this.pos[j]) * e * this.gl[j]; v += T.read(T.r, this.pos[j]) * e * this.gr[j];
        this.pos[j] += this.inc[j]; this.ph[j] = h + this.dp[j];
      }
      this.out(L, R, i, a + (u - a) * w, b + (v - b) * w);
    }
  }
}

const PAT: Record<string, number[]> = { all: [1], offbeat: [0, 1], gallop: [1, 0, 1, 1], tresillo: [1, 0, 0, 1, 0, 0, 1, 0], dotted: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0] };
/** 拍に合わせて音を刻む。開き具合は再生位置だけの関数なので、どこから再生しても同じ形になる */
class RhythmGate extends Synced {
  p: any; d = -1;
  set(p: any) { this.p = p; if (this.d < 0) this.d = p.depth; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const p = this.p, base = divisionTicks(p.rate), tps = c.ticksPerSample, build = p.pattern === 'build', pat = PAT[p.pattern] ?? PAT.all, joined = p.length >= 0.999;
    this.sync(c, n); if (this.jump) this.d = p.depth;
    for (let i = 0; i < n; i++) {
      const w = this.blend(c.playing); this.d += (p.depth - this.d) * 0.005; if (Math.abs(p.depth - this.d) < 1e-6) this.d = p.depth;
      if (!w) { this.out(L, R, i, L[i], R[i]); continue; }
      const t = c.tick + i * tps + 1e-6; let step = base, k = 0, u = t;
      // build: 4拍(4/4の1小節)の後ろ半分で、2倍・4倍に細かくなる
      if (build) { u = ((t % 3840) + 3840) % 3840; if (u >= 2880) { step = base / 4; u -= 2880; } else if (u >= 1920) { step = base / 2; u -= 1920; } }
      k = Math.floor(u / step); const s = (u - k * step) / tps, m = pat.length, j = ((k % m) + m) % m; let e = 0;
      if (build || pat[j]) {
        const open = step * p.length / tps, sm = Math.min(p.smooth * this.sr / 1000, open / 2), before = joined && (build || pat[(j + m - 1) % m]), after = joined && (build || pat[(j + 1) % m]);
        e = ease(Math.min(before ? 1 : s / sm, after ? 1 : (open - s) / sm)); // 長さ1で隣も鳴る時は、つなげたままにする
      }
      const g = 1 - this.d * (1 - e) * w; this.out(L, R, i, L[i] * g, R[i] * g);
    }
  }
}

export const timeFx: Record<string, (sr: number) => Fx> = {
  reverse: s => new Reverse(s), stutter: s => new Stutter(s), glitch: s => new Glitch(s), pitch_bend: s => new PitchBend(s), granular: s => new Granular(s), rhythm_gate: s => new RhythmGate(s),
};
