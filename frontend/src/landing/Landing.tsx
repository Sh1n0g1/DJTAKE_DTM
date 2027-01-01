import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { spec } from '@engine';
import { useSession } from '../account/session.ts';
import { API } from '../api/client.ts';
import { useT } from '../i18n.ts';
import { LESSONS } from '../tutorial/lessons.ts';
import './en.ts';
import heroSmall from './img/daw-1200.webp';
import hero from './img/daw-2400.webp';
import mixer from './img/mixer.webp';
import slicer from './img/slicer.webp';
import vocal from './img/vocal.webp'; import pitch from './img/pitch.webp';
import './landing.css';
import { ChatImage, Chords, Files, Icon, Keys, Spectrum, Wave, type IconName } from './visuals.tsx';

/** 数は定義から数える。機能を足すと、ページの数字も変わる */
const FORMATS = ['WAV', 'FLAC', 'MP3', 'MP4'] as const, N = { inst: __INSTRUMENTS__, fx: Object.keys(spec.effects).length, tut: LESSONS.length };
/** 曲を足すと、下に選ぶボタンが並ぶ。thumb は public/ に置く。start は再生を始める秒、credit は歌声の表記 (VOICEVOXの規約で必要) */
const DEMOS: { id: string; artist: string; title: string; start?: number; thumb: string; credit?: string }[] = [
  { id: 'Ftp9lbP6uCQ', artist: 'DJTAKE17', title: 'First Dubstep', start: 213, thumb: '/demo.jpg' },
  { id: 'xjTffEO1aK0', artist: 'DJTAKE17', title: 'Cat Candy', thumb: '/demo-cat-candy.jpg', credit: 'VOICEVOX:猫使ビィ' },
];

/** 「|」は、改行してよい所。日本語の見出しが、言葉の途中で折れないようにする */
const Phrase = ({ s }: { s: string }) => <>{s.split('|').map((x, i) => <span key={i} className="ph">{x}</span>)}</>;
/** 名前をハイフンで折らない */
const Named = ({ s }: { s: string }) => <>{s.split(/(DJTK17-DTM)/).map((x, i) => i % 2 ? <span key={i} className="nb">{x}</span> : x)}</>;
// 招待制なので、初めての人が押せる待機リストを主なボタンにし、ログインの隣に必ず置く
const LoginButton = () => { const t = useT(); return <a className="lp-btn sub" href={API + '/auth/login'}>{t('Googleでログイン')}</a>; };
const WaitButton = ({ small }: { small?: boolean }) => { const t = useT(); return <a className={'lp-btn main' + (small ? ' small' : '')} href="#waitlist" onClick={() => setTimeout(() => document.getElementById('wait-email')?.focus({ preventScroll: true }))}>{t('待機リストに登録')}</a>; };
const Head = ({ id, label, title, children }: { id: string; label: string; title: string; children?: ReactNode }) => <header className="lp-head" data-rv><p className="lp-label" lang="en">{label}</p><h2 id={id}><Phrase s={title} /></h2>{children && <p className="lp-lead">{children}</p>}</header>;

const Card = ({ no, icon, name, title, body, note, area, children }: { no: string; icon: IconName; name: string; title: string; body: string; note?: string; area: string; children: ReactNode }) => <article className={'lp-card ' + area} data-rv>
  <div className="tx"><p className="lp-no" lang="en"><Icon n={icon} />{no}. {name}</p><h3><Phrase s={title} /></h3><p>{body}</p>{note && <p className="lp-note">{note}</p>}</div><div className="vis">{children}</div></article>;

