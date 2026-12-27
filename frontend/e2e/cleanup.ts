/** E2Eが作った素材だけを消す。この実行の開始後にできたもので、決まった名前か、疑似マイクの録音に限る。 */
import { request } from '@playwright/test';
export default async () => {
  const r = await request.newContext({ baseURL: process.env.BASE_URL ?? 'http://localhost:5041' }); await r.get('/api/v1/session');
  for (const m of (await (await r.get('/api/v1/media?limit=2000')).json()).media) if (m.created_at * 1000 >= +process.env.E2E_START! && (/^(e2e-|g4( |$))/.test(m.name) || (m.kind === 'recording' && /^Fake /.test(m.device ?? '')))) await r.delete(`/api/v1/media/${m.id}`);
  await r.dispose();
};
