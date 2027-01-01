import type { MidiClip, Project } from '@engine';
import type { SliceSession } from '../api/types.ts';
import type { MicReport } from '../vocal/live.ts';
import type { Probe } from './probe.ts';

/** self=自分で操作した / demo=お手本を見た / skip=飛ばした / na=条件がそろわず実施していない */
export type Mark = 'self' | 'demo' | 'skip' | 'na';
export interface Sound { n: number; start: number; end: number; peak_dbfs: number }
export interface Material { name: string; media_id: string; frames: number; sounds?: Sound[]; rest?: [number, number]; noise?: [number, number]; voice?: [number, number]; threshold_range?: [number, number] | null;
  /** 人の歌だけが持つ。credit は、使うレッスンの画面に必ず出す(CC BY 4.0) */ bpm?: number; key?: string; scale?: string; first_beat?: number; bars?: number; credit?: Credit }
export interface Credit { title: string; author: string; license: string; license_url: string; url: string; changes: string }
export type Materials = Record<string, Material>;
export type Refs = Record<string, string>;
/** 手順を始めた時点の状態。「変えたか」を比べるために使う */
export interface Base { doc: Project; slices: [string, number, number][] | null; /** その時の自動スライスの設定。始めの状態へ戻す時に使う */ params?: Record<string, any> }
/** 達成判定に渡す読み取り専用の状態。判定はこの中身だけを見る */
export interface Ctx {
  doc: Project; refs: Refs; vars: Record<string, any>; base: Base; materials: Materials; p: Probe; slice: SliceSession | null; /** スライサーで選んだ割り当て方 */ mapMode: string | null;
  ui: { trackId: string | null; clipIds: string[]; dialog: any; slicerSession: string | null; showAutomation: Record<string, string> };
  audio: { enabled: boolean; playing: boolean; inputOpen: boolean; inputLabel: string }; rec: string; /** この画面で録音した素材 */ recMade: string[];
  /** ボーカル画面のマイクチェックの状態 */ micCheck: null | 'quiet' | 'voice' | MicReport;
  /** その要素が画面に出ているか。onなら、押せる状態かも見る */ seen: (id: string, on?: boolean) => boolean;
  panel: (id: string) => boolean; set: (k: string, v: unknown) => void;
}
export interface Result { ok: boolean; /** いまの状況。何が足りないかを言葉で伝える */ msg?: string; /** 前の手順の結果が崩れている時に出す、直すためのボタン */ fix?: Button }
export type Args = Record<string, any>;
export interface Call { fn: string; args?: Args }
export interface Button extends Call { label: string; primary?: boolean }
export interface Step {
  id: string;
  /** 対象UIの要素ID(data-tour か data-testid)。{名前} は練習プロジェクトの実際のIDに置き換わる。前から順に、見えているものを使う */
  target: string[];
  /** 対象が載っているパネル。閉じていれば開き方から案内する */
  panel?: string;
  /** 案内が隠してはいけない、操作に使う場所 */
  avoid?: string[];
  text: string; effect: string; why?: string; hint?: string;
  check: Call;
  /** この後も成り立っているべき条件。再開した時に確かめ直す */
  keep?: Call;
  /** 聴いた感想は本人に答えてもらう */
  confirm?: string;
  /** 前提となる要素。消えていたらチェックポイントの復元を案内する */
  uses?: string[];
  /** お手本の実演。スキップした時は、続きに必要な状態を用意するためにも使う */
  act?: Call; noDemo?: string;
  /** 画面をなぞる操作の代わりに使えるボタン(キーボードだけでも進めるため) */
  buttons?: Button[];
  /** vars の条件。'mic' なら vars.mic が真の時だけ、'!mic' なら偽の時だけ現れる */
  when?: string;
  /** 始める時に選んでおくトラック・クリップ(参照名) */
  pick?: { track?: string; clip?: string; /** このトラックで開いておくオートメーションの対象。'' は全ての欄を閉じる */ lane?: string };
  /** 飛ばした時に決まる条件(vars)。この時は「飛ばした」ではなく「実施していない」と記録する */
  skipSet?: Record<string, unknown>;
  /** 自分で行わなかった時に、結果へ残す一言 */
  note?: string;
  /** 「次へ」の代わりの名前。押すと音声を有効にして進む */
  go?: string;
  info?: 'mcp' | 'prompt';
  /** 「調整後」と「加工前」を切り替えて聴く。文書は変えず、音にだけ反映する。bypassが無い項目はレッスン開始時の値に戻す */
  ab?: { track: string; keys: string[]; bypass?: Record<string, number>;
    /** エフェクトを比べる時の、Bの音。'off'=全部のエフェクトを通さない / {type,params}=その種類の設定だけを差し替える。keysは空にする */ fx?: 'off' | { type: string; params: Record<string, string | number | boolean> };
    /** Bの時に一緒に止めるトラックの並び(varsの名前) */ mute?: string; /** AとBの名前 */ names?: [string, string] };
  /** 波形に印を付ける練習素材の場所 */
  mark?: 'rest' | 'noise';
}
export interface Lesson {
  id: string; version: number; title: string; minutes: number; summary: string;
  /** 「？」を押したパネルと結びつける */
  panels: string[];
  /** 前提条件 */
  needs: string[];
  /** 始めた時に選んでおくもの(練習プロジェクトの参照名) */
  init: { track?: string; clip?: string };
  /** 歌のレッスン。使う練習素材の名前。画面に出典を出し、練習の準備はサーバーの recipe() が行う */
  voice?: string;
  steps: Step[]; learned: string[]; next: string;
}
export interface Run {
  lesson: string; version: number; projectId: string; refs: Refs; step: string; vars: Record<string, any>; marks: Record<string, Mark>; snaps: Record<string, string>; base: Base; origin: string | null; layout: Record<string, unknown>; startedAt: number;
}
export interface Outcome { version: number; status: 'self' | 'assisted'; notes: string[]; at: number }
export const midiNotes = (d: Project, id: string) => (d.clips[id]?.type === 'midi' ? (d.clips[id] as MidiClip).notes : {});