function Features() {
  const t = useT(), v = useSession(s => s.info?.vocal), sing = v === 'all' || v === 'admin'; let i = 0; const no = () => String(++i).padStart(2, '0');
  return <section aria-labelledby="features" className="lp-sec"><div className="lp-in">
    <Head id="features" label="FEATURES" title={t('ひらめきから、|完成まで。')}>{t('音楽制作に必要な機能を、ひとつのブラウザに。')}</Head>
    <div className="lp-bento">
      <Card no={no()} area="inst" icon="piano" name="Instruments" title={t('{n}種類の音源で、|音を彩る。', { n: N.inst })} body={t('ピアノやギター、ドラム、オーケストラの楽器から、尺八、シンセサイザー、チップチューンまで。多彩な音源を使って、思い描いたサウンドを形にできます。')}><Keys /></Card>
      <Card no={no()} area="samp" icon="wave" name="Sampling" title={t('あらゆる音を、|楽器に。')} body={t('自分の声や身の回りの音、動画から取り込んだ音声をサンプリング。ピッチ解析や自動スライス機能を使って、オリジナルの楽器を作れます。')}><img src={slicer} width={1310} height={610} loading="lazy" alt={t('自動スライスの画面。ドラムループの波形が5つに分割されている')} /></Card>
      {sing && <Card no={no()} area="sing" icon="mic" name="Vocal Synthesis" title={t('歌詞を書けば、|そのまま歌声に。')} body={t('ピアノロールの音符に歌詞を入力し、声を選ぶだけ。ほかのソフトを行き来せずに、DAWの中で歌声を直接生成。できあがった歌声は、そのままボーカルトラックとして編集できます。')} note={t('歌声合成にはVOICEVOXを使用しています。') + (v === 'admin' ? t('現在は一部のユーザーに限定して提供しています。') : '')}><img src={vocal} width={1624} height={616} loading="lazy" alt={t('ピアノロールの画面。音符の一つひとつに歌詞が入力されている')} /></Card>}
      <Card no={no()} area="mix" icon="sliders" name="Mixing & Effects" title={t('一音ずつ、|理想のサウンドへ。')} body={t('ピアノロールでの打ち込みやMIDIファイルの読み込みから、ミキサーによる音量・定位の調整まで。ピッチ補正をはじめとする{n}種類のエフェクトは、トラック全体にも、クリップひとつだけにもかけられます。', { n: N.fx })}><img src={mixer} width={1670} height={486} loading="lazy" alt={t('ミキサーの画面。フェーダーとレベルメーターがトラックごとに並んでいる')} /></Card>
      <Card no={no()} area="learn" icon="cap" name="Learning" title={t('作りながら、|音楽を学ぶ。')} body={t('実際に操作しながら学べる{n}本のチュートリアルを収録。リズムやコード進行などの作曲の基礎や、エフェクトの使い方を学べる講座も用意しています。', { n: N.tut })}><Chords /></Card>
      <Card no={no()} area="sing" icon="mic" name="Vocal Mode" title={t('自分の歌声を、|思いのままに。')} body={t('マイクで歌を録音し、音程を画面で見ながら一音ずつ修正。声の高さと声質は別々に変えられ、ケロケロ声やロボット声、ハモリも作れます。元の録音は残るので、いつでもやり直せます。')} note={t('画面の歌声: VocalSet 1.2(CC BY 4.0)')}><img src={pitch} width={1624} height={604} loading="lazy" alt={t('音程エディタの画面。歌った音程が線で描かれ、一音ごとに音名が付いている')} /></Card>
      <Card no={no()} area="exp" icon="file" name="Export" title={t('完成した音楽を、|好きな形式で。')} body={t('WAV、FLAC、MP3に加えて、歌詞を表示できるMP4動画の書き出しにも対応。動画は縦と横から選べます。トラックごとの書き出しや、使用した音源のライセンス情報の出力も可能です。')}><Files formats={FORMATS} /></Card>
      <Card no={no()} area="ai" icon="chat" name="AI Assistant" title={t('アイデアを、|チャットで編集案に。')} body={t('やりたいことをチャットで伝えると、AIが編集案を提案します。内容を確認してから、楽曲に反映できます。')} note={t('Claude Haiku 5.5は、APIキーなしで使えます(月の上限あり)。他のモデルには、ご自身のAnthropic APIキーが必要です。')}><ChatImage /></Card>
    </div></div></section>;
}

/** 押すまではYouTubeと通信しない。サイト全体は no-referrer だが、YouTubeは埋め込み元が分からないと再生を断るので、ここだけ送る */
function Demo() {
  /** 再生中の曲。音が重ならないよう、同時に1曲だけ */
  const t = useT(), [on, setOn] = useState('');
  return <section aria-labelledby="demo" className="lp-sec alt"><div className="lp-in">
    <Head id="demo" label="DEMO" title={t('実際のサウンドを、|聴いてみよう。')}><Named s={t('DJTK17-DTMの制作画面とともに、実際の楽曲をお楽しみください。')} /></Head>
    <div className="lp-demos">{DEMOS.map(d => { const name = `${d.artist} – ${d.title}`; return <figure key={d.id} className="lp-demo" data-rv><div className="frame">{on === d.id
      ? <iframe src={`https://www.youtube-nocookie.com/embed/${d.id}?autoplay=1&rel=0&start=${d.start ?? 0}`} title={name} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
      : <button onClick={() => setOn(d.id)} aria-label={t('デモを再生: {n}', { n: name })}><img src={d.thumb} width={1280} height={720} loading="lazy" alt="" /><span className="pl"><Icon n="play" size={30} fill /></span></button>}</div>
      <figcaption><strong>{d.title}</strong><span>{d.artist}</span>{d.credit && <span className="cr">{t('歌声')}: {d.credit}</span>}</figcaption>
    </figure>; })}</div></div></section>;
}

