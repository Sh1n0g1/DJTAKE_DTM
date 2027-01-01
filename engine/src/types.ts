export type ID = string;
export type ParamValue = number | string | boolean;
export type Params = Record<string, ParamValue>;
export interface TempoPoint { tick: number; bpm: number }
export interface TimeSig { tick: number; num: number; den: number }
export interface AutoPoint { tick: number; value: number }
export interface Effect { type: string; order: number; bypass: boolean; mix: number; params: Params }
export interface Send { target: ID; level_db: number; pre: boolean }
export interface PadSample { media_id: ID; start: number; end: number; root_note?: number | null; fine_tune?: number; name?: string; gain?: number }
export interface PackInstrument { type: 'pack'; instrument_id: ID; version: string; params: Params; seed: number; dry: boolean; pads: Record<ID, PadSample>; pad_outputs: Record<ID, ID>; preset?: string }
export type Instrument = { type: 'synth' | 'drumkit'; preset?: string; params: Params } | PackInstrument;
export type TrackType = 'audio' | 'midi' | 'instrument' | 'sampler' | 'group' | 'fx' | 'master';
export interface Track {
  type: TrackType; name: string; color: string; order: number; height: number;
  volume_db: number; pan: number; mute: boolean; solo: boolean; record_arm: boolean; monitor: boolean;
  input: string; output: ID; instrument: Instrument | null; sampler_id: ID | null; midi_out: ID | null;
  /** ボーカルモード。音はeffectsが作り、ここは画面の状態だけ。無ければNormal */ vocal?: { enabled: boolean; preset: string | null };
  effects: Record<ID, Effect>; sends: Record<ID, Send>; automation: Record<string, AutoPoint[]>;
}
/** lyric は歌詞の1音分。音には影響しない */
export interface Note { pitch: number; start: number; duration: number; velocity: number; lyric?: string }
export interface AudioClip {
  type: 'audio'; track_id: ID; name: string; color?: string; media_id: ID; start: number; offset: number; length: number;
  gain_db: number; fade_in: number; fade_out: number; reverse: boolean; stretch: number; pitch: number;
  timebase: 'position' | 'linear' | 'stretch'; muted: boolean; effects?: Record<ID, Effect>; vocal?: VocalEdit;
}
/** 音程エディタの1音。start〜end は素材のフレーム(元の位置)。残りは元からの変化で、省略=変えない */
export interface VocalNote { start: number; end: number; /** 解析した中心の音程(MIDI、小数) */ source: number; /** 半音。100分の1がcent */ shift?: number; /** 発音位置と長さの変更後(素材のフレーム) */ to_start?: number; to_end?: number; /** ビブラートの倍率 0〜2 */ vibrato?: number; /** ゆっくりした音程のずれを直す量 0〜1 */ drift?: number; /** 手描きの曲線。[素材のフレーム, 目標の音程(MIDI、小数)]。あれば shift・vibrato・drift より優先 */ curve?: [number, number][]; /** 声質の移動(半音) */ formant?: number }
export interface VocalEdit { bypass?: boolean; notes: Record<ID, VocalNote> }
export interface MidiClip {
  type: 'midi'; track_id: ID; name: string; color?: string; start: number; length: number;
  notes: Record<ID, Note>; cc: Record<string, AutoPoint[]>; muted: boolean; effects?: Record<ID, Effect>;
}
export type Clip = AudioClip | MidiClip;
export interface Zone {
  media_id: ID; start: number; end: number; loop_start: number; loop_end: number; loop_mode: 'off' | 'forward' | 'pingpong'; loop_crossfade: number;
  root_note: number; coarse_tune: number; fine_tune: number; gain: number; pan: number;
  key_low: number; key_high: number; vel_low: number; vel_high: number; reverse: boolean; one_shot: boolean; key_track: boolean; fade_in?: number; fade_out?: number; /** 声質の移動(半音) */ formant?: number; /** 発音ごとの波形の丸め(dB) */ drive?: number; name?: string;
}
export interface Sampler { name: string; params: Params; zones: Record<ID, Zone> }
export interface Project {
  id: ID; name: string; sample_rate: number; ppq: number; key: string; scale: string;
  tempo_map: TempoPoint[]; time_signatures: TimeSig[];
  loop: { enabled: boolean; start: number; end: number };
  markers: Record<ID, { tick: number; name: string }>;
  tracks: Record<ID, Track>; clips: Record<ID, Clip>; samplers: Record<ID, Sampler>;
}
/** [path, old, new] — undefined/null-missing は {"$absent":true} で表す */
export type PatchOp = [string[], unknown, unknown];
export interface Asset { sampleRate: number; channels: Float32Array[]; length: number }
