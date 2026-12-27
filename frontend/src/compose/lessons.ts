/** 作曲講座の本文と課題。原典は PROMPT.md 33章。「基礎知識」は何度でも読め、「やってみる」は各回から単独で始められる。 */
import type { Note } from '@engine';
import { BAR, PAD, STEP } from '../course/data.ts';
import { inBar } from '../course/score.ts';
import { steps } from '../course/checks.ts';
import { pc } from '../course/theory.ts';
import type { Ref } from './data.ts';
import type { Parts } from './draft.ts';
import { isFill, pitchesIn, type MoveId, type Work } from './moves.ts';
import { chordOf, inversionOf } from './theory.ts';

export interface Result { ok: boolean; msg: string }
export interface Facts { work: Work; kept: Parts; vars: Record<string, any> }
/**
 * check=具体的な形を確かめる / compare=自由課題。変えたことと、変更前後を聴いたことだけを確かめる(好みは判定しない)
 * hear=見本の聴き比べ / quiz=答えのある確認 / self=自分で終えたと印を付ける
 */
export type Task = { id: string; text: string; tip?: string; moves?: MoveId[] } & (
  { kind: 'check'; check: (f: Facts) => Result } | { kind: 'compare'; parts: Ref[] } | { kind: 'hear'; takes: string[] } | { kind: 'quiz'; choices: { t: string; ok?: boolean; why: string }[] } | { kind: 'self' });
export type Block = string | { list: string[] } | { table: string[][] } | { tip: string };
export interface Lesson { id: string; title: string; basics: Block[]; tasks: Task[] }
const yes = (msg: string): Result => ({ ok: true, msg }), no = (msg: string): Result => ({ ok: false, msg }), four = [0, 1, 2, 3];
const at = (ns: Note[], b: number) => inBar(ns, b).map(n => n.start - b * BAR), eq = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 60);
const drum = (w: Work, p: number, b = 0) => steps(w.notes.drums, p, b);
const chordName = (w: Work, b: number) => chordOf(pitchesIn(w.notes.chords, b))?.name.split('/')[0];

export const INTRO = 'まだ何も浮かばないときは、机を指で2回叩いてみてください。間を少し空けて、もう一度。今のリズムは、ドラムにもメロディーにも使えます。';
export const ROUTES = [{ id: 'sound', t: '響きから', lesson: '02', why: 'コードを鳴らして、好きな響きを探します。' }, { id: 'hum', t: '鼻歌から', lesson: '04', why: '口ずさんだリズムを、鍵盤一つで写します。マイクは使いません。' }, { id: 'beat', t: 'ビートから', lesson: '07', why: 'ドラムを切り替えて、曲の歩き方を決めます。' }] as const;