const QA: [string, string][] = [
  ['ソフトのインストールは必要ですか？', 'いいえ。ブラウザからアクセスするだけで、音楽制作を始められます。'],
  ['音楽制作の経験がなくても使えますか？', 'はい。基本操作を学べるチュートリアルや、リズム、コード進行などを学べる講座を用意しています。'],
  ['どのブラウザで利用できますか？', 'PC版のGoogle ChromeまたはMicrosoft Edgeを推奨しています。スマートフォンでは、作った曲を再生できます。'],
  ['制作した楽曲はほかのユーザーに公開されますか？', 'いいえ。制作した楽曲やアップロードした素材は、ほかのユーザーには公開されません。'],
  ['AI機能を利用するには何が必要ですか？', '画面内のAIチャットは、登録するだけで使えます。APIキーなしで使えるモデルはClaude Haiku 5.5で、月ごとの上限があります。ご自身のAnthropic APIキーを登録すると、Sonnet 5.6とOpus 5.6も選べます。この場合の利用料金は、ご自身の契約に応じて発生します。MCPにも対応しており、Claude CodeなどのMCP対応ツールから、ご自身の楽曲を直接編集できます。この場合、DJTK17-DTMへのAPIキーの登録は不要で、アカウント画面で発行するトークンを使って接続します。AI機能を使わなくても、作曲から書き出しまで行えます。'],
  ['利用を開始するにはどうすればよいですか？', '現在は招待制です。Googleアカウントでログインし、初回のみ運営者から案内された登録パスワードを入力してください。招待をお持ちでない方は、待機リストにご登録ください。'],
];
const Faq = () => { const t = useT(); return <section aria-labelledby="faq" className="lp-sec alt"><div className="lp-in lp-faq"><Head id="faq" label="FAQ" title={t('よくある質問')} /><div data-rv>{QA.map(([q, a]) => <details key={q}><summary>{t(q)}<Icon n="down" /></summary><p>{t(a)}</p></details>)}<div className="acts"><p>{t('現在は招待制です。')}</p><LoginButton /><WaitButton /></div></div></div></section>; };

function Waitlist() {
  const t = useT(), [email, setEmail] = useState(''), [web, setWeb] = useState(''), [st, set] = useState<'' | 'busy' | 'done'>(''), [err, setErr] = useState('');
  async function send(e: FormEvent) {
    e.preventDefault(); set('busy'); setErr('');
    try {
      const r = await fetch(API + '/auth/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, website: web }) });
      if (r.ok) return set('done');
      setErr((await r.json().catch(() => null))?.error?.message ?? t(r.status === 429 ? '送信が続いたため、いったん止めています。1分ほど待ってお試しください。' : '送信できませんでした。時間をおいてお試しください。'));
    } catch { setErr(t('通信できませんでした。接続を確認して、もう一度お試しください。')); }
    set('');
  }
  return <div className="lp-wait" id="waitlist"><h3>{t('招待をお持ちでない方へ')}</h3>
    {st === 'done' ? <p role="status" className="ok">{t('待機リストに登録しました。ご利用いただけるようになりましたら、運営者からメールでご案内します。')}</p> : <>
      <p>{t('待機リストにご登録いただくと、ご利用いただけるようになった際に、運営者からメールでご案内します。')}</p>
      <form onSubmit={e => void send(e)}><label htmlFor="wait-email">{t('メールアドレス')}</label><div className="row"><input id="wait-email" type="email" autoComplete="email" inputMode="email" required maxLength={254} placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} aria-describedby="wait-note" aria-invalid={!!err} />
        <button className="lp-btn main" disabled={st === 'busy'}>{t('待機リストに登録')}</button></div>
        <input className="hp" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={web} onChange={e => setWeb(e.target.value)} />
        {err && <p role="alert" className="err">{err}</p>}
        <p id="wait-note" className="lp-note">{t('ご案内以外の目的には使用しません。登録すると、')}<a className="lp-link" href="/privacy">{t('プライバシーポリシー')}</a>{t('に同意したものとみなします。')}</p></form></>}</div>;
}

