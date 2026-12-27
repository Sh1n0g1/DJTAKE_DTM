/** オーディオエディタ・スペクトラム・スペクトログラムが共有する「編集対象」と範囲。 */
import { assetKey, type AudioClip } from '@engine';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { api } from '../api/client.ts';
import type { Media } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { useProject } from '../stores/project.ts';
import { fail, ui, useUI } from '../stores/ui.ts';
import { toDisplay, toSource, type ClipMap } from './scale.ts';

/** sel/view は表示フレーム(48kHz, 対象の先頭=0) */
export const useEdit = create<{ prefer: 'clip' | 'media'; sel: [number, number] | null; cursor: number; view: [number, number] | null; key: string }>(() => ({ prefer: ui().editMediaId ? 'media' : 'clip', sel: null, cursor: 0, view: null, key: '' }));
useUI.subscribe((s, p) => { if (s.clipIds !== p.clipIds && s.clipIds.length) useEdit.setState({ prefer: 'clip' }); else if (s.editMediaId !== p.editMediaId && s.editMediaId) useEdit.setState({ prefer: 'media' }); });
const cache = new Map<string, Media>();
export interface Target { kind: 'clip' | 'media'; id: string; key: string; clip: AudioClip | null; media: Media; name: string; len: number; map: ClipMap; assetKey: string }

export function useTarget(): Target | null {
  const { prefer, key } = useEdit(), clipIds = useUI(s => s.clipIds), mediaId = useUI(s => s.editMediaId), clips = useProject(s => s.doc?.clips), [, bump] = useState(0);
  const cid = clipIds.find(i => clips?.[i]?.type === 'audio'), clip = cid && (prefer === 'clip' || !mediaId) ? clips![cid] as AudioClip : null, mid = clip ? clip.media_id : mediaId, media = mid ? cache.get(mid) : undefined;
  useEffect(() => { if (mid && !cache.has(mid)) api.get<Media>(`/media/${mid}`).then(m => { cache.set(mid, m); bump(n => n + 1); }).catch(fail); }, [mid]);
  const k = clip ? 'c' + cid : mid ? 'm' + mid : '';
  useEffect(() => { if (k !== key) useEdit.setState({ key: k, sel: null, cursor: 0, view: null }); }, [k]);
  if (!media) return null;
  const map: ClipMap = clip ? { offset: clip.offset, length: clip.length, stretch: clip.stretch, reverse: clip.reverse } : { offset: 0, length: media.frames, stretch: 1, reverse: false };
  return { kind: clip ? 'clip' : 'media', id: clip ? cid! : mid!, key: k, clip, media, name: clip ? clip.name : media.name, len: Math.max(1, Math.round(map.length * map.stretch)), map, assetKey: clip ? assetKey(clip.media_id, clip.stretch, clip.pitch) : mid! };
}
/** 解析APIの対象指定。クリップはゲイン・リバース・ストレッチ・ピッチ適用後の音を解析する。 */
export const rangeBody = (x: Target, s: number, e: number) => ({ ...(x.kind === 'clip' ? { clip_id: x.id } : { media_id: x.id }), start_sec: Math.max(0, s) / 48000, end_sec: Math.min(x.len, e) / 48000 });
export const sourceRange = (x: Target, s: number, e: number): [number, number] => { const a = toSource(x.map, s), b = toSource(x.map, e); return [Math.max(0, Math.round(Math.min(a, b))), Math.min(x.media.frames, Math.round(Math.max(a, b)))]; };
/** 範囲の試聴。クリップの音程・長さ・向き・ゲインを反映する(エフェクトは通さない)。 */
export function playRange(x: Target, s: number, e: number, loop = false) { const st = x.map.stretch, a = toSource(x.map, s) * st, b = toSource(x.map, e) * st; return audio.preview(x.assetKey, Math.max(0, Math.round(Math.min(a, b))), Math.round(Math.max(a, b)), { loop, reverse: x.map.reverse, gainDb: x.clip?.gain_db ?? 0 }); }
export const previewDisplay = (x: Target) => audio.previewPos < 0 ? -1 : toDisplay(x.map, audio.previewPos / x.map.stretch);
