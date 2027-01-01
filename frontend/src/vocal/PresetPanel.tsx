import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import { Loading } from '../components/Spinner.tsx';
import { openMenu, SEP } from '../components/controls.tsx';
import { t as L, useT } from '../i18n.ts';
import { prompt } from '../shell/actions.ts';
import { saveAs } from '../shell/MenuBar.tsx';
import { useProject } from '../stores/project.ts';
import { run, toast, useUI } from '../stores/ui.ts';
import { CHAIN } from './knobs.ts';
import { applyPreset, loadPresets, side, stopCompare, tryPreset, useVocal, type Preset, type Target } from './store.ts';

const nameOf = (p: Preset, ja: boolean) => ja ? p.name_ja : p.name;
/** 失敗は知らせ、終わったら一覧を読み直す */
const act = (f: Promise<unknown>, done?: string) => void run(f.then(async () => { await loadPresets(); if (done) toast(done, 'ok'); }));
export function SaveChain({ x }: { x: Target }) {
  const t = useT(), n = Object.values(x.effects).filter(e => !e.bypass && CHAIN.includes(e.type)).length;
  return <button className="btn self-start" data-tour="vocal-preset-save" disabled={!n} title={n ? t('オンになっている、ボーカル用のエフェクトの並びと設定を保存します') : t('先に、エフェクトを挿すかプリセットを選びましょう')} onClick={() => prompt(t('プリセット名'), t('わたしの声'), name => { if (!name.trim()) return; void run(api.post<Preset & { skipped: string[] }>('/vocal/presets', { name: name.trim(), ...x.ref }).then(async r => { await loadPresets(); toast(r.skipped?.length ? t('保存しました。ボーカル用でないエフェクトは含まれていません') : t('プリセットを保存しました'), 'ok'); })); })}>{t('いまの設定をプリセットに保存…')}</button>;
}
/** 適用の前後を、切り替えて聴き比べる */
export function CompareBar({ x }: { x: Target }) {
  const t = useT(), c = useVocal(s => s.compare), presets = useVocal(s => s.presets), ja = useUI(s => s.lang) === 'ja'; if (!c || c.at !== x.at) return null; const p = presets?.find(q => q.id === c.id);
  return <div className="flex flex-wrap items-center gap-1 rounded border border-warn px-2 py-1 bg-app" role="group" aria-label={t('聴き比べ')} data-tour="vocal-compare" data-testid="vocal-ab"><span className="lbl">{t('聴き比べ')}</span>
    <button className={'btn ' + (c.side === 'a' ? 'on' : '')} aria-pressed={c.side === 'a'} onClick={() => side('a')}>A: {t('当てる前')}</button><button className={'btn ' + (c.side === 'b' ? 'on' : '')} aria-pressed={c.side === 'b'} onClick={() => side('b')}>B: {p ? nameOf(p, ja) : c.name}</button>
    {!c.applied && p && <button className="btn primary" onClick={() => void applyPreset(x, p)}>{t('この声にする')}</button>}<button className="btn" onClick={stopCompare}>{c.applied ? t('閉じる') : t('やめる')}</button><span className="lbl">{c.applied ? c.side === 'a' ? t('試聴中です。曲にはBが入っています') : '' : t('まだ曲は変わっていません')}</span></div>;
}
export function PresetList({ x, compact = false }: { x: Target; compact?: boolean }) {
  const t = useT(), list = useVocal(s => s.presets), err = useVocal(s => s.presetError), cur = useProject(s => x.at === x.trackId ? s.doc?.tracks[x.trackId]?.vocal?.preset ?? null : null), cmp = useVocal(s => s.compare), ja = useUI(s => s.lang) === 'ja', [busy, setBusy] = useState(false);
  useEffect(() => { void loadPresets(); }, []);
  if (!list) return err ? <div className="flex items-center gap-2"><p className="text-rec">{t('プリセットを読み込めません')}: {err}</p><button className="btn" onClick={() => void loadPresets()}>{t('もう一度読み込む')}</button></div> : <Loading text={t('プリセットを読み込んでいます…')} />;
  const go = async (p: Preset) => { if (busy) return; setBusy(true); try { await applyPreset(x, p); } finally { setBusy(false); } };
  const menu = (p: Preset) => [{ label: t('曲を変えずに聴く'), onClick: () => tryPreset(x, p) }, { label: t('適用'), onClick: () => void go(p) }, SEP, { label: t('複製'), onClick: () => act(api.post(`/vocal/presets/${p.id}/duplicate`), t('複製しました')) },
    { label: t('名前を変更…'), disabled: p.builtin, title: p.builtin ? t('内蔵のプリセットは変えられません。複製してから変えましょう') : undefined, onClick: () => prompt(t('プリセット名'), p.name, n => { if (n.trim()) act(api.patch(`/vocal/presets/${p.id}`, { name: n.trim() })); }) },
    { label: t('JSONで書き出し'), onClick: () => void saveAs(`/vocal/presets/${p.id}/export`, `${p.name}.djtk-vocal.json`) }, SEP, { label: t('削除'), danger: true, disabled: p.builtin, title: p.builtin ? t('内蔵のプリセットは消せません') : undefined, onClick: () => { if (confirm(L('「{n}」を削除しますか？ 元に戻せません', { n: p.name }))) act(api.del(`/vocal/presets/${p.id}`)); } }];
  const card = (p: Preset) => { const on = cur === p.id, trying = cmp?.at === x.at && !cmp.applied && cmp.id === p.id; return <div key={p.id} className={`flex rounded border bg-bar min-w-0 ${on ? 'border-accent' : trying ? 'border-warn' : 'border-grid'}`} data-tour={'vocal-preset-' + p.id}>
    <button className="flex-1 min-w-0 text-left px-2 py-1 hover:bg-[#583059] rounded-l" aria-pressed={on} disabled={busy} title={t('押すと、この声にします。Ctrl+Zで戻せます')} onClick={() => void go(p)}><span className="block font-semibold truncate">{on ? '✓ ' : ''}{nameOf(p, ja)}{ja && p.builtin && !compact && <span className="lbl font-normal"> {p.name}</span>}</span><span className="block text-dim text-[11px] leading-[14px] line-clamp-2">{t(p.description_ja) || (p.builtin ? '' : t('自分で保存したプリセット'))}</span></button>
    <button className="px-1.5 border-l border-grid hover:bg-[#583059]" aria-label={t('{n}を曲を変えずに聴く', { n: nameOf(p, ja) })} title={t('曲を変えずに聴く')} aria-pressed={trying} onClick={() => trying ? stopCompare() : tryPreset(x, p)}>{trying ? '■' : '▶'}</button>{!compact && <button className="px-1.5 border-l border-grid hover:bg-[#583059] rounded-r" aria-label={t('{n}のメニュー', { n: nameOf(p, ja) })} onClick={e => openMenu(e, menu(p))}>⋯</button>}</div>; };
  const own = list.filter(p => !p.builtin), grid = `grid gap-1 ${compact ? 'grid-cols-[repeat(auto-fill,minmax(150px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(200px,1fr))]'}`;
  return <div className="flex flex-col gap-1.5">{own.length > 0 && <><h4 className="lbl">{t('自作')}</h4><div className={grid}>{own.map(card)}</div><h4 className="lbl">{t('内蔵')}</h4></>}<div className={grid}>{list.filter(p => p.builtin).map(card)}</div></div>;
}
export function PresetPanel({ x }: { x: Target }) {
  const t = useT(), file = useRef<HTMLInputElement>(null);
  const load = async (f: File) => { let body: any; try { if (f.size > 1e6) throw 0; body = JSON.parse(await f.text()); } catch { return toast(t('プリセットのJSONとして読めません。この画面で書き出したファイルを選びましょう'), 'error'); } if (body?.format !== 'djtk-vocal-preset') return toast(t('ボーカルのプリセットではないファイルです。この画面で書き出したファイルを選びましょう'), 'error'); act(api.post('/vocal/presets/import', body), t('「{n}」を取り込みました', { n: String(body.name ?? f.name) })); };
  return <div className="flex flex-col gap-2" data-tour="vocal-presets"><div className="flex flex-wrap gap-1"><SaveChain x={x} /><button className="btn" onClick={() => file.current?.click()}>{t('JSONを取り込む…')}</button><input ref={file} type="file" accept=".json,application/json" className="hidden" data-testid="vocal-import" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} /></div><PresetList x={x} /></div>;
}