export const LESSONS: Lesson[] = [
  { id: '01', title: '音の高さと時間を分けて考える', basics: ['ピアノロールの横は時間、縦は高さ、横棒の長さは音を伸ばす時間です。', '4/4拍子では、四分音符4つで1小節。100 BPMなら1拍は0.6秒、1小節は2.4秒です。'],
    tasks: [
      { id: 'same', kind: 'check', text: '同じ高さで4拍を刻む', moves: ['same4'], check: ({ work: w }) => { const x = inBar(w.notes.melody, 0); return !eq(at(x, 0), [0, 960, 1920, 2880]) ? no('1・2・3・4の頭に、1つずつ置きましょう') : new Set(x.map(n => n.pitch)).size > 1 ? no('4つとも同じ高さにそろえましょう') : yes('同じ高さで4拍になりました'); } },
      { id: 'drop', kind: 'check', text: '2拍目だけ消して聴く', moves: ['drop2'], check: ({ work: w }) => eq(at(w.notes.melody, 0), [0, 1920, 2880]) ? yes('高さは同じで、リズムだけが変わりました') : no('2拍目の音だけを消して、1・3・4を残しましょう') },
      { id: 'high', kind: 'check', text: '元に戻して、2拍目だけ高くする', moves: ['same4', 'high2'], check: ({ work: w }) => { const x = inBar(w.notes.melody, 0), p = x.map(n => n.pitch); return !eq(at(x, 0), [0, 960, 1920, 2880]) ? no('4つの拍に、音を1つずつ戻しましょう') : p[1] > p[0] && p[0] === p[2] && p[2] === p[3] ? yes('リズムは同じで、高さだけが変わりました') : no('2拍目だけを、ほかより高くしましょう'); } },
      { id: 'bpm', kind: 'quiz', text: 'BPMを上げると、1小節の拍数は変わる？', tip: '上の「BPM」を変えて、拍の番号を数えながら聴いてみましょう。', choices: [{ t: '変わる', why: '拍の番号は、BPMを変えても1・2・3・4のままです。BPMを変えて、もう一度数えてみましょう。' }, { t: '変わらない', ok: true, why: '同じ4拍を、短い時間で演奏します。' }] },
    ] },
  { id: '02', title: 'コードを自分で組み立てる', basics: ['ハ長調の音階はド・レ・ミ・ファ・ソ・ラ・シ。白鍵を一つおきに3つ重ねると、その調で使いやすい三和音ができます。出発点にした音を根音と呼びます。', '音名の大文字Cは、コード名にも単音名にも使われます。この講座の画面では「コード C」「単音 C4」と区別します。',
      { tip: 'メジャーとマイナーの違いを聴くときは、同じ根音、同じ強さ、同じ音色で比べると違いを追いやすくなります。' }],
    tasks: [
      { id: 'ring', kind: 'check', text: '表のコードを3つ以上押して、鍵盤で光る音を見る', check: ({ vars }) => { const n = (vars.rung ?? []).length; return n >= 3 ? yes(`${n}種類のコードを鳴らしました`) : no(`いま${n}種類。下の「コードの表」を押しましょう`); } },
      { id: 'minor', kind: 'check', text: 'Cのミだけを半音下げて、Cmにする', tip: 'ドとソはそのままです。', moves: ['setC', 'setCm'], check: ({ work: w }) => chordName(w, 0) === 'Cm' ? yes('ド・ミ♭・ソ。コード Cmになりました') : no(chordName(w, 0) === 'C' ? 'いまはコード C。真ん中のミを半音下げましょう' : 'まず1小節目にコード Cを置きましょう') },
      { id: 'am', kind: 'compare', text: 'AmとCを比べる', tip: 'コード Cを残してから、Amに変えて切り替えると比べやすくなります。', moves: ['setC', 'setAm'], parts: ['chords'] },
      { id: 'common', kind: 'quiz', text: 'AmとCに共通する音は？', choices: [{ t: 'ドとミ', ok: true, why: 'Cはド・ミ・ソ、Amはラ・ド・ミ。ドとミを共有しています。' }, { t: 'ミとソ', why: 'ソはAm(ラ・ド・ミ)に入っていません。表でもう一度見てみましょう。' }, { t: 'ドとソ', why: 'ソはAm(ラ・ド・ミ)に入っていません。表でもう一度見てみましょう。' }] },
    ] },
  { id: '03', title: 'コード進行に行き先を作る', basics: ['コードをどんな順に鳴らすかがコード進行です。ハ長調で、Cを落ち着く場所、FやDmをそこから離れる響き、GをCへ向かう響きとして使ってみましょう。',
      { table: [['試すこと', '進行例', '耳を向ける場所'], ['落ち着いて終わる', 'C → F → G → C', 'GのシがCのドへ動くところ'], ['先へ続ける', 'C → F → G → Am', '最後の1個を変えた効果'], ['同じ場所に別の道で戻る', 'C → Dm → G → C', 'FとDmに共通するファとラ']] },
      'Cの「ド・ミ・ソ」からFの「ド・ファ・ラ」へ移ると、ドを押さえたまま、残り2音が近くへ動きます。このように構成音の上下を入れ替えた形を転回形と呼びます。Fの最低音がドでも、根音はファです。'],
    tasks: [
      { id: 'prog', kind: 'check', text: '1小節に一つずつ、4つのコードを置く', tip: '「ループ」を切って、最後まで聴きましょう。', moves: ['progHome', 'progOn', 'progDm'], check: ({ work: w }) => { const e = four.find(b => !chordName(w, b)); return e === undefined ? yes(four.map(b => chordName(w, b)).join(' → ')) : no(`${e + 1}小節目に、コードを一つ置きましょう`); } },
      { id: 'last', kind: 'compare', text: '一つだけコードを変えて、行き先の違いを聴く', tip: '最後の1個か、2小節目が試しやすい場所です。', moves: ['progOn', 'progDm'], parts: ['chords'] },
      { id: 'inv', kind: 'check', text: '共通の音を残して、次のコードへ移る', tip: '「置き方」で転回形を選びます。', moves: ['join'], check: ({ work: w }) => { const b = [1, 2, 3].find(b => { const p = pitchesIn(w.notes.chords, b - 1), x = pitchesIn(w.notes.chords, b), h = chordOf(x); return h && inversionOf(x) > 0 && x.some(q => p.includes(q)); }); return b === undefined ? no('前のコードと同じ高さの音を残した、転回形にしましょう') : yes(`${b + 1}小節目は、音を残したまま ${chordOf(pitchesIn(w.notes.chords, b))!.name} へ動きました`); } },
      { id: 'keep', kind: 'check', text: '好きな進行を残す', tip: '「この版を残す」を押すと、次の回でも使えます。', check: ({ kept: k }) => { const e = four.find(b => !chordOf(pitchesIn(k.chords ?? [], b))); return e === undefined ? yes('4小節の進行が曲に入っています') : no('4小節に置いてから「この版を残す」を押しましょう'); } },
    ] },
  { id: '04', title: 'メロディーはリズムから作れる', basics: ['メロディーの種になる短いまとまりをモチーフと呼びます。まず鍵盤一つで、声に出してまねできるリズムを作ります。', { tip: '何も浮かばなければ自分の名前を自然に話し、その強弱と間を鍵盤一つで写してみましょう。音の数に正解はありません。' }],
    tasks: [
      { id: 'dots', kind: 'check', text: '1小節目に、同じ高さで好きな打点を3〜5個置く', tip: '再生しながら「タップで入力」を叩いても置けます。', moves: ['motif'], check: ({ work: w }) => { const x = inBar(w.notes.melody, 0); return x.length < 3 || x.length > 5 ? no(`いま${x.length}個。3〜5個にしましょう`) : new Set(x.map(n => n.pitch)).size > 1 ? no('まずは同じ高さにそろえましょう') : yes(`${x.length}個のリズムができました`); } },
      { id: 'gap', kind: 'compare', text: '一つ消して、息を吸える隙間を作る', moves: ['rest'], parts: ['melody'] },
      { id: 'len', kind: 'compare', text: '最後の音だけ、伸ばした版と短くした版を比べる', moves: ['long', 'short'], parts: ['melody'] },
      { id: 'echo', kind: 'check', text: '2小節目へ複製し、最後の一つだけ高さを変える', tip: '繰り返しが聞こえるか確認しましょう。', moves: ['echo'], check: ({ work: w }) => { const a = inBar(w.notes.melody, 0), b = inBar(w.notes.melody, 1); return !a.length || !eq(at(a, 0), at(b, 1)) ? no('1小節目と同じリズムを、2小節目に置きましょう') : a.some((n, i) => i < a.length - 1 && n.pitch !== b[i].pitch) ? no('最後の一つ以外は、1小節目と同じ高さにしましょう') : a.at(-1)!.pitch === b.at(-1)!.pitch ? no('2小節目の最後の音だけ、高さを変えましょう') : yes('同じリズムが繰り返され、最後だけ変わりました'); } },
    ] },
  { id: '05', title: 'コードに合う音を探す', basics: ['その瞬間のコードに含まれる音がコードトーンです。長く伸ばす音や拍の頭に置く音の候補になります。ほかの音も、次の音へ進む途中に使えます。', 'Cの上でドとミの間をレでつなぐように、隣の音へ順に進んで間を埋める音を経過音と呼びます。', { tip: 'コードに無い音は、間違いではありません。「この音を短くすると？」「次の音を隣にすると？」と試してみましょう。' }],
    tasks: [
      { id: 'hear', kind: 'hear', text: 'Cの上で、ミとファを伸ばした版を聴き比べる', tip: 'ファからミへ動くと、響きがどう変わるかも聴きましょう。', takes: ['e', 'f', 'fe'] },
      { id: 'pass', kind: 'check', text: '経過音で、コードの音と音の間をつなぐ', moves: ['passing'], check: ({ work: w }) => { const x = [...inBar(w.notes.melody, 0, 2)].sort((a, b) => a.start - b.start), i = x.findIndex((n, k) => { const p = x[k - 1], q = x[k + 1], h = w.harmony(Math.floor(n.start / BAR)); if (!p || !q || !h) return false; const u = n.pitch - p.pitch, v = q.pitch - n.pitch, inH = (m: Note) => w.harmony(Math.floor(m.start / BAR))?.tones.includes(pc(m.pitch)); return !h.tones.includes(pc(n.pitch)) && u * v > 0 && Math.abs(u) <= 2 && Math.abs(v) <= 2 && !!inH(p) && !!inH(q); }); return i < 0 ? no('コードの音 → 隣の音 → その隣のコードの音、と同じ向きに進めましょう') : yes('コードに無い音が、2つのコードの音をつないでいます'); } },
      { id: 'tone', kind: 'compare', text: '自分の2小節で、長い音を一つコードの音に変えて比べる', tip: '小節を選んでから試します。合わないと感じたら、元の版のままで大丈夫です。', moves: ['tone'], parts: ['melody'] },
    ] },
  { id: '06', title: '覚えやすい4小節にする', basics: ['2小節を問いかけ、次の2小節を返事として考えます。最初から全部を変えると、何が繰り返されたか聞き取りにくくなります。', '音を隣へ動かすのが順次進行、大きく離すのが跳躍進行です。'],
    tasks: [
      { id: 'answer', kind: 'check', text: '自分の2小節を複製し、後半の一つだけを変える', tip: '「最後の音」「リズム」「一番高い音」から一つ選びます。', moves: ['answer', 'endPitch', 'endRhythm', 'top'], check: ({ work: w }) => { const k = (ns: Note[], o: number) => ns.map(n => `${n.start - o * BAR}:${n.pitch}`), a = k(inBar(w.notes.melody, 0, 2), 0), b = k(inBar(w.notes.melody, 2, 4), 2), s = b.filter(x => a.includes(x)).length; return !a.length ? no('まず1〜2小節目に、問いかけのメロディーを置きましょう') : !b.length ? no('1〜2小節目を、3〜4小節目へ複製しましょう') : s < Math.max(a.length, b.length) / 2 ? no('変えた所が多めです。半分以上は同じ音にして、繰り返しを聴きやすくしましょう') : a.join() === b.join() ? no('後半の一か所だけを変えましょう') : yes('繰り返しを残して、返事が変わりました'); } },
      { id: 'leap', kind: 'compare', text: '大きく跳んで、反対方向へ一つ戻る版を聴く', moves: ['leap'], parts: ['melody'] },
      { id: 'sing', kind: 'self', text: '伴奏を消して、口ずさむ', tip: 'メロディーの「S」で、メロディーだけになります。覚えにくければ、変えた所を一つ減らします。伴奏を戻して、後半のコードとの相性も確かめましょう。' },
    ] },
  { id: '07', title: 'ドラムで曲の歩き方を決める', basics: ['キックは低い打音、スネアは手拍子のようなアクセント、ハイハットは細かい時間の目印です。1小節を8等分し「1、1裏、2、2裏、3、3裏、4、4裏」と数えます。',
      { table: [['版', 'キック', 'スネア', '閉じたハット'], ['基本の8ビート', '1・3拍目', '2・4拍目', '8マスすべて'], ['四つ打ち', '毎拍', '2・4拍目', '8マスすべて'], ['ハーフタイムの練習', '1・3拍目', '3拍目', '8マスすべて']] }, '四つ打ちはキック、ハーフタイムはスネアだけが変わります。BPM表示は同じでも、体で感じる速さが変わるか確かめましょう。', '区切りを知らせる短い演奏がフィルインです。', { tip: 'メロディーの目立たせたいところにフィルが重なったら、フィルを半拍短くして比べましょう。' }],
    tasks: [
      { id: 'beat', kind: 'check', text: '基本の8ビートを作る', moves: ['beat'], check: ({ work: w }) => !eqs(drum(w, PAD.kick), [0, 4]) ? no('キックを1拍目と3拍目に置きましょう') : !eqs(drum(w, PAD.snare), [2, 6]) ? no('スネアを2拍目と4拍目に置きましょう') : drum(w, PAD.hat).length < 8 ? no('閉じたハットを8マスすべてに置きましょう') : yes('基本の8ビートになりました') },
      { id: 'four', kind: 'check', text: 'キックだけを変えて、四つ打ちにする', moves: ['four'], check: ({ work: w }) => !eqs(drum(w, PAD.kick), [0, 2, 4, 6]) ? no('キックを毎拍の頭に置きましょう') : eqs(drum(w, PAD.snare), [2, 6]) ? yes('スネアはそのままで、四つ打ちになりました') : no('スネアは2拍目と4拍目に戻しましょう') },
      { id: 'half', kind: 'check', text: 'キックを戻し、スネアだけを変えてハーフタイムにする', moves: ['beat', 'half'], check: ({ work: w }) => !eqs(drum(w, PAD.snare), [4]) ? no('スネアを3拍目の一つだけにしましょう') : eqs(drum(w, PAD.kick), [0, 4]) ? yes('BPMは同じまま、スネアの間隔が2倍になりました') : no('キックは1拍目と3拍目に戻しましょう') },
      { id: 'soft', kind: 'check', text: '裏のハットだけを弱くする', moves: ['soft'], check: ({ work: w }) => { const h = inBar(w.notes.drums, 0).filter(n => n.pitch === PAD.hat), off = h.filter(n => n.start % 960 >= 240), on = h.filter(n => n.start % 960 < 240); return !off.length || !on.length ? no('まず、表と裏の両方にハットを置きましょう') : Math.max(...off.map(n => n.velocity)) < Math.min(...on.map(n => n.velocity)) ? yes('裏のハットが、表より弱くなりました') : no('1裏・2裏・3裏・4裏のハットを弱くしましょう'); } },
      { id: 'fill', kind: 'check', text: '4小節目の最後の1拍を、タムの連打に変える', moves: ['fill', 'fillShort'], check: ({ work: w }) => isFill(w.notes.drums, 3) ? yes('4小節目にフィルインが入りました') : no('4小節目の最後の1拍に、タムを2つ以上置きましょう') },
    ] },
  { id: '08', title: 'ベースでコードとドラムをつなぐ', basics: ['ベースは低い音で和音を支えながら、音の出る位置と長さでリズムも作ります。最初は、各コードの根音を低い位置に置くだけで始められます。', '高さを動かしたいときは、Cの上なら完全5度上のソか、1オクターブ上のドを試します。ほかのコードでも、鍵盤に候補が出ます。', { tip: '低音が聞こえにくい端末では「ベースを1オクターブ上で試聴」を使います。曲のデータは変わりません。' }],
    tasks: [
      { id: 'root', kind: 'check', text: '各小節の頭に、根音を一つ置く', moves: ['roots'], check: ({ work: w }) => { for (const b of four) { const h = w.harmony(b), f = inBar(w.notes.bass, b).find(n => n.start - b * BAR < 60); if (h && (!f || pc(f.pitch) !== h.root)) return no(`${b + 1}小節目の頭に、${h.name.split('/')[0]}の根音を置きましょう`); } return yes('4小節とも、根音から始まっています'); } },
      { id: 'kick', kind: 'check', text: 'キックと同時に弾き直す', moves: ['withKick'], check: ({ work: w }) => { const own = w.notes.drums.filter(n => n.pitch === PAD.kick), k = (b: number) => own.length ? drum(w, PAD.kick, b) : [0, 4]; return four.every(b => { const s = at(w.notes.bass, b).map(x => x / STEP); return s.length > 1 && s.every(x => k(b).includes(x)); }) ? yes('ベースとキックが、同じ瞬間に鳴ります') : no('各小節に2回以上、キックのある所だけにベースを置きましょう'); } },
      { id: 'off', kind: 'compare', text: '2回目のベース音だけを裏へ移し、キックとの隙間を聴く', moves: ['offbeat'], parts: ['bass'] },
      { id: 'cut', kind: 'check', text: '次の小節の直前で、音を短く切る', tip: '高さを変えずに、低音だけでリズムの変化を作れるか試しましょう。', moves: ['cut', 'fifth'], check: ({ work: w }) => four.some(b => { const x = inBar(w.notes.bass, b); return x.length && (b + 1) * BAR - Math.max(...x.map(n => n.start + n.duration)) >= 240; }) ? yes('小節の終わりに、低音の休みができました') : no('小節の最後の音を短くして、休みを作りましょう') },
    ] },
  { id: '09', title: '4小節を8小節に広げる', basics: ['4トラックを一緒に複製し、後半だけに変化を付けます。前半との違いを感じやすくするため、最初は一つだけ試しましょう。', { list: ['盛り上げたいときは、前半のハットを減らして5小節目で戻す。', '返事を作りたいときは、7〜8小節目だけメロディーの終わりを変える。', '終わりたいときは、最後のコードをCにして伸ばす。', 'ループしたいときは、Gで止めて先頭のCへ戻る版と比べる。先頭がC以外なら、自分の出発点とのつながりを聴く。'] }],
    tasks: [
      { id: 'double', kind: 'check', text: '4トラックを、5〜8小節へ一緒に複製する', tip: '複製した後の音は、前半とは別々に編集できます。', moves: ['double'], check: ({ work: w }) => { const p = Object.values(w.notes).filter(ns => inBar(ns, 0, 4).length); return !p.length ? no('まだ1〜4小節目に音がありません。先に、どれか一つのパートを作りましょう') : p.every(ns => inBar(ns, 4, 8).length) ? yes(`${p.length}トラックが、8小節目まで続いています`) : no('5〜8小節目に、前半と同じパートを入れましょう'); } },
      { id: 'change', kind: 'compare', text: '後半の一か所だけに、変化を付ける', moves: ['thin', 'reply8', 'breath'], parts: ['drums', 'melody', 'chords', 'bass'] },
      { id: 'end', kind: 'compare', text: '最後のコードを、終わる形とループする形で比べる', tip: '「ループ」を切ると終わり方、入れると先頭へのつながりを聴けます。', moves: ['endC', 'endG'], parts: ['chords', 'bass'] },
    ] },
  { id: '10', title: '自分の曲を仕上げる', basics: ['全体を再生し、1パートずつ消して「何がなくなったか」を言葉にします。', { list: ['メロディーが埋もれるなら、まず伴奏を少し下げる。', '次に、和音の高さを変える。', 'それから、音数を減らす。'] }, '一つずつ試して、変更前と比べましょう。'],
    tasks: [
      { id: 'miss', kind: 'check', text: '1パートずつ消して、何がなくなったかを書く', tip: '各パートの「M」で消せます。', check: ({ vars }) => { const n = Object.values(vars.miss ?? {}).filter(x => String(x).trim()).length; return n ? yes(`${n}パートについて書きました`) : no('下の欄に、一つだけでも書いてみましょう'); } },
      { id: 'mix', kind: 'compare', text: 'メロディーが埋もれるなら、一つだけ変えて比べる', tip: '埋もれていなければ、飛ばして大丈夫です。', moves: ['down', 'fewer'], parts: ['chords', 'melody', 'drums', 'bass'] },
      { id: 'save', kind: 'check', text: '曲名を付けて、編集できるプロジェクトとして保存する', check: ({ vars }) => vars.saved ? yes(`「${vars.saved.name}」として保存しました`) : no('下の「曲として保存」を押しましょう') },
      { id: 'wav', kind: 'check', text: 'WAVを保存する', check: ({ vars }) => vars.wav ? yes(vars.wav.filename) : no('下の「WAVを保存」を押しましょう') },
      { id: 'note', kind: 'check', text: '気に入ったところと、次に試すことを記録する', check: ({ vars }) => Object.values(vars.look ?? {}).some(x => String(x).trim()) ? yes('記録しました') : no('下の欄に、一つだけでも書いてみましょう') },
    ] },
];
function eqs(a: number[], b: number[]) { return a.length === b.length && a.every((x, i) => x === b[i]); }
export const lessonOf = (id: string) => LESSONS.find(l => l.id === id)!;
export const ORDER = LESSONS.map(l => l.id);
/** 制作中のヒント集 */
export const TIPS: { q: string; a: string; move: MoveId; part: Ref }[] = [
  { q: 'コードが変わるたびに音が大きく飛ぶ', a: '共通音を同じ高さに残し、ほかの音だけ近くへ動かす', move: 'join', part: 'chords' }, { q: 'メロディーが単調', a: '高さを固定し、休符を一つだけ増やす', move: 'flatRest', part: 'melody' },
  { q: '音が外れたように感じる', a: 'その音を伸ばす版と隣のコードトーンへ進む版を比べる', move: 'resolve', part: 'melody' }, { q: 'ドラムが機械的', a: 'ハットの裏だけ弱くする', move: 'soft', part: 'drums' },
  { q: '低音が濁る', a: 'キックの直前にベースの音が残っていないか確認する', move: 'clear', part: 'bass' }, { q: 'サビに入った感じがしない', a: '直前の半拍だけ伴奏を休ませる', move: 'breath', part: 'chords' },
];