/** ログイン前のトップページ。アプリのbodyはスクロールと文字の選択を止めているので、ここで戻す (DESIGN.md 9章) */
export default function Landing({ alert }: { alert?: string }) {
  const t = useT(), lang = t('音楽を、|もっと自由に。') === '音楽を、|もっと自由に。' ? 'ja' : 'en', root = useRef<HTMLDivElement>(null), [top, setTop] = useState(true), sing = useSession(s => s.info?.vocal);
  // 画面に入ったら一度だけ現れる(data-rv)。動く絵は、見えている間だけ動かす(data-live)
  useEffect(() => {
    const el = root.current!, rv = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { (e.target as HTMLElement).dataset.rv = 'in'; rv.unobserve(e.target); } }), { threshold: .12 }), live = new IntersectionObserver(es => es.forEach(e => { (e.target as HTMLElement).dataset.live = e.isIntersecting ? 'on' : ''; }));
    el.querySelectorAll('[data-rv]').forEach(x => rv.observe(x)); el.querySelectorAll('[data-live]').forEach(x => live.observe(x));
    return () => { rv.disconnect(); live.disconnect(); };
  }, [sing]);
  return <div className="lp" lang={lang} ref={root} onScroll={e => setTop(e.currentTarget.scrollTop < 8)}>
    <header className={'lp-top' + (top ? '' : ' on')}><div className="lp-in"><a className="brand" href="#top"><img src="/logo.png" alt="" width={40} height={40} /><span>DJTK17-DTM</span></a>
      <nav aria-label={t('ページ内の移動')}><a href="#demo" lang="en">Demo</a><a href="#features" lang="en">Features</a><a href="#faq" lang="en">FAQ</a></nav><a className="login" href={API + '/auth/login'}>{t('ログイン')}</a><WaitButton small /></div></header>
    <main>
      <section className="lp-hero" id="top"><Spectrum n={64} className="bg" /><div className="lp-in">
        <div className="copy"><p className="lp-label" lang="en">BROWSER-BASED DAW</p>
          <h1><Phrase s={t('音楽を、|もっと自由に。')} /></h1><p className="tag"><Phrase s={t('ブラウザを開けば、|そこがスタジオ。')} /></p>
          <p className="lp-lead"><Named s={t('作曲、録音、サンプリング、歌声合成、ミキシング、そして書き出しまで。DJTK17-DTMは、インストール不要で使えるブラウザベースのDAW（音楽制作ソフト）です。')} /></p>
          {alert && <p role="alert" className="err">{alert}</p>}
          <div className="acts"><LoginButton /><WaitButton /><a className="lp-btn quiet" href="#demo"><Icon n="play" size={16} fill />{t('デモを見る')}</a></div>
          <p className="lp-note">{t('現在は招待制です。初回ログイン時に、運営者から案内された登録パスワードが必要です。')}</p>
          <p className="lp-pc"><Icon n="monitor" size={18} />{t('制作には、PC版のGoogle ChromeまたはMicrosoft Edgeをご利用ください。')}</p></div>
        <div className="shot"><img src={hero} srcSet={`${heroSmall} 1200w, ${hero} 2400w`} sizes="(max-width: 1023px) 100vw, 62vw" width={2400} height={1350} fetchPriority="high" alt={t('DJTK17-DTMの制作画面。トラックが並ぶタイムライン、ミキサー、音源一覧、鍵盤が表示されている')} /></div></div></section>
      <Demo /><Features /><Faq />
      <section className="lp-end" aria-labelledby="start"><Wave /><div className="lp-in" data-rv><div className="go"><h2 id="start"><Phrase s={t('さあ、|あなたの音を|鳴らそう。')} /></h2><div className="acts"><LoginButton /><WaitButton /></div><p className="lp-note">{t('現在は招待制です。')}</p></div><Waitlist /></div></section>
    </main>
    <footer className="lp-foot"><div className="lp-in"><span className="brand"><img src="/logo.png" alt="" width={32} height={32} loading="lazy" />DJTK17-DTM</span><nav aria-label={t('規約')}><a href="/terms">{t('利用規約')}</a><a href="/privacy">{t('プライバシーポリシー')}</a></nav><small>© DJTAKE17</small></div></footer>
  </div>;
}
