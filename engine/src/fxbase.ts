/** エフェクトの共通の土台。effects.ts と vocal/ の両方が使う。 */
/** clip はクリップに挿した時だけ付く。left=終わりまでの残りサンプル(過ぎると負)、len=クリップの長さ、back=終わりから数えた拍(tick)の長さ(サンプル) */
export interface FxContext { bpm: number; tick: number; ticksPerSample: number; playing: boolean; clip?: { left: number; len: number; back: (ticks: number) => number }; /** 曲のキーとスケール */ key?: string; scale?: string; /** midi の引数で選んだトラックで、いま鳴っている音(低い順) */ notes?: number[]; /** tick と同じ場所の、曲の頭からのサンプル数 */ frame?: number }
export type Buf = Float32Array;

export abstract class Fx {
  latency = 0;
  constructor(protected sr: number) {}
  abstract set(p: any): void;
  abstract process(L: Buf, R: Buf, n: number, c: FxContext, scL?: Buf, scR?: Buf): void;
}
