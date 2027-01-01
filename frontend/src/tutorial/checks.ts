/** 達成判定の登録表。画面座標や表示文には依存せず、練習プロジェクトのIDと文書・発音の記録だけで決める。 */
import { automationAt, spec, withDefaults, type AudioClip, type Project, type Track } from '@engine';
import { findFx, ordered, voicesOf } from '../vocal/knobs.ts';
import { optionName } from '../vocal/names.ts';
import { AUDIBLE, covered } from './probe.ts';
import { midiNotes, type Args, type Ctx, type Result, type Sound } from './types.ts';

/** 聴き比べに必要な長さ。メーターは約21msごとに届くので、2小節のループ1周(約3秒)分 */
export const AB_N = 150;
const yes = (msg?: string): Result => ({ ok: true, msg }), no = (msg?: string): Result => ({ ok: false, msg });
const tr = (c: Ctx, k: string): Track | undefined => c.doc.tracks[c.refs[k] ?? c.vars[k]], was = (c: Ctx, k: string): Track | undefined => c.base.doc.tracks[c.refs[k] ?? c.vars[k]];
const id = (c: Ctx, k: string): string => c.refs[k] ?? c.vars[k];
const packOf = (t?: Track) => t?.instrument?.type === 'pack' ? t.instrument : null;
const name = (d: Project, i: string) => d.tracks[i]?.name ?? '別のトラック';
const overlap = (a: number, b: number, s: number, e: number) => Math.max(0, Math.min(b, e) - Math.max(a, s));
export const rmsDb = (x: [number, number]) => x[1] ? 10 * Math.log10(x[0] / x[1] + 1e-12) : -120;
/** 5つの音それぞれが、いくつのスライスになっているか */
export function slicing(slices: { start_frame: number; end_frame: number; enabled: boolean }[], sounds: Sound[], noise?: [number, number]) {
  const on = slices.filter(s => s.enabled), per = sounds.map(q => on.filter(s => overlap(s.start_frame, s.end_frame, q.start, q.end) > 480)), got = per.map((l, i) => l.reduce((n, s) => n + overlap(s.start_frame, s.end_frame, sounds[i].start, sounds[i].end), 0) > (sounds[i].end - sounds[i].start) * .6);
  return { count: on.length, found: got.filter(Boolean).length, split: per.findIndex(l => l.length > 1), noise: noise ? on.filter(s => overlap(s.start_frame, s.end_frame, noise[0], noise[1]) > 240 && !sounds.some(q => overlap(s.start_frame, s.end_frame, q.start, q.end) > 480)).length : 0, joined: on.some(s => sounds.filter(q => overlap(s.start_frame, s.end_frame, q.start, q.end) > 480).length > 1) };
}
/** レッスン04: 案内しているものとは別のスライスを開いている */
const elsewhere = (c: Ctx) => c.ui.slicerSession && c.ui.slicerSession !== c.refs.session ? '別の素材を開いています。閉じてから「練習素材 5つの音」を開きましょう' : undefined;
/** レッスン04: 5つに分けた後で設定が動き、数が崩れている。後の手順では気づけないので、その場で知らせて直せるようにする */
const uneven = (c: Ctx): Result | null => {
  if (elsewhere(c) || !c.slice || c.slice.media_id !== c.materials.five.media_id) return null; const s = slicing(c.slice.slices, c.materials.five.sounds!, c.materials.five.noise); if (s.count === 5 && s.found === 5 && s.split < 0 && !s.joined) return null;
  const why = s.found < 5 ? `拾えていない音があります(${s.found}/5)` : s.split >= 0 ? `${s.split + 1}番の音が途中で分かれています` : s.joined ? '隣の音とつながっています' : s.noise ? '小さな雑音も拾っています' : '余分なスライスがあります';
  return { ok: false, msg: `いまの分割は${s.count}個です。${why}。先に「5つに直す」を押しましょう`, fix: { fn: 'five', label: '5つに直す' } };
};
/** 練習素材「5つの音」のうち、このゾーンが何番の音か */
const soundOf = (c: Ctx, z: { media_id: string; start: number; end: number }) => { const m = c.materials.five; if (z.media_id !== m.media_id) return 0; const q = m.sounds!.filter(s => overlap(z.start, z.end, s.start, s.end) > (s.end - s.start) * .5); return q.length === 1 ? q[0].n : 0; };
/** このトラックにある、マイクで録音したクリップ(新しいものを優先)。素材を並べただけのものは含めない。再読込後のため、録音した素材のIDを残す */
const takeOf = (c: Ctx, k: string): string | undefined => { const l = Object.entries(c.doc.clips); for (const m of [...c.recMade].reverse().concat(c.vars.rec ?? [])) { const o = l.find(([, x]) => x.type === 'audio' && !x.muted && x.media_id === m && x.track_id === id(c, k)); if (o) { c.set('rec', m); return o[0]; } } };
/** 練習動画の全体ではなく、一部を選んでいるか(秒) */
const partial = (c: Ctx, sec: number) => sec > 0 && sec < c.materials.five.frames / 48000 * .9;
/** チョップの入った鍵盤 */
const chopKeys = (c: Ctx) => new Set(Object.values(c.doc.samplers[c.doc.tracks[c.vars.chops]?.sampler_id ?? '']?.zones ?? {}).filter(z => z.media_id === c.vars.voiceMedia).map(z => z.key_low));
const result = (c: Ctx, f: (a: Ctx['p']['api'][number]) => boolean) => [...c.p.api].reverse().find(f);

