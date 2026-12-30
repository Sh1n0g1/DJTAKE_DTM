import { accept, useSession, type Session } from '../account/session.ts';
import { t } from '../i18n.ts';
import { signal } from '../stores/signals.ts';
export const API = '/api/v1';
export class ApiError extends Error { constructor(public status: number, public code: string, message: string, public details?: any) { super(message); } }

let session: Promise<void> | null = null;
/** HttpOnly Cookieを受け取る。APIトークンはブラウザに渡らない。公開モードで未ログインなら、ログイン画面に切り替わる。 */
export const ensureSession = () => (session ??= (async () => {
  const r = await fetch(API + '/session'); if (!r.ok) throw new ApiError(r.status, 'session', 'サーバーに接続できません');
  const info: Session = await r.json(); accept(info); if (info.mode === 'public' && !info.user) throw new ApiError(401, 'login', 'ログインが必要です');
})().catch(e => { session = null; throw e; }));

/** 接続が切れた時に、まだ使えるかをサーバーに聞き直す */
export const renewSession = () => { session = null; return ensureSession(); };

export async function raw(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<Response> {
  await ensureSession();
  const go = () => {
    const form = body instanceof FormData, bin = body instanceof ArrayBuffer || ArrayBuffer.isView(body) || body instanceof Blob;
    return fetch(path.startsWith('/') && !path.startsWith(API) ? API + path : path, { method, ...init, headers: { 'X-Actor': 'human', ...(body !== undefined && !form && !bin ? { 'Content-Type': 'application/json' } : {}), ...init.headers }, body: body === undefined ? undefined : form || bin ? body as BodyInit : JSON.stringify(body) });
  };
  let r = await go();
  if (r.status === 401) { await renewSession(); r = await go(); } // サーバー再起動でCookieが無効になった場合
  if (!r.ok) { let e: any = {}; try { e = (await r.json()).error ?? {}; } catch { /* JSON以外のエラー */ } throw new ApiError(r.status, e.code ?? 'http', e.message ?? `HTTP ${r.status}`, e.details); }
  return r;
}
const j = async (r: Promise<Response>) => { const x = await r; return x.status === 204 ? undefined : x.json(); };
const told = async (method: string, path: string, body: unknown, r: Promise<any>) => { const result = await r; signal('api', { method, path, body, result }); return result; };
export const api = {
  get: <T = any>(p: string, init?: RequestInit): Promise<T> => /^\/projects\/[^/]+\/history\/|^\/jobs\//.test(p) ? told('GET', p, undefined, j(raw('GET', p, undefined, init))) : j(raw('GET', p, undefined, init)),
  post: <T = any>(p: string, b: unknown = {}, init?: RequestInit): Promise<T> => told('POST', p, b, j(raw('POST', p, b, init))),
  patch: <T = any>(p: string, b: unknown): Promise<T> => j(raw('PATCH', p, b)),
  put: <T = any>(p: string, b?: unknown): Promise<T> => j(raw('PUT', p, b)),
  del: <T = any>(p: string, b?: unknown): Promise<T> => j(raw('DELETE', p, b)),
  /** 進捗つきアップロード */
  upload: <T = any>(p: string, form: FormData, onProgress?: (ratio: number) => void): Promise<T> => ensureSession().then(() => new Promise((ok, ng) => {
    const max = useSession.getState().info?.max_upload_mb; if (max && [...form.values()].some(v => v instanceof File && v.size > max * 1048576)) return ng(new ApiError(413, 'too_large', t('ファイルが大きすぎます(このサーバーの上限は {n} MB)', { n: max })));
    const x = new XMLHttpRequest(); x.open('POST', API + p); x.setRequestHeader('X-Actor', 'human');
    x.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onerror = () => ng(new ApiError(0, 'network', '通信に失敗しました'));
    x.onload = () => { let b: any = {}; try { b = JSON.parse(x.responseText); } catch { /* 空の応答 */ } if (x.status < 300) signal('api', { method: 'POST', path: p, body: form, result: b }); x.status < 300 ? ok(b) : ng(new ApiError(x.status, b.error?.code ?? 'http', b.error?.message ?? `HTTP ${x.status}`, b.error?.details)); };
    x.send(form);
  })),
};
export async function waitJob(id: string, onProgress?: (p: number) => void): Promise<any> {
  for (;;) {
    const job = await api.get(`/jobs/${id}`); onProgress?.(job.progress);
    if (job.status === 'done') return job.result;
    if (job.status === 'error' || job.status === 'cancelled') throw new ApiError(500, job.status, job.error ?? '中止しました');
    await new Promise(r => setTimeout(r, 400));
  }
}
export function download(url: string, name?: string) { const a = document.createElement('a'); a.href = url; if (name) a.download = name; document.body.append(a); a.click(); a.remove(); }
