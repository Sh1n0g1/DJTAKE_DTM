/** 重なったテイクを段に並べ、範囲ごとに良い所を選ぶ。段の上をドラッグすると、その範囲でそのテイクだけが鳴る。 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { audio } from '../audio/engine.ts';
import { drawPeaks, getPeaks, onPeaks } from '../audio/peaks.ts';
import { Canvas, drag } from '../components/canvas.tsx';
import { useT } from '../i18n.ts';
import { snapTick } from '../shell/actions.ts';
import { compParts, takeLanes, type Lane } from '../shell/takes.ts';
import { cmd, exec, tempo, useProject } from '../stores/project.ts';
import { setUI } from '../stores/ui.ts';

const H = 30;
export function TakeLanes({ trackId }: { trackId: string }) {
  const t = useT(), d = useProject(s => s.doc)!, lanes = useMemo(() => takeLanes(d, trackId, tempo()), [d.clips, d.tempo_map, trackId]), [busy, setBusy] = useState(false), sel = useRef<{ lane: number; a: number; b: number } | null>(null), rev = useRef(0);
  useEffect(() => onPeaks(() => { rev.current++; }), []);
  if (!lanes.length) return <p className="lbl !whitespace-normal leading-4" data-tour="vocal-takes">{t('同じ場所で2回以上録ると、ここにテイクが段になって並び、良い所を選べます。')}</p>;
  const all = lanes.flatMap(l => l.clips), a = Math.min(...all.map(c => c.start)), b = Math.max(...all.map(c => c.end)), color = d.tracks[trackId].color, tm = tempo();
  const pick = async (l: Lane, s: number, e: number) => { const ps = compParts(l, s, e); if (!ps.length || busy) return; setBusy(true); try { const r = await exec(ps.map(p => cmd('comp_takes', { track_id: trackId, ...p })), t('テイクを選ぶ')); if (r) { const id = r.results[0]?.clip_id; if (id) setUI({ clipIds: [id] }); } } finally { setBusy(false); } };
  const play = (l: Lane) => { const f = l.clips[0]; if (f.c.stretch !== 1 || f.c.pitch) return; const s = Math.min(...l.clips.map(p => p.c.offset)), e = Math.max(...l.clips.map(p => p.c.offset + p.c.length)); void audio.preview(f.c.media_id, s, e, { reverse: f.c.reverse, gainDb: f.c.gain_db }); };
  return <div className="flex flex-col gap-1" data-tour="vocal-takes" data-testid="vocal-takes"><p className="lbl !whitespace-normal leading-4">{t('段をドラッグした範囲で、そのテイクが鳴ります。クリックなら、その区切り全体です。ほかはミュートで残ります。')}</p>
    {lanes.map((l, i) => { const tick = (x: number, w: number) => a + Math.max(0, Math.min(1, x / w)) * (b - a), odd = l.clips[0].c.stretch !== 1 || !!l.clips[0].c.pitch; return <div key={l.key} className="flex items-stretch gap-1" style={{ height: H }}>
      <button className="btn !h-auto !px-1.5 w-9 shrink-0" disabled={odd} aria-label={t('テイク{n}だけを聴く', { n: i + 1 })} title={odd ? t('長さや音程を変えたテイクは、ここでは試聴できません。選んでから再生しましょう') : t('このテイクだけを、加工前の音で聴く')} onClick={() => play(l)}>▶{i + 1}</button>
      <div className="flex-1 min-w-0 bg-app rounded-[2px]"><Canvas data-testid="take-lane" className="cursor-text touch-none" tabIndex={0} role="button" aria-label={t('テイク{n}を選ぶ', { n: i + 1 })} aria-disabled={busy}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); void pick(l, a, b); } }}
        onPointerDown={e => { if (e.button || busy) return; const r = e.currentTarget.getBoundingClientRect(), p0 = tick(e.clientX - r.left, r.width); drag(e, dx => { if (Math.abs(dx) < 4) { sel.current = null; } else { const p1 = tick(e.clientX - r.left + dx, r.width); sel.current = { lane: i, a: snapTick(Math.min(p0, p1)), b: snapTick(Math.max(p0, p1)) }; } rev.current++; }, () => { const s = sel.current; sel.current = null; rev.current++; if (s && s.b > s.a) return void pick(l, s.a, s.b); const c = l.clips.find(k => p0 >= k.start && p0 < k.end); if (c && !s) void pick(l, c.start, c.end); }); }}
        keyOf={() => `${rev.current}|${audio.playing ? Math.round(audio.tick() / Math.max(1, b - a) * 1000) : ''}`}
        draw={(g, w, h) => {
          const X = (k: number) => (k - a) / (b - a) * w;
          for (const p of l.clips) { const x = X(p.start), z = Math.max(1, X(p.end) - x), on = !p.c.muted; g.fillStyle = on ? color : '#3D2340'; g.globalAlpha = on ? .35 : 1; g.fillRect(x, 1, z, h - 2); g.globalAlpha = 1; const k = getPeaks(p.c.media_id); g.fillStyle = on ? '#EBF0F2' : '#725773'; if (k) drawPeaks(g, k, p.c.offset, p.c.offset + p.c.length, x, 1, z, h - 2, { reverse: p.c.reverse }); if (on) { g.strokeStyle = '#00FFE1'; g.strokeRect(x + .5, 1.5, z - 1, h - 3); g.fillStyle = '#00FFE1'; g.font = '10px sans-serif'; g.fillText('●', x + 3, 11); } }
          const s = sel.current; if (s?.lane === i) { g.fillStyle = 'rgba(0,255,225,.25)'; g.fillRect(X(s.a), 0, X(s.b) - X(s.a), h); }
          if (audio.playing) { const q = X(audio.tick()); if (q >= 0 && q <= w) { g.fillStyle = '#66BB6A'; g.fillRect(q, 0, 1.5, h); } }
        }} /></div>
    </div>; })}
    <div className="flex justify-between num text-[10px] text-dim pl-10"><span>{tm.toSec(a).toFixed(1)} s</span><span>{t('● が鳴っているテイク')}</span><span>{tm.toSec(b).toFixed(1)} s</span></div></div>;
}
