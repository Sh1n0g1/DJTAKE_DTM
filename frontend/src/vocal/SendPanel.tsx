import { useT } from '../i18n.ts';
import { useProject } from '../stores/project.ts';
import { setUI, useUI } from '../stores/ui.ts';
import { send, setVocal, useVocal, type SendTo, type Source, type Target } from './store.ts';
import { Box } from './RecordPanel.tsx';
import { Spinner } from '../components/Spinner.tsx';

const SRC: [Source, string, string][] = [['dry', '加工前', '録ったままの声'], ['tuned', '音程補正後', '音程の編集と、音程の補正だけ'], ['processed', '加工後', 'クリップとトラックのエフェクト全部']];
const TO: [SendTo, string, string][] = [['slicer', '自動スライスへ', '分け方を自分で決める画面を開きます'], ['sampler', 'サンプラーへ', '全体を1つの音として、鍵盤に置きます'], ['chops', 'チョップを作る', '声を自動で切り分けて、鍵盤に順に並べます'], ['instrument', '楽器にする', '音程のはっきりした一番長い声を、鍵盤全体で弾けるようにします']];
export function SendPanel({ x }: { x: Target }) {
  const t = useT(), d = useProject(s => s.doc)!, { source, rangeOnly, sending } = useVocal(), range = useUI(s => s.range), own = Object.entries(d.clips).filter(([, c]) => c.type === 'audio' && c.track_id === x.trackId && !c.muted).sort((a, b) => a[1].start - b[1].start), id = x.clipId ?? (own.length === 1 ? own[0][0] : null), needRange = rangeOnly && !range;
  const why = sending ? sending.what : !own.length && !id ? t('先に歌を録音するか、オーディオクリップを置きましょう') : !id ? t('送るクリップを1つ選びましょう') : needRange ? t('先に、タイムラインで範囲を選択してください') : undefined;
  return <Box title={t('声を素材にして使う')} tour="vocal-send" note={t('いまの声から新しい素材を作り、スライサーやサンプラーに渡します。元のクリップは変わりません。')}>
    <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={t('使う声')}>{SRC.map(([k, n, tip]) => <button key={k} role="radio" aria-checked={source === k} title={t(tip)} className={'btn ' + (source === k ? 'on' : '')} onClick={() => setVocal({ source: k })}>{t(n)}</button>)}<label className="flex items-center gap-1 ml-1"><input type="checkbox" checked={rangeOnly} onChange={() => setVocal({ rangeOnly: !rangeOnly })} />{t('選択範囲だけ')}</label></div>
    {own.length > 1 && <label className="flex items-center gap-1"><span className="lbl shrink-0">{t('クリップ')}</span><select className="min-w-0 flex-1 max-w-[320px]" value={x.clipId ?? ''} onChange={e => setUI({ clipIds: e.target.value ? [e.target.value] : [] })}><option value="">{t('選んでください')}</option>{own.map(([i, c]) => <option key={i} value={i}>{c.name}</option>)}</select></label>}
    <div className="flex flex-wrap gap-1">{TO.map(([k, n, tip]) => <button key={k} className="btn" data-tour={'vocal-send-' + k} disabled={!!why} title={why ?? t(tip)} onClick={() => id && void send(id, k)}>{t(n)}</button>)}</div>
    {sending ? <p role="status" className="flex items-center gap-2"><Spinner size={12} />{sending.what}{sending.progress > 0 && <span className="num"> {Math.round(sending.progress * 100)}%</span>}</p> : why && <p className="lbl !whitespace-normal leading-4">{why}</p>}
  </Box>;
}
