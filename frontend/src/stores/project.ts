import { applyPatch, TempoMap, type PatchOp, type Project, type Track } from '@engine';
import { create } from 'zustand';
import { api, ApiError, renewSession } from '../api/client.ts';
import { fail, setUI, toast, ui } from './ui.ts';

export interface Command { type: string; parameters: Record<string, any> }
export interface ExecResult { revision: number; transaction_id: string | null; results: any[]; changes: PatchOp[] }
interface State { id: string | null; revision: number; savedRevision: number; doc: Project | null; connected: boolean; /** 曲を開いている途中 */ opening: boolean; historyTick: number; chatTick: number; mediaTick: number; /** チュートリアルの練習用なら、そのレッスン番号 */ practice: string | null }
export const useProject = create<State>(() => ({ id: null, revision: 0, savedRevision: 0, doc: null, connected: false, opening: false, historyTick: 0, chatTick: 0, mediaTick: 0, practice: null }));
export const doc = () => useProject.getState().doc!;
let tmDoc: unknown, tmVal: TempoMap;
/** 現在のテンポマップ(文書が変わるまで使い回す) */
export const tempo = () => { const m = doc()?.tempo_map ?? []; if (tmDoc !== m) { tmDoc = m; tmVal = new TempoMap(m); } return tmVal; };

type Listener = (e: { type: 'doc'; doc: Project } | { type: 'patch'; ops: PatchOp[] }) => void;
const listeners = new Set<Listener>();
/** オーディオエンジンなど、Reactを通さずに変更を受け取る */
export const onDoc = (f: Listener) => { listeners.add(f); return () => { listeners.delete(f); }; };
type WsListener = (m: any) => void;
const wsl = new Set<WsListener>();
export const onServer = (f: WsListener) => { wsl.add(f); return () => { wsl.delete(f); }; };