export const CHECKS: Record<string, (c: Ctx, a: Args) => Result> = {
  engine: c => c.audio.enabled ? yes('音声エンジンが動いています') : no('まだ音声が有効になっていません'),
  panel: (c, a) => c.panel(a.id) ? yes('開きました') : no(),
  instrument: (c, a) => {
    if (packOf(tr(c, a.track))?.instrument_id === a.id) return yes(`「${tr(c, a.track)!.name}」に読み込まれました`);
    const o = Object.entries(c.doc.tracks).find(([i, t]) => i !== id(c, a.track) && packOf(t)?.instrument_id === a.id && packOf(c.base.doc.tracks[i])?.instrument_id !== a.id);
    return no(o ? `「${o[1].name}」に読み込まれました。「${tr(c, a.track)?.name}」を選んでから、もう一度読み込みましょう` : undefined);
  },
  /** 最初からあるトラックの音源を入れ替えた時は合格にしない */
  newInstrument: (c, a) => { const all = Object.entries(c.doc.tracks).filter(([, t]) => packOf(t)?.instrument_id === a.id), old = Object.values(c.refs), o = all.find(([i]) => !old.includes(i)); if (!o) return no(all.length ? `元からあった「${all[0][1].name}」の音源が入れ替わりました。Ctrl+Zで元に戻して、「新しいトラックで使う」を押しましょう` : undefined); c.set(a.as, o[0]); return yes(`「${o[1].name}」に入りました`); },
  /** 鍵盤・パッド・MIDIでの発音と、そのトラックのメーターの反応 */
  heard: (c, a) => {
    const t = id(c, a.track), l = c.p.live.filter(x => x.track === t); if (l.some(x => x.peak > AUDIBLE)) return yes('音が出て、メーターも動きました');
    const o = c.p.live.find(x => x.track !== t); return no(l.length ? '鍵盤は反応しましたが、メーターが動いていません。「音が出ない」を確かめましょう' : o ? `「${name(c.doc, o.track)}」が鳴りました。「${name(c.doc, t)}」を選んで弾きましょう` : undefined);
  },
  noteAdded: (c, a) => {
    const now = midiNotes(c.doc, id(c, a.clip)), old = midiNotes(c.base.doc, id(c, a.clip)), all = Object.keys(now).filter(i => !old[i]), ids = all.filter(i => now[i].start >= 0 && now[i].start < 3840);
    if (ids.length) { c.set('notes', ids); return yes(`${ids.length}個の音を置きました`); }
    const other = Object.keys(c.doc.clips).some(i => i !== id(c, a.clip) && Object.keys(midiNotes(c.doc, i)).length > Object.keys(midiNotes(c.base.doc, i)).length); return no(other ? '別のクリップに音が入りました。「練習クリップ」を選んで置きましょう' : undefined);
  },
  loopOn: c => c.doc.loop.enabled ? yes('ループがオンになりました') : no(),
  /** 自分で置いた音が、ループの2周目以降にも鳴った */
  secondPass: (c, a) => {
    const t = id(c, a.track), mine = midiNotes(c.doc, id(c, a.clip)); if (!Object.keys(mine).length) return no('クリップに音がありません。前の手順に戻って置きましょう');
    if (c.p.seq.some(s => s.track === t && s.pass >= 1 && mine[s.note] && (c.p.seqPeak[`${t}:${s.pass}`] ?? 0) > AUDIBLE)) return yes('2周目も同じ音が鳴りました');
    return no(!c.doc.loop.enabled ? 'ループがオフになっています' : c.audio.playing ? '1周目を再生しています。端まで進むと先頭へ戻ります' : undefined);
  },
  stopped: c => c.audio.playing ? no() : yes('停止しています'),

  hasNotes: (c, a) => Object.keys(midiNotes(c.doc, id(c, a.clip))).length ? yes() : no(),
  clipExists: c => c.doc.clips[c.vars.clip] ? yes() : no(),
  padsKept: c => c.doc.samplers[c.doc.tracks[c.vars.pads]?.sampler_id ?? ''] ? yes() : no(),

  // ---- 02 録音と編集 ----
  micChoice: c => c.vars.mic === false ? yes('練習素材で続けます(録音は未実施と記録します)') : c.vars.mic && c.audio.inputOpen ? yes(`使うマイク: ${c.audio.inputLabel || '既定のデバイス'}`) : no(c.vars.micError),
  armed: (c, a) => { const o = Object.entries(c.doc.tracks).find(([i, t]) => t.record_arm && i !== id(c, a.track)); return tr(c, a.track)?.record_arm ? yes('録音待機になりました') : no(o && `「${o[1].name}」が録音待機です。「${tr(c, a.track)?.name}」のボタンを押しましょう`); },
  /** 合図の後の録音中。先に止めてしまっても、録れていれば合格 */
  recording: c => { if (c.rec === 'recording') return yes('録音しています'); if (c.rec !== 'idle') return no(c.rec === 'starting' ? 'カウントインを待っています' : '保存しています'); const o = takeOf(c, 'track'); if (!o || c.base.doc.clips[o]) return no(); c.set('clip', o); return yes('録音できました'); },
  recorded: (c, a) => { if (c.rec !== 'idle') return no('まだ録音中か、保存中です'); const o = takeOf(c, a.track); if (!o) return no(); c.set('clip', o); return yes('録音したクリップができました'); },
  clipPlaced: (c, a) => { const l = Object.entries(c.doc.clips).filter(([, k]) => k.type === 'audio' && k.track_id === id(c, a.track)), o = l.find(([, k]) => (k as AudioClip).media_id === c.materials.take.media_id); if (!o) return no(l.length ? 'トラックにあるのは別の素材です。「練習素材を置く」を押しましょう' : undefined); c.set('clip', o[0]); return yes('クリップを置きました'); },
  /** 前後の両方が短くなり、元の素材はそのまま使われている */
  trimmed: c => {
    const i = c.vars.clip, k = c.doc.clips[i] as AudioClip | undefined, o = c.base.doc.clips[i] as AudioClip | undefined; if (!k || !o) return no();
    const a = k.offset - o.offset, b = o.offset + o.length - k.offset - k.length; if (k.media_id !== o.media_id) return no('別の素材に替わっています');
    return a > 480 && b > 480 ? yes(`前を${(a / 48000).toFixed(2)}秒、後ろを${(b / 48000).toFixed(2)}秒切りました。元の素材は残っています`) : no(a > 480 ? '後ろ側も切りましょう' : b > 480 ? '前側も切りましょう' : undefined);
  },
  faded: (c, a) => { const v = (c.doc.clips[c.vars.clip] as AudioClip | undefined)?.[a.key as 'fade_in'] ?? 0; return v > 0 && v <= 48000 ? yes(`${(v / 48).toFixed(0)} ms`) : no(v > 48000 ? '1秒以下の短さにしてみましょう' : undefined); },
  clipPlayed: (c, a) => { const k = c.doc.clips[c.vars.clip] as AudioClip | undefined; if (!k) return no(); const bpm = c.doc.tempo_map[0].bpm, end = k.start + k.length * k.stretch / 48000 * bpm / 60 * 960, r = covered(c.p, k.start, end); return r > .8 && c.p.cover.has(Math.floor((end - 60) / 240)) && (c.p.peak[id(c, a.track)] ?? 0) > AUDIBLE ? yes('編集したクリップを最後まで再生しました') : no(r > 0 ? `${Math.round(r * 100)}% 再生しました` : undefined); },

  // ---- 13〜18 ボーカル。曲を変えると、それまでに聴いた記録は消える(store.ts) ----
  vocalMode: (c, a) => { const t = tr(c, a.track); if (t?.vocal?.enabled) return yes('ボーカルモードになりました'); const o = Object.entries(c.doc.tracks).find(([i, x]) => x.vocal?.enabled && i !== id(c, a.track)); return no(o && `「${o[1].name}」がボーカルモードです。「${t?.name}」を選んで切り替えましょう`); },
  /** 案内のボタンでも、画面の「マイクを開く」でもよい */
  vocalMic: c => { if (c.audio.inputOpen && c.vars.mic === undefined) c.set('mic', true); return CHECKS.micChoice(c, {}); },
  /** 録音する大きさが合っているか。画面のマイクチェックの答えをそのまま使う */
  micLevel: c => {
    const r = c.micCheck; if (r === 'quiet') return no('1.5秒、静かにしましょう'); if (r === 'voice') return no('歌う大きさで、声を出しましょう'); if (!r) return no();
    const bad = r.lines[0]?.kind !== 'ok' ? r.lines[0] : r.lines.find(l => l.kind === 'bad'); return bad ? no(`${bad.text}。直したら、もう一度マイクチェックを押しましょう`) : yes(`ちょうどよい大きさです(いちばん大きい所で ${r.peak_db.toFixed(1)} dB)`);
  },
  songPlaced: (c, a) => { const l = Object.entries(c.doc.clips).filter(([, k]) => k.type === 'audio' && k.track_id === id(c, a.track)), o = l.find(([, k]) => (k as AudioClip).media_id === c.materials[a.material]?.media_id); if (!o) return no(l.length ? 'トラックにあるのは別の素材です。「練習用の歌を置く」を押しましょう' : undefined); c.set('clip', o[0]); return yes('歌を置きました'); },
  /** 歌のクリップを、決めた割合だけ、音を出して再生した */
  songHeard: (c, a) => {
    const i = c.vars.clip ?? c.refs.voice, k = c.doc.clips[i] as AudioClip | undefined, t = id(c, a.track); if (!k) return no(); if (tr(c, a.track)?.mute) return no(`「${name(c.doc, t)}」がミュートされています`);
    const end = k.start + k.length * k.stretch / 48000 * c.doc.tempo_map[0].bpm / 60 * 960, r = covered(c.p, k.start, end), need = a.min ?? .5; if (r < need || !((c.p.peak[t] ?? 0) > AUDIBLE)) return no(r >= need ? 'トラックから音が出ていません。音量を確かめましょう' : r > 0 ? `${Math.round(r * 100)}% 再生しました(${Math.round(need * 100)}% まで聴きます)` : a.wait);
    for (const n of (a.with ?? []) as string[]) if (!((c.p.peak[id(c, n)] ?? 0) > AUDIBLE)) return no(`「${name(c.doc, id(c, n))}」の音が出ていません。ミュートとソロを確かめましょう`);
    const m = c.p.peak[c.refs.master] ?? 0; if (a.safe && m > 1) return no(`全体の音が上限を${(20 * Math.log10(m)).toFixed(1)} dB超えて、割れています。リミッターの「シーリング」を下げましょう`); return yes(a.safe ? `割れずに鳴りました(いちばん大きい所で ${(20 * Math.log10(Math.max(m, 1e-6))).toFixed(1)} dB)` : '再生して聴けました');
  },
  /** 歌の音程の線が出ているか、音符を選んだか(曲は変わらないので、画面の状態を見る) */
  curve: (c, a) => { if (c.ui.clipIds[0] !== id(c, a.clip)) return no('「練習用の歌」のクリップを選びましょう'); if (!c.panel('vocal:pitch') || !c.seen('pitch-editor')) return no(); return a.note ? c.seen('vocal-loop', true) ? yes('音符を選びました') : no() : yes('音程の線が出ました'); },
  /** トラックに挿したエフェクトの種類と値。heard があれば、その設定にしてから聴いたことも確かめる */
  fx: (c, a) => {
    const t = tr(c, a.track), f = findFx(t?.effects ?? {}, a.type), defs = spec.effects[a.type].params; if (!t) return no();
    if (!f) return no(Object.values(c.doc.clips).some(k => k.track_id === id(c, a.track) && Object.values(k.effects ?? {}).some(e => e.type === a.type)) ? 'クリップだけにかかっています。左上の「トラック全体」を選んで、もう一度かけましょう' : undefined);
    if (f[1].bypass) return no(`「${spec.effects[a.type].label_ja}」がオフ(バイパス中)です。オンにしましょう`); const p = withDefaults(defs, f[1].params), show = (k: string) => { const v = p[k]; return typeof v === 'number' ? `${+v.toFixed(2)}${defs[k].unit ? ' ' + defs[k].unit : ''}` : typeof v === 'boolean' ? v ? 'オン' : 'オフ' : optionName(k, String(v)); }, now = (k: string) => `「${defs[k].label_ja}」は、いま ${show(k)} です`;
    for (const [k, v] of Object.entries(a.is ?? {})) if (typeof v === 'number' ? Math.abs(Number(p[k]) - v) > .05 : p[k] !== v) return no(now(k)); for (const [k, v] of Object.entries(a.min ?? {})) if (Number(p[k]) < (v as number)) return no(now(k) + '。もっと上げましょう'); for (const [k, v] of Object.entries(a.max ?? {})) if (Number(p[k]) > (v as number)) return no(now(k) + '。もっと下げましょう');
    if (a.mix && f[1].mix < a.mix) return no(`かかり具合(Wet/Dry)は、いま ${Math.round(f[1].mix * 100)}% です。もっと上げましょう`);
    if (a.last) { const l = ordered(t.effects).filter(([, e]) => !e.bypass); if (l.at(-1)![0] !== f[0]) return no(`「${spec.effects[l.at(-1)![1].type].label_ja}」が後ろにあります。「${spec.effects[a.type].label_ja}」の見出しをドラッグして、一番下に置きましょう`); }
    if (a.heard) { const h = CHECKS.songHeard(c, { track: a.track, min: a.heard, wait: '設定できました。再生して、変わった声を聴きましょう' }); if (!h.ok) return h; } return yes(a.ok ?? 'できました');
  },
  /** 補正に使うキーとスケール。「曲の設定」のままなら、曲のキーで見る */
  tuneKey: (c, a) => {
    const f = findFx(tr(c, a.track)?.effects ?? {}, 'vocal_tune'); if (!f) return no(); const p = withDefaults(spec.effects.vocal_tune.params, f[1].params), key = p.key === 'project' ? c.doc.key : String(p.key), sc = p.scale === 'project' ? c.doc.scale : String(p.scale);
    return key === a.key && sc === a.scale ? yes(`${key} ${optionName('scale', sc)} に合わせます`) : no(`いまは ${key} ${optionName('scale', sc)} に合わせています。${key !== a.key ? `「キー」を ${a.key} にしましょう` : `「スケール」を ${optionName('scale', a.scale)} にしましょう`}`);
  },
  /** 効いているハモリの声の中に、求める音程がある */
  harmony: (c, a) => {
    const f = findFx(tr(c, a.track)?.effects ?? {}, 'harmony'); if (!f) return no(); if (f[1].bypass) return no('「ハモリとダブリング」がオフ(バイパス中)です。オンにしましょう'); const on = voicesOf(f[1].params).map(v => v.interval), miss = (a.voices as string[]).find(v => !on.includes(v));
    if (miss) return no(on.length ? `いまの声: ${on.map(v => optionName('', String(v))).join('、')}。「${optionName('', miss)}」も足しましょう` : undefined); if (a.heard) { const h = CHECKS.songHeard(c, { track: a.track, min: a.heard, wait: '声が増えました。再生して、重なりを聴きましょう' }); if (!h.ok) return h; } return yes(`いまの声: ${on.map(v => optionName('', String(v))).join('、')}`);
  },
  /** 同じ歌を、左右に1本ずつ重ねた新しいトラック */
  doubled: (c, a) => {
    const src = c.doc.clips[c.vars.clip ?? c.refs.voice] as AudioClip | undefined; if (!src) return no(); const own = Object.values(c.refs), l = Object.entries(c.doc.tracks).filter(([i, t]) => !own.includes(i) && t.type === 'audio' && Object.values(c.doc.clips).some(k => k.type === 'audio' && k.track_id === i && k.media_id === src.media_id)), L = l.find(([, t]) => t.pan <= -.5), R = l.find(([, t]) => t.pan >= .5);
    if (!L || !R) return no(l.length ? `歌を重ねたトラックは${l.length}本です。左と右に1本ずつ置きましょう` : undefined); c.set('doubles', [L[0], R[0]]); if (a.heard) { const h = CHECKS.songHeard(c, { track: a.track, min: a.heard, wait: '左右のトラックができました。再生して、広がりを聴きましょう' }); if (!h.ok) return h; for (const [i, t] of [L, R]) if (!((c.p.peak[i] ?? 0) > AUDIBLE)) return no(`「${t.name}」の音が出ていません。ミュートとソロを確かめましょう`); } return yes('左右に1本ずつ重なりました');
  },
  /** この歌から作った素材を、自動スライスで開いている */
  voiceSliced: c => {
    const clip = c.vars.clip, p = result(c, x => x.method === 'POST' && x.path === `/clips/${clip}/vocal/render` && x.result?.id); if (p) c.set('render', p.result.id); const j = result(c, x => x.path === `/jobs/${c.vars.render}` && x.result?.status === 'done')?.result?.result?.media_id; if (j) c.set('voiceMedia', j);
    if (!c.vars.voiceMedia) return no(c.vars.render && p ? '歌声を素材にしています…' : undefined); if (!c.ui.slicerSession) return no('素材はできました。もう一度「自動スライスへ」を押して開きましょう'); if (c.slice?.id !== c.ui.slicerSession) return no('開いています…'); if (c.slice.media_id !== c.vars.voiceMedia) return no('別の素材を開いています。閉じてから「自動スライスへ」を押しましょう');
    c.set('session', c.slice.id); return yes(`${c.slice.count}個に分かれました`);
  },
  /** 声の粒に切り分けられたか */
  chopped: (c, a) => { if (!c.slice || c.slice.id !== c.vars.session) return no(c.ui.slicerSession ? '別の素材を開いています。閉じて、この歌の自動スライスを開きましょう' : undefined); const n = c.slice.slices.filter(s => s.enabled).length; return c.slice.preset !== a.preset ? no(`いまは${n}個です。プリセットを選びましょう`) : n >= a.n ? yes(`${n}個のチョップになりました`) : no(`${n}個しかありません。「スレッショルド」を下げるか、「感度」を上げて、${a.n}個以上にしましょう`); },
  chopsMapped: (c, a) => {
    let msg: string | undefined; for (const [i, s] of Object.entries(c.doc.samplers)) { const z = Object.values(s.zones).filter(q => q.media_id === c.vars.voiceMedia), t = Object.entries(c.doc.tracks).find(([, x]) => x.sampler_id === i); if (!t || !z.length) continue;
      const keys = new Set(z.filter(q => q.key_low === q.key_high).map(q => q.key_low)); if (keys.size < a.n) { msg = keys.size ? `入ったチョップは${keys.size}個です。${a.n}個以上に分けてから作りましょう` : '1つの声が全部の鍵盤に入っています。割り当て方を「半音ずつ順番に」にして作り直しましょう'; continue; } if (Math.min(...keys) < a.from) { msg = '鍵盤の低い所に並んでいます。「開始の鍵盤」を C4 にして、もう一度作りましょう'; continue; } c.set('chops', t[0]); return yes(`${keys.size}個のチョップが、鍵盤に並びました`); }
    return no(msg);
  },
  chopsPlayed: (c, a) => { const k = chopKeys(c), n = new Set(c.p.live.filter(l => l.track === c.vars.chops && l.peak > AUDIBLE && k.has(l.pitch)).map(l => l.pitch)).size; return n >= a.n ? yes(`${n}種類の声を鳴らしました`) : no(n ? `${n}種類。別の鍵盤も弾きましょう` : c.p.live.length ? '色の付いた鍵盤を弾きましょう。C4から右へ並んでいます' : undefined); },
  chopClip: c => { const o = Object.entries(c.doc.clips).find(([, k]) => k.type === 'midi' && k.track_id === c.vars.chops); if (!o) return no(); if (o[1].start !== 0) return no('クリップが途中から始まっています。Ctrl+Zで戻し、Enterキーで先頭に戻してから作りましょう'); c.set('chopClip', o[0]); return yes('クリップができました'); },
  /** チョップのある鍵盤の高さに置いた音。offbeat は、拍と拍の真ん中で始まる音の数 */
  chopNotes: (c, a) => {
    const k = chopKeys(c), all = Object.values(midiNotes(c.doc, c.vars.chopClip)), l = all.filter(n => k.has(n.pitch)), kinds = new Set(l.map(n => n.pitch)).size, off = l.filter(n => Math.abs(((n.start % 960) + 960) % 960 - 480) <= 60).length; if (!l.length) return no(all.length ? 'チョップの無い高さに置かれています。色の付いた鍵盤と同じ高さに置きましょう' : undefined);
    if (l.length < a.n) return no(`${l.length}個。あと${a.n - l.length}個置きましょう`); if (kinds < 2) return no('違う高さの音も置きましょう'); return a.offbeat && off < a.offbeat ? no(`拍と拍の間の音は、いま${off}個です。${a.offbeat}個以上にしましょう`) : yes(a.offbeat ? `拍と拍の間に${off}個あります` : `${l.length}個の音を置きました`);
  },
  /** チョップと伴奏が、1つのフレーズとして一緒に鳴った */
  chopSong: (c, a) => { const r = covered(c.p, 0, a.bars * 3840); for (const t of ['chops', ...a.with as string[]]) if (r > .5 && !(c.p.seq.some(s => s.track === id(c, t)) && (c.p.peak[id(c, t)] ?? 0) > AUDIBLE)) return no(`「${name(c.doc, id(c, t))}」の音が出ていません。ミュートとソロを確かめましょう`); return r >= .95 ? yes('チョップと伴奏が、一緒に鳴りました') : no(r > 0 ? `${Math.round(r * 100)}% 再生しました` : undefined); },

  // ---- 03 動画 ----
  videoDialog: c => c.ui.dialog?.type === 'import' && c.ui.dialog.files?.[0]?.name === 'practice-video.webm' || c.vars.video ? yes('練習動画を読み込みました') : CHECKS.videoImported(c, {}),
  videoImported: c => { const r = result(c, x => x.path === '/media/import' && x.result?.has_video)?.result; if (!r) return c.vars.video ? yes('練習動画は登録済みです') : no(); if (r.name !== 'practice-video') return no('別の動画です。「読み込み直す」で練習動画を選びましょう'); if (r.stream !== 0) return no('クリックだけの音声が選ばれました。もう一度読み込み、1番の「Five sounds」を選びましょう'); c.set('video', r.id); return yes(`「${r.name}」を登録しました`); },
  videoOpen: c => c.vars.video && c.ui.dialog?.type === 'video' && c.ui.dialog.media.id === c.vars.video ? yes('開きました') : no(),
  videoRange: c => { const r = c.p.signals.videoRange, m = c.ui.dialog?.media; if (!r || !m) return no(); if (r.media !== c.vars.video) return no('別の動画を開いています。読み込んだ練習動画を開きましょう'); const n = r.end - r.start; if (n >= .1 && partial(c, n)) c.set('range', r); return n >= .1 && partial(c, n) ? yes(`${r.start.toFixed(3)}〜${r.end.toFixed(3)} 秒を選んでいます`) : no(n < .1 && n > 0 ? '短すぎます。もう少し広く選びましょう' : undefined); },
  videoHeard: c => { const p = c.p.signals.videoPlay; const r = c.p.signals.videoRange; if (!p || p.media !== c.vars.video) return no(); if (!partial(c, p.end - p.start)) return no('動画全体を再生しました。波形をドラッグして、1つ分の音を選びましょう'); return r && (Math.abs(r.start - p.start) > 1e-4 || Math.abs(r.end - p.end) > 1e-4) ? no('範囲が変わりました。もう一度「範囲を再生」を押しましょう') : yes('選んだ範囲を最後まで再生しました'); },
  videoSaved: c => {
    const x = result(c, a => a.path === `/media/${c.vars.video}/slice`); if (!x) return no(); const s = x.result.source, a = x.body.start_frame, b = x.body.end_frame; if (!partial(c, (b - a) / 48000)) return no('動画全体が保存されました。波形で1つ分の音を選んで、もう一度保存しましょう');
    if (s?.start_frame !== a || s?.end_frame !== b || x.result.frames !== b - a) return no('選んだ範囲と保存された長さが一致しません'); c.set('sample', x.result.id); return yes(`${a}〜${b} フレームを、同じ長さのサンプルとして保存しました`);
  },
  previewed: (c, a) => { const k = c.vars[a.var] ?? c.materials[a.material]?.media_id; return k && c.p.previews.some(p => p.key === k) ? yes('試聴しました') : no(); },

  // ---- 04 自動分割 ----
  slicerOpen: c => c.ui.slicerSession === c.refs.session && c.slice?.media_id === c.materials.five.media_id ? yes('スライサーを開きました') : no(elsewhere(c)),
  slices: (c, a) => {
    const m = c.materials.five; if (elsewhere(c)) return no(elsewhere(c)); if (!c.slice || c.slice.media_id !== m.media_id) return no(); const s = slicing(c.slice.slices, m.sounds!, m.noise), n = c.base.slices?.length ?? 0, head = `候補: ${n === s.count ? `${s.count}個` : `${n}個 → ${s.count}個`}`;
    if (a.goal === 'all') return s.found === 5 ? yes(`${head}。5つの音をすべて拾えました`) : no(`${head}。拾えた音は${s.found}/5`);
    if (s.found < 5) return no(`${head}。拾えていない音があります(${s.found}/5)。線を下げましょう`); if (s.noise) return no(`${head}。小さな雑音も拾っています。線を少し上げましょう`);
    if (a.goal === 'clean') return yes(`${head}。雑音は入っていません${s.split >= 0 ? '。1つ多い分は、次の手順で直します' : ''}`);
    if (s.joined) return no(`${head}。隣の音とつながっています。Min Silenceを短くしましょう`); if (s.split >= 0) return no(`${head}。${s.split + 1}番の音が途中で分かれています`); return s.count === 5 ? yes(`${head}。ちょうど5つです`) : no(head);
  },
  edgeMoved: c => {
    if (elsewhere(c)) return no(elsewhere(c)); if (!c.slice) return no(); const u = uneven(c); if (u) return u;
    // vars.cuts は、検出された直後の開始位置。スライダーで切り直しても、手で動かした分だけを数える
    const first = (s: { id: string; start_frame: number }): number => c.vars.cuts?.[s.id] ?? s.start_frame, all = c.slice.slices.filter(s => first(s) - s.start_frame >= 240), mv = all.filter(s => c.materials.five.sounds!.some(q => overlap(s.start_frame, s.end_frame, q.start, q.end) > 480 && first(s) - q.start >= 240));
    if (!mv.length) return no(all.length ? `${all[0].index + 1}番は、初めから頭が欠けていません。ゆっくり大きくなる音を探しましょう` : c.slice.slices.some(s => s.start_frame - first(s) >= 240) ? '後ろへ動いています。左(前)へ動かしましょう' : undefined);
    const h = mv.find(s => c.p.previews.some(p => p.key === c.slice!.media_id && Math.abs(p.start - s.start_frame) < 4)); return h ? yes(`${h.index + 1}番の頭を${((first(h) - h.start_frame) / 48).toFixed(0)} ms前へ動かして試聴しました`) : no(`${mv[0].index + 1}番の頭を動かせました。試聴して、頭が戻ったか聴きましょう`);
  },
  mapMode: (c, a) => elsewhere(c) ? no(elsewhere(c)) : uneven(c) ?? (c.mapMode === a.mode ? yes('選びました') : no()),
  padsMapped: c => {
    let best = 0, bad: string | undefined; for (const [i, s] of Object.entries(c.doc.samplers)) { if (c.base.doc.samplers[i]) continue; const z = Object.values(s.zones), keys = new Map<number, number>(); for (const q of z) { const n = soundOf(c, q); if (n && q.key_low === q.key_high) keys.set(n, q.key_low); } best = Math.max(best, keys.size); if (keys.size === 5 && new Set(keys.values()).size === 5) { const t = Object.entries(c.doc.tracks).find(([, x]) => x.sampler_id === i); if (!t) continue; if (!s.params.drum_mode) { bad = '割り当て方を「ドラムパッド」にして作り直しましょう'; continue; } if (z.length > 5) { bad = `5つの音のほかに、${z.length - 5}個の余分なパッドがあります。分割は5つになったので、もう一度「サンプラーを作成」を押しましょう`; continue; } c.set('pads', t[0]); return yes('5つの音が、別々のパッドに入りました'); } }
    const u = uneven(c); if (u) return u; // 作り直す前に、分割を直す
    return no(bad ?? (best ? `前に作ったパッドに入ったのは${best}/5です。もう一度「サンプラーを作成」を押しましょう` : undefined));
  },
  padsPlayed: (c, a) => { const t = c.vars.pads, s = c.doc.samplers[c.doc.tracks[t]?.sampler_id ?? '']; if (!s) return no(); const z = Object.values(s.zones), n = new Set(c.p.live.filter(l => l.track === t && l.peak > AUDIBLE).map(l => l.pitch).filter(p => z.some(q => q.key_low === p && soundOf(c, q)))); return n.size >= a.n ? yes(`${n.size}種類のパッドを鳴らしました`) : no(n.size ? `${n.size}種類。別のパッドも押しましょう` : undefined); },

  // ---- 05 音程 ----
  pitch: (c, a) => {
    const want = (a.media as string[]).map(k => c.materials[k].media_id), x = result(c, r => r.path === '/analysis/pitch' && want.includes(mediaOf(c, r.body)))?.result, any = result(c, r => r.path === '/analysis/pitch')?.result;
    if (!x) return no(any ? '別の素材を解析しました。案内しているクリップを選びましょう' : undefined);
    if (a.expect === 'ok') return x.status === 'ok' && x.midi_note === a.note ? yes(`${x.note} / ${x.frequency_hz.toFixed(1)} Hz / ${x.cents >= 0 ? '+' : ''}${x.cents.toFixed(1)} セント`) : no('音程が決まりませんでした。範囲の選択を外して、全体を解析しましょう'); return x.status !== 'ok' && x.midi_note === null ? yes('判定不能。ない音程を、ないと答えました') : no();
  },
  track: (c, a) => c.ui.trackId === id(c, a.track) ? yes('選びました') : no(),
  clip: (c, a) => c.ui.clipIds.length === 1 && c.ui.clipIds[0] === id(c, a.clip) ? yes('選びました') : no(),
  root: (c, a) => { const z = Object.values(c.doc.samplers[id(c, a.sampler)]?.zones ?? {})[0]; return z?.root_note === a.note ? yes('ルート音をA4に合わせました') : no(z && `今のルート音は ${z.root_note} 番です。A4は69番です`); },
  octave: (c, a) => { const t = id(c, a.track), z = Object.values(c.doc.samplers[id(c, a.sampler)]?.zones ?? {})[0]; if (!z) return no(); const h = (p: number) => c.p.live.some(l => l.track === t && l.pitch === p && l.peak > AUDIBLE), x = h(z.root_note), y = h(z.root_note + 12); return x && y ? yes('基準の音と、1オクターブ上の両方が鳴りました') : no(x ? '次は1オクターブ上(12鍵 右)です' : y ? '基準の音(色の付いた鍵)も弾きましょう' : undefined); },

  // ---- 06 ピアノとドラム ----
  /** 一度飛ばした後に導入した時も、弱奏・強奏の手順が現れるようにする */
  ready: (c, a) => { const r = c.vars['ready:' + a.id]; if (r) c.set('piano', true); return r ? yes('導入済みです') : no(r === false ? 'まだ導入されていません' : '導入の状態を確認しています'); },
  /** 強さで別の録音に切り替わったことを、実際に鳴った録音の層で確かめる */
  layer: (c, a) => {
    if (packOf(tr(c, a.track))?.instrument_id !== a.id) return no('「ピアノ」の音源が別のものに替わっています。実録ピアノに戻しましょう(Ctrl+Z)');
    const v = c.p.voices.filter(x => x.track === id(c, a.track) && x.source !== 'synth' && !x.source.startsWith('media:')), lo = v.filter(x => x.layer <= 1), hi = v.filter(x => x.layer > 1);
    const l = c.p.live.filter(x => x.track === id(c, a.track)).at(-1); if (l && l.peak < AUDIBLE && !v.some(x => x.pitch === l.pitch && x.vel === l.vel) && !(a.which === 'soft' ? lo : hi).length) return no('押した時、録音はまだ読み込み中でした。左下の「読み込み中」が消えたら、もう一度押しましょう');
    if (a.which === 'soft') { if (lo.length) c.set('soft', lo.at(-1)!.source); return lo.length ? yes(`弱い録音(${lo.at(-1)!.source})が鳴りました`) : no(hi.length ? '強い録音が鳴りました。「強さ」を下げましょう' : undefined); }
    return hi.length ? yes(`強い録音(${hi.at(-1)!.source})に切り替わりました`) : no(lo.length ? 'まだ弱い録音です。「強さ」を100以上にして、鍵の下の方を押しましょう' : undefined);
  },
  choked: (c, a) => { const t = id(c, a.track); return c.p.chokes.some(x => x.track === t && x.pad === a.pad && x.by === a.by) ? yes('開いたハットが止まりました') : no(c.p.voices.some(v => v.track === t && v.pad === a.pad) ? '開いたハットの音が残っているうちに、クローズドハットを押しましょう' : undefined); },
  padReplaced: (c, a) => { const p = packOf(tr(c, a.track))?.pads ?? {}, o = packOf(was(c, a.track))?.pads ?? {}, k = Object.keys(p).find(i => p[i]?.media_id && p[i].media_id !== o[i]?.media_id); if (!k) return no(); c.set('pad', k); return yes('自分の素材に差し替わりました'); },
  replacedPlayed: (c, a) => { const t = id(c, a.track), m = packOf(tr(c, a.track))?.pads?.[c.vars.pad]?.media_id; if (!m) return no('差し替えが元に戻っています。「戻る」を押して、もう一度差し替えましょう'); return c.p.voices.some(v => v.track === t && v.pad === c.vars.pad && v.source === 'media:' + m) ? yes('差し替えた音が鳴りました') : no(c.p.voices.some(v => v.track === t) ? '別のパッドです。差し替えたパッドを押しましょう' : undefined); },

  // ---- 07・08 音作り ----
  /** lo・hi があれば、レッスン開始時から変わっていて、その範囲に入っていること。無ければ、手順を始めた時からの変化の大きさ */
  param: (c, a) => {
    const p = packOf(tr(c, a.track)), q = packOf(was(c, a.track)); if (!p || !q) return no(); const v = Number(p.params[a.key]);
    if (a.want) { const o = Number(c.vars.orig?.[id(c, a.track)]?.[a.key] ?? q.params[a.key]), s = `${fmt(o)} → ${fmt(v)}`; return Math.abs(v - o) < 1e-6 ? no() : v >= (a.lo ?? -Infinity) - 1e-6 && v <= (a.hi ?? Infinity) + 1e-6 ? yes(s) : no(`${s}。${a.want}`); }
    const d = v - Number(q.params[a.key]); return Math.abs(d) >= a.min - 1e-6 && (!a.dir || Math.sign(d) === a.dir) ? yes(`${fmt(q.params[a.key])} → ${fmt(p.params[a.key])}`) : no(Math.abs(d) > 1e-6 ? `${fmt(q.params[a.key])} → ${fmt(p.params[a.key])}。${a.dir && Math.sign(d) !== a.dir ? '反対の向きへ' : 'もう少し大きく'}動かしましょう` : undefined);
  },
  /** 指定したトラックの音が、この手順の間に再生された */
  trackPlayed: (c, a) => { const t = id(c, a.track), ok = c.p.seq.some(s => s.track === t) && (c.p.peak[t] ?? 0) > AUDIBLE; return ok ? yes('再生して聴けました') : no(c.audio.playing && c.doc.tracks[t]?.mute ? `「${name(c.doc, t)}」がミュートされています` : undefined); },
  presetSaved: (c, a) => { const all = (x: Ctx['p']['api'][number]) => x.path === '/presets' && String(x.body?.kind).startsWith('pack:'), k = packOf(tr(c, a.track))?.instrument_id, r = result(c, x => all(x) && x.body.kind === 'pack:' + k)?.result; if (!r && result(c, all)) return no(`別の音源の音色を保存しました。「${tr(c, a.track)?.name}」を選んで保存しましょう`); return r ? yes(`「${r.name}」を保存しました。音源一覧の「自作」から使えます`) : no(); },
  compared: (c, a) => { const { A, B } = c.p.ab, [x, y] = (a.names ?? ['調整後', '加工前']) as [string, string]; return A[1] > AB_N && B[1] > AB_N ? quiet(c) ? no(QUIET) : yes(abText(c, x, y)) : no(`${x} ${Math.min(100, Math.round(A[1] / AB_N * 100))}% / ${y} ${Math.min(100, Math.round(B[1] / AB_N * 100))}% を測りました。再生しながら、両方を聴きましょう`); },
  matched: (c, a) => { const { A, B } = c.p.ab; if (A[1] <= AB_N || B[1] <= AB_N) return no(`調整後 ${Math.min(100, Math.round(A[1] / AB_N * 100))}% / 加工前 ${Math.min(100, Math.round(B[1] / AB_N * 100))}% を測りました。再生しながら、両方を聴きましょう`); if (quiet(c)) return no(QUIET); return Math.abs(rmsDb(A) - rmsDb(B)) <= a.db ? yes(abText(c)) : no(`${abText(c)}。枠の中の「音量」を${rmsDb(A) > rmsDb(B) ? '下げ' : '上げ'}て、${a.db} dB以内に揃えましょう`); },

  // ---- 09 ミックス。ソロや音量を変えると、それまでに聴いた記録は消える(store.ts) ----
  soloed: (c, a) => { const t = id(c, a.track), o = Object.entries(c.doc.tracks).find(([i, x]) => x.solo && i !== t); return c.doc.tracks[t]?.solo ? o ? no(`「${o[1].name}」もソロになっています。そちらは解除しましょう`) : c.p.cover.size >= HEAR && (c.p.peak[t] ?? 0) > AUDIBLE ? yes('このトラックだけを聴きました') : no(c.doc.tracks[t].mute ? 'ソロになりましたが、ミュートも付いています。「M」を押して解除しましょう' : 'ソロになりました。再生して聴きましょう') : no(o && `「${o[1].name}」がソロになっています。「${name(c.doc, t)}」の「S」を押しましょう`); },
  muted: (c, a) => { const t = id(c, a.track), o = Object.entries(c.doc.tracks).find(([i, x]) => x.mute && i !== t); if (Object.values(c.doc.tracks).some(x => x.solo)) return no('ソロが残っています。「S」を押して解除しましょう'); return c.doc.tracks[t]?.mute ? o ? no(`「${o[1].name}」もミュートされています。そちらは解除しましょう`) : c.p.cover.size >= HEAR && (c.p.peak[c.refs.master] ?? 0) > AUDIBLE ? yes('ミュートして聴きました') : no('ミュートになりました。先頭から再生して聴きましょう') : no(o && `「${o[1].name}」がミュートされています。「${name(c.doc, t)}」の「M」を押しましょう`); },
  clearSolo: c => { const s = Object.values(c.doc.tracks).filter(t => t.solo || t.mute); return s.length ? no(`まだ「${s.map(t => t.name).join('、')}」がソロかミュートです`) : yes('全部のトラックが聴こえる状態です'); },
  mix: (c, a) => { const t = tr(c, a.track), o = was(c, a.track); if (!t || !o) return no(); const d = (a.key === 'pan' ? t.pan : t.volume_db) - (a.key === 'pan' ? o.pan : o.volume_db); return Math.abs(d) >= a.min && (!a.dir || Math.sign(d) === a.dir) ? yes(a.key === 'pan' ? `パン ${Math.round(o.pan * 100)} → ${Math.round(t.pan * 100)}` : `${o.volume_db.toFixed(1)} → ${t.volume_db.toFixed(1)} dB`) : no(Math.abs(d) > .001 ? a.dir && Math.sign(d) !== a.dir ? '下がりました。反対に、上へ動かしましょう' : 'もう少し動かしましょう' : moved(c, id(c, a.track), a.key === 'pan' ? 'pan' : 'volume_db')); },
  send: (c, a) => { const s = Object.values(tr(c, a.track)?.sends ?? {}).find(x => x.target === id(c, a.to)), o = Object.entries(c.doc.tracks).find(([i, x]) => i !== id(c, a.track) && Object.keys(x.sends).length > Object.keys(c.base.doc.tracks[i]?.sends ?? {}).length); return s && s.level_db > -50 ? yes(`リバーブへ ${s.level_db.toFixed(1)} dBで送っています`) : no(s ? 'センド量を上げましょう' : o && `「${o[1].name}」に付きました。「${name(c.doc, id(c, a.track))}」の列を選んでから、もう一度行いましょう`); },
  mixChecked: (c, a) => {
    if (Object.values(c.doc.tracks).some(t => t.solo)) return no('ソロが残っています。解除してから全体を聴きましょう'); const u = Object.values(c.doc.tracks).find(t => t.mute); if (u) return no(`「${u.name}」がミュートされています。解除してから全体を聴きましょう`); const r = covered(c.p, 0, a.bars * 3840), pk = c.p.peak[c.refs.master] ?? 0;
    return r > .95 && c.p.cover.has(a.bars * 16 - 1) && pk > AUDIBLE ? yes(`マスターの最大 ${(20 * Math.log10(pk)).toFixed(1)} dBFS。クリップ${pk > 1 ? 'あり(0 dBFSを超えました)。マスターのフェーダーを0 dBに下げ、先頭から聴き直すと直ります' : 'なし'}`) : no(r > 0 ? `${Math.round(r * 100)}% 再生しました${c.audio.playing ? '' : `。先頭に戻して、${a.bars}小節を続けて再生しましょう`}` : undefined);
  },

  // ---- 10 AI ----
  mcpChoice: c => c.vars.ai === false ? yes('「操作のデモ」で進みます(AI接続済みの実習とは分けて記録します)') : c.vars.ai ? yes(`MCPサーバーが応答しました(${c.vars.mcpTools}個のツール)`) : no(c.vars.mcpError),
  copied: c => c.vars.copied ? yes('コピーしました') : no(),
  aiEdited: c => c.vars.tx ? yes(`${c.vars.ai ? 'AI' : '操作のデモ'}の編集を見つけました: ${c.vars.txLabel}`) : no(c.vars.txNote),
  txViewed: c => result(c, x => x.path.endsWith('/history/' + c.vars.tx)) ? yes('変更前(赤)と変更後(緑)を確かめました') : no(),
  undone: (c, a) => { const v = c.vars.before, t = tr(c, a.track), p = packOf(t); if (!v || !p) return no(); const same = Math.abs(Number(p.params.decay_ms) - v.decay) < 1e-6 && Math.abs(t!.volume_db - v.volume) < 1e-6; return same && c.vars.txUndone ? yes('1回で、編集前の値に戻りました') : no(c.vars.txUndone ? '値が編集前と違います。他の編集も戻しましょう' : undefined); },

  // ---- 11 書き出し ----
  dialog: (c, a) => c.ui.dialog?.type === a.type ? yes('開きました') : no(),
  exportOptions: (c, a) => { const o = c.p.signals.exportOptions; if (c.ui.dialog?.type !== 'export' || !o) return no(); const bad = [o.range !== a.range && '範囲を「ループ範囲」に', o.format !== 'wav24' && '形式を「WAV 24bit PCM」に', o.sample_rate !== 48000 && 'サンプルレートを48000 Hzに', o.stems && '「トラックごとに書き出す」をオフに'].filter(Boolean); return bad.length ? no(`${bad.join('、')}しましょう`) : yes('ループ範囲 / WAV 24bit PCM / 48000 Hz'); },
  exported: c => c.vars.wav?.ok ? yes(c.vars.wav.text) : no(c.vars.wav?.text),
  reimported: c => { const r = result(c, x => x.path === '/media/import')?.result; if (!r) return no(); if (c.vars.same?.id !== r.id) return no(c.vars.wav?.url ? '読み込んだファイルを確かめています' : '先に書き出しを行いましょう'); if (!c.vars.same.ok || r.frames !== c.vars.wav?.frames) return no('別のファイルを読み込みました。書き出したWAVを選びましょう'); c.set('back', r.id); return yes('書き出したファイルを、同じ中身・同じ長さで読み込めました'); },

  // ---- 12 オートメーション。点を変えると、それまでに聴いた記録は消える(store.ts) ----
  lane: (c, a) => { const t = id(c, a.track), now = c.ui.showAutomation?.[t]; if (now === a.key) return yes(`「${PARAM[a.key]}」の欄が開きました`); const o = Object.entries(c.ui.showAutomation ?? {}).find(([i, k]) => k && i !== t && c.doc.tracks[i]); return no(now ? `欄が開きました。欄の左の選択を「${PARAM[a.key]}」に変えましょう` : o && `「${name(c.doc, o[0])}」の欄が開きました。「${name(c.doc, t)}」の「A」を押しましょう`); },
  /** 3小節目の頭に、聴こえる高さの点が1つある */
  autoPoint: (c, a) => {
    const t = id(c, a.track), p = autoOf(c.doc, t, 'volume'), n = p.filter(inBar3), o = n.find(q => q.value >= -24 && q.value <= -3); if (o) return yes(`3小節目の頭に、${o.value.toFixed(1)} dBの点を置きました`);
    return no(!p.length ? astray(c, t, 'volume') : !n.length ? '点の場所が違います。3小節目の頭まで、横へドラッグしましょう' : n[0].value < -24 ? '点が低すぎます。欄の上の方へドラッグしましょう' : '点が高すぎて、音が大きくなります。少し下へドラッグしましょう');
  },
  /** 始まりが小さく、3小節目に向かって少しずつ大きくなる線 */
  fadeIn: (c, a) => {
    const t = id(c, a.track), p = autoOf(c.doc, t, 'volume'); if (p.length < 2) return no(astray(c, t, 'volume') ?? (p.length ? undefined : '点がありません。前の手順に戻って、1つ目の点を置きましょう')); const [x, m, y] = [0, 3840, 7680].map(k => automationAt(p, k));
    if (x > -36) return no('始まりがまだ大きめです。左端の点を、欄の下の方へドラッグしましょう'); if (y < -24) return no('3小節目の音が小さすぎます。3小節目の頭の点を、上へドラッグしましょう'); if (y > -3) return no('3小節目の音が大きすぎます。3小節目の頭の点を、少し下へドラッグしましょう');
    return m >= x + 6 && m <= y - 3 ? yes(`${x.toFixed(1)} dBから ${y.toFixed(1)} dBへ、だんだん大きくなる線です`) : no('少しずつ大きくなる線になっていません。左端と3小節目の頭の、2つの点だけにしましょう');
  },
  /** 線のとおりに、始めが小さく、3小節目が大きく鳴った */
  fadeHeard: (c, a) => { const f = CHECKS.fadeIn(c, a); if (!f.ok) return f; const t = id(c, a.track), x = loud(c, t, 1), y = loud(c, t, 8); if (c.audio.playing && c.doc.tracks[t]?.mute) return no(`「${name(c.doc, t)}」がミュートされています`); return x === undefined || y === undefined ? no(x === undefined && y === undefined ? undefined : '先頭から、3小節目まで続けて再生しましょう') : y > AUDIBLE && x < y * .25 ? yes('始めは小さく、3小節目で大きく鳴りました') : no('音の大きさの違いを確かめられませんでした。ミュートや音量を確かめて、もう一度再生しましょう'); },
  /** 左から右へ動く線を作り、そのとおりに鳴った */
  sweep: (c, a) => {
    const t = id(c, a.track), p = autoOf(c.doc, t, 'pan'); if (!p.length) return no(astray(c, t, 'pan')); const [x, m, y] = [0, 3840, 7680].map(k => automationAt(p, k));
    if (p.length < 2) return no(x < 0 ? '次は、3小節目の頭の上の方をクリックしましょう' : '次は、1小節目の左端の下の方をクリックしましょう');
    if (x > -.5) return no('始まりの点を、もっと下へドラッグしましょう'); if (!p.some(q => inBar3(q) && q.value >= .5)) return no('右の点を、3小節目の頭の上の方に合わせましょう'); if (m > y - .2) return no('途中の点を消して、左端と3小節目の頭の2つだけにしましょう');
    const l = c.p.level[`${t}:1`], r = c.p.level[`${t}:8`]; if (!l || !r) return no(l || r ? '先頭から、3小節目まで続けて再生しましょう' : '線ができました。先頭から再生して聴きましょう'); return l[0] > AUDIBLE && r[1] > AUDIBLE && l[0] > l[1] * 1.1 && r[1] > r[0] * 1.1 ? yes('左から右へ動いて鳴りました') : no('左右の違いを確かめられませんでした。ミュートを確かめて、もう一度再生しましょう');
  },
  /** 点を増やさずに、2小節目の頭へ動かした */
  autoMoved: (c, a) => {
    const t = id(c, a.track), p = autoOf(c.doc, t, 'pan'), o = autoOf(c.base.doc, t, 'pan'); if (p.length > o.length) return no('点が増えました。Ctrl+Zで戻してから、点の上を押してドラッグしましょう');
    if (p.some(q => q.tick >= 2880 && q.tick <= 4800 && q.value >= .3 && !o.some(x => x.tick === q.tick))) return yes('点が動きました。右へ着くのが、1小節早くなります'); if (p.length < o.length) return no('点が消えました。Ctrl+Zで戻しましょう'); return no(JSON.stringify(p) !== JSON.stringify(o) ? 'もう少しです。2小節目の頭の、上の方まで動かしましょう' : astray(c, t, 'pan'));
  },
  autoRemoved: (c, a) => { const t = id(c, a.track), n = autoOf(c.doc, t, 'pan').length, o = autoOf(c.base.doc, t, 'pan').length; return n < o ? yes(n ? `点が${o}個から${n}個になりました` : '点が全部消えました。左右は、パンのつまみの値に戻ります') : no(n > o ? '点が増えました。Ctrl+Zで戻してから、点の真上をAlt+クリックしましょう' : astray(c, t, 'pan')); },
};
/** 判定が扱うオートメーションの対象の、画面での呼び名 */
const PARAM: Record<string, string> = { volume: '音量', pan: 'パン' };
const autoOf = (d: Project, t: string, k: string) => d.tracks[t]?.automation?.[k] ?? [];
/** 3小節目の頭の、前後半小節 */
const inBar3 = (q: { tick: number }) => q.tick >= 5760 && q.tick <= 9600;
/** 案内した欄が閉じている時や、別の欄に点を置いた時の言葉 */
const astray = (c: Ctx, t: string, k: string): string | undefined => {
  for (const [i, x] of Object.entries(c.doc.tracks)) for (const q in x.automation ?? {}) if ((i !== t || q !== k) && JSON.stringify(x.automation[q]) !== JSON.stringify(autoOf(c.base.doc, i, q))) return i === t ? `「${PARAM[q] ?? '別の項目'}」に点が入りました。Ctrl+Zで戻し、欄の左の選択を「${PARAM[k]}」にしましょう` : `「${x.name}」に点が入りました。Ctrl+Zで戻し、「${name(c.doc, t)}」の欄に置きましょう`;
  const now = c.ui.showAutomation?.[t]; return now === k ? undefined : now ? `欄の左の選択を「${PARAM[k]}」にしましょう` : `欄が閉じています。「${name(c.doc, t)}」の「A」を押し、「${PARAM[k]}」を選びましょう`;
};
const loud = (c: Ctx, t: string, beat: number) => { const x = c.p.level[`${t}:${beat}`]; return x && Math.max(...x); };
/** 半拍ぶん(240tick刻みで2つ)以上の再生を「聴いた」とみなす */
const HEAR = 2;
/** 目的のトラックの代わりに動かされた、別のトラック */
const moved = (c: Ctx, t: string, k: 'pan' | 'volume_db') => { const o = Object.entries(c.doc.tracks).find(([i, x]) => i !== t && c.base.doc.tracks[i] && x[k] !== c.base.doc.tracks[i][k]); return o && `「${o[1].name}」が動きました。「${name(c.doc, t)}」の列を動かしましょう`; };
const fmt = (v: unknown) => typeof v === 'number' ? String(+v.toFixed(2)) : String(v);
/** ミュートなどで聞こえない時は、聴き比べたことにしない */
const quiet = (c: Ctx) => rmsDb(c.p.ab.A) < -60 || rmsDb(c.p.ab.B) < -60, QUIET = '音がほとんど出ていません。トラックのミュートや音量を確かめましょう';
const abText = (c: Ctx, a = '調整後', b = '加工前') => `${a} ${rmsDb(c.p.ab.A).toFixed(1)} dB / ${b} ${rmsDb(c.p.ab.B).toFixed(1)} dB`;
/** 解析の依頼は素材かクリップで来る */
const mediaOf = (c: Ctx, b: any): string => b?.media_id ?? (c.doc.clips[b?.clip_id] as AudioClip | undefined)?.media_id ?? '';

