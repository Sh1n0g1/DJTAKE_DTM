import { useEffect, useMemo, useRef, useState } from 'react';
import { audio } from '../audio/engine.ts';
import { useT } from '../i18n.ts';
import { useProject } from '../stores/project.ts';
import { setUI, toast, useUI } from '../stores/ui.ts';
import { sections, sheet } from './lyrics.ts';
/** 曲の歌詞を、クリップ(セクション)ごとに縦1列で並べる。下部パネルの右に、タブと関係なく出しておく */
export function Lyrics() {
  const T = useT(), doc = useProject(s => s.doc)!, clipIds = useUI(s => s.clipIds), list = useMemo(() => sections(doc), [doc]), many = new Set(list.map(s => s.track)).size > 1, [now, setNow] = useState(''), box = useRef<HTMLDivElement>(null), line = useRef<HTMLButtonElement>(null);
  // 再生中の行を示す
  useEffect(() => { const id = setInterval(() => { const k = audio.playing ? audio.tick() : -1, s = list.find(x => k >= x.start && k < x.end), i = s ? s.lines.findLastIndex(l => l.tick <= k) : -1; setNow(s && i >= 0 ? `${s.id}/${i}` : ''); }, 100); return () => clearInterval(id); }, [list]);
  // 行が変わった時だけ中央へ送る。その間は手で動かして先を読める
  useEffect(() => { const b = box.current, l = line.current; if (!now || !b || !l) return; const r = l.getBoundingClientRect(), q = b.getBoundingClientRect(); b.scrollTo({ top: b.scrollTop + r.top - q.top - (b.clientHeight - r.height) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [now]);
  const copy = () => navigator.clipboard.writeText(sheet(list)).then(() => toast(T('歌詞をコピーしました'), 'ok'), () => toast(T('コピーできませんでした'), 'error'));
  return <div className="flex-1 min-h-0 flex flex-col" data-testid="lyric-list"><div className="flex items-center gap-2 pl-2 h-7 bg-bar shrink-0"><b className="flex-1 truncate font-semibold" title={T('見出しで音符を開き、行でその位置へ移動します。「・」は歌詞のない音符です')}>{T('歌詞一覧')}</b>{!!list.length && <button className="btn !h-5" onClick={() => void copy()}>{T('全部コピー')}</button>}<button className="text-dim hover:text-ink px-2 h-full" aria-label={T('歌詞一覧を隠す')} title={T('歌詞一覧を隠す')} onClick={() => setUI({ showLyrics: false })}>×</button></div>
    {!list.length ? <p className="p-3 text-dim">{T('歌詞のあるクリップがありません。ピアノロールの「歌詞」で入力できます')}</p>
      : <div ref={box} className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-3" data-testid="lyric-scroll">{list.map(s => <section key={s.id} className="shrink-0"><h3><button className={`font-semibold text-left hover:text-accent ${clipIds.includes(s.id) ? 'text-accent' : ''}`} onClick={() => setUI({ clipIds: [s.id], trackId: s.track, lowerTab: 'piano' })}>[{s.name}]</button>{many && <span className="lbl ml-2">{doc.tracks[s.track].name}</span>}</h3>
        {s.lines.map((l, i) => { const on = now === `${s.id}/${i}`; return <button key={l.tick} ref={on ? line : undefined} aria-current={on || undefined} className={`flex gap-2 w-full text-left leading-6 hover:bg-bar ${on ? 'bg-sel' : ''}`} onClick={() => audio.seek(l.tick)}><span className="num text-dim w-8 shrink-0 text-right">{l.bar}</span><span>{l.text}</span></button>; })}</section>)}</div>}</div>;
}