let ws: WebSocket | null = null, retry = 0, gen = 0;
function accept(revision: number, ops: PatchOp[]) {
  const s = useProject.getState();
  if (!s.doc || revision <= s.revision) return;
  if (revision !== s.revision + 1) { void refetch(); return; }
  useProject.setState({ doc: applyPatch(s.doc, ops), revision, historyTick: s.historyTick + 1 });
  listeners.forEach(f => f({ type: 'patch', ops }));
}
async function refetch() {
  const id = useProject.getState().id; if (!id) return;
  const r = await api.get(`/projects/${id}`); if (useProject.getState().id !== id) return;
  useProject.setState(s => ({ doc: r.document, revision: r.revision, savedRevision: r.saved_revision, historyTick: s.historyTick + 1 }));
  listeners.forEach(f => f({ type: 'doc', doc: r.document }));
}
export const sendWs = (m: unknown) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
function connect(id: string, g: number) {
  const w = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/projects/${id}`);
  w.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'hello') { retry = 0; useProject.setState({ connected: true }); if (m.revision !== useProject.getState().revision) void refetch(); }
    else if (m.type === 'patch') { accept(m.revision, m.patch); if (m.actor === 'ai') toast(`AI: ${m.label}`); }
    else if (m.type === 'media') useProject.setState(s => ({ mediaTick: s.mediaTick + 1 }));
    else if (m.type === 'chat') useProject.setState(s => ({ chatTick: s.chatTick + 1 }));
    wsl.forEach(f => f(m));
  };
  w.onclose = () => { if (g !== gen) return; useProject.setState({ connected: false }); setTimeout(() => { if (g === gen) renewSession().catch(e => { if (e?.code === 'login') gen++; /* ログアウト・停止: つなぎ直さない */ }).finally(() => g === gen && connect(id, g)); }, Math.min(8000, 500 * 2 ** retry++)); };
}
let loads = 0;
export async function openProject(id: string) {
  const n = ++loads; useProject.setState({ opening: true });
  const r = await api.get(`/projects/${id}`).finally(() => { if (n === loads) useProject.setState({ opening: false }); }); const g = ++gen; ws?.close();
  useProject.setState(s => ({ id, practice: r.practice ?? null, doc: r.document, revision: r.revision, savedRevision: r.saved_revision, historyTick: s.historyTick + 1, chatTick: s.chatTick + 1 }));
  localStorage.setItem('waveforge-last', id);
  setUI({ trackId: null, clipIds: [], noteIds: [], range: null, samplerId: null, zoneId: null, scrollTick: 0, scrollY: 0 });
  listeners.forEach(f => f({ type: 'doc', doc: r.document })); connect(id, g);
}
export async function newProject(p: Record<string, unknown> = {}) { const r = await api.post('/projects', p); await openProject(r.id); return r.id as string; }

/** 全てのGUI編集の入口。1回の呼び出し = 1 Undo。失敗時はトーストを出してnullを返す。 */
export async function exec(commands: Command | Command[], label?: string): Promise<ExecResult | null> {
  const s = useProject.getState(); if (!s.id) return null;
  try {
    const r = await api.post<ExecResult>(`/projects/${s.id}/commands`, { commands: Array.isArray(commands) ? commands : [commands], base_revision: s.revision, on_conflict: 'merge', label });
    if (r.transaction_id && useProject.getState().id === s.id) accept(r.revision, r.changes); // 返事を待つ間に別の曲へ移った時は当てはめない
    return r;
  } catch (e) { if (e instanceof ApiError && e.code === 'revision_conflict') { await refetch(); toast('同じ箇所が別の操作で変更されたため、最新の状態に更新しました', 'error'); } else fail(e); return null; }
}
export const cmd = (type: string, parameters: Record<string, any> = {}): Command => ({ type, parameters });
async function hist(k: 'undo' | 'redo') { const s = useProject.getState(); if (!s.id) return; try { const r = await api.post(`/projects/${s.id}/${k}`); if (useProject.getState().id !== s.id) return; accept(r.revision, r.changes); toast(`${k === 'undo' ? '元に戻す' : 'やり直し'}: ${r.label}`); } catch (e) { e instanceof ApiError && e.status === 409 ? toast(e.message) : fail(e); } }
export const undo = () => hist('undo'); export const redo = () => hist('redo');
export async function save() { const s = useProject.getState(); if (!s.id) return; try { const r = await api.post(`/projects/${s.id}/save`); useProject.setState({ savedRevision: r.saved_revision }); toast('保存しました', 'ok'); } catch (e) { fail(e); } }
export const orderedTracks = (d: Project | null) => d ? Object.entries(d.tracks).sort((a, b) => a[1].order - b[1].order) : [];
/** 出力先のグループ。グループの中でなければnull */
export const parentOf = (d: Project, id: string) => { const o = d.tracks[id]?.output; return o && d.tracks[o]?.type === 'group' ? o : null; };
export interface TreeNode { id: string; t: Track; /** 外側から順の、親のグループ */ up: string[]; /** 中のトラックの数(入れ子も含む) */ size: number }
/** グループを親、そこへ出すトラックを子として、上から表示する順に並べる。同じ親の中では、元の並び順のまま */
export function trackTree(d: Project | null): TreeNode[] {
  if (!d) return []; const kids = new Map<string | null, [string, Track][]>(), out: TreeNode[] = []; for (const x of orderedTracks(d)) { const p = parentOf(d, x[0]); kids.set(p, [...kids.get(p) ?? [], x]); }
  const walk = (p: string | null, up: string[]) => { for (const [id, t] of kids.get(p) ?? []) { const n: TreeNode = { id, t, up, size: 0 }; out.push(n); walk(id, [...up, id]); n.size = out.length - out.indexOf(n) - 1; } }; walk(null, []); return out;
}
export const masterId = (d: Project | null) => d ? Object.keys(d.tracks).find(i => d.tracks[i].type === 'master')! : '';
export const selectedTrack = () => { const d = doc(), i = ui().trackId; return i && d?.tracks[i] ? d.tracks[i] : null; };