/** WAVの中身を実際に読み、形式・長さ・無音でないことを確かめる */
export function verifyWav(b: ArrayBuffer, want: { bits: number; rate: number; frames: number }) {
  const v = new DataView(b), tag = (i: number) => String.fromCharCode(...new Uint8Array(b, i, 4)); if (b.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return { ok: false, frames: 0, text: 'WAVファイルではありません' };
  let fmt: { pcm: boolean; ch: number; rate: number; bits: number } | null = null, at = 0, size = 0;
  for (let i = 12; i + 8 <= b.byteLength;) { const n = v.getUint32(i + 4, true), k = tag(i); if (k === 'fmt ' && i + 24 <= b.byteLength) { const f = v.getUint16(i + 8, true); fmt = { pcm: f === 1 || (f === 0xfffe && i + 34 <= b.byteLength && v.getUint16(i + 32, true) === 1), ch: v.getUint16(i + 10, true), rate: v.getUint32(i + 12, true), bits: v.getUint16(i + 22, true) }; } if (k === 'data') { at = i + 8; size = Math.min(n, b.byteLength - at); break; } i += 8 + n + (n & 1); }
  if (!fmt?.ch || !at) return { ok: false, frames: 0, text: 'WAVの形式を読み取れません' };
  const bytes = fmt.bits / 8, frames = Math.floor(size / bytes / fmt.ch); let pk = 0; if (fmt.bits === 24) for (let i = at; i + 3 <= at + size; i += 3) pk = Math.max(pk, Math.abs((v.getUint8(i) | v.getUint8(i + 1) << 8 | v.getInt8(i + 2) << 16) / 8388608));
  const bad = [!fmt.pcm || fmt.bits !== want.bits ? `${fmt.bits}bit${fmt.pcm ? '' : '(PCM以外)'}になっています` : '', fmt.rate !== want.rate ? `${fmt.rate} Hzになっています` : '', frames < want.frames ? '選んだ範囲より短くなっています' : '', !bad24(fmt.bits) && pk <= 1e-4 ? '無音です' : ''].filter(Boolean);
  return { ok: !bad.length, frames, text: bad.length ? bad.join('、') : `${fmt.rate} Hz / ${fmt.bits} bit PCM / ${(frames / fmt.rate).toFixed(2)} 秒 / 最大 ${(20 * Math.log10(pk)).toFixed(1)} dBFS` };
}
const bad24 = (bits: number) => bits !== 24;
