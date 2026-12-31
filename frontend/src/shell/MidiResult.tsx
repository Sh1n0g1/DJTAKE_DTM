import { Dialog } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { setUI, useUI } from '../stores/ui.ts';

interface Row { track_id: string; name: string; channel: number; program: number | null; gm: string; gm_ja: string; level: 'exact' | 'near' | 'missing' | 'none'; instrument: string; instrument_ja: string; notes: number; silent: number; replaced: number; not_installed: string | null; not_installed_ja: string | null }
export interface MidiReport { tracks: Row[]; tempo_limited: number }
const LEVEL = { exact: ['対応あり', 'text-play'], near: ['近い音で代用', 'text-warn'], missing: ['その楽器は無いので代用', 'text-warn'], none: ['指定なし', 'text-dim'] } as const;
/** MIDIの楽器の指定を、どの音源に割り当てたかを知らせる */
export function MidiResult({ report }: { report: MidiReport }) {
  const t = useT(), ja = useUI(s => s.lang) === 'ja', close = () => setUI({ dialog: null });
  const swap = (id: string) => setUI({ dialog: null, trackId: id, trackIds: [id], clipIds: [], rightTab: 'instruments', showRight: true });
  return <Dialog title={t('MIDIを取り込みました')} onClose={close} width={640} footer={<button className="btn primary" onClick={close}>{t('閉じる')}</button>}>
    <p className="leading-5">{t('MIDIの楽器の指定に合わせて、音源を選びました。合わないものは「音源を選ぶ」から替えられます。')}</p>
    <div className="flex flex-col max-h-[56vh] overflow-auto" role="list">{report.tracks.map(r => <div key={r.track_id} role="listitem" className="flex items-center gap-2 px-2 py-1.5 border-b border-line">
      <div className="flex-1 min-w-0 leading-5"><p className="truncate">{r.name} <span className="text-dim">/ <span className="num">{r.notes}</span> {t('音')}</span></p>
        <p>{r.level === 'none' ? t('楽器の指定なし') : `${ja ? r.gm_ja : r.gm}${r.program ? ` (${r.program})` : ''}`} → <b className="font-semibold">{ja ? r.instrument_ja : r.instrument}</b> <span className={LEVEL[r.level][1]}>{r.level !== 'none' && t(LEVEL[r.level][0])}</span></p>
        {r.not_installed && <p className="text-dim">{t('「{n}」を導入すると、もっと近い音になります', { n: (ja ? r.not_installed_ja : r.not_installed)! })}</p>}
        {r.replaced > 0 && <p className="text-dim">{t('キットに無い打楽器の{n}音は、近い打楽器にしました', { n: r.replaced })}</p>}
        {r.silent > 0 && <p className="text-warn">{t('この音源では出せない高さの{n}音が鳴りません', { n: r.silent })}</p>}</div>
      <button className="btn" onClick={() => swap(r.track_id)}>{t('音源を選ぶ')}</button></div>)}</div>
    {report.tempo_limited > 0 && <p className="text-warn">{t('テンポ{n}か所は、扱える範囲(3〜400 BPM)に直しました', { n: report.tempo_limited })}</p>}
  </Dialog>;
}
