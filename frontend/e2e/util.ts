import { expect, test as base, type Page } from '@playwright/test';
/** 48kHz/16bitモノラルWAVを作る */
export function wav(sec: number, f: (t: number) => number) { const n = Math.round(sec * 48000), b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(48000, 24); b.writeUInt32LE(96000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, f(i / 48000))) * 32767), 44 + i * 2); return b; }
export const sine = (hz: number, sec: number, a = .5) => wav(sec, t => a * Math.sin(2 * Math.PI * hz * t));
/** テストのプロジェクトを、その書き出しと一緒に消す(書き出しは、曲を消しても一覧に残るため) */
export async function dropProject(page: Page, id: string) { const u = '/api/v1/exports', r = await page.request.get(`${u}?project_id=${id}&limit=500`); if (r.ok()) for (const e of (await r.json()).exports) await page.request.delete(`${u}/${e.id}`); await page.request.delete('/api/v1/projects/' + id); }
/** テストごとに専用プロジェクトを作り、終わったら消す */
export const test = base.extend<{ app: { page: Page; pid: string; api: (m: string, p: string, b?: unknown) => Promise<any>; doc: () => Promise<any>; level: () => Promise<number> } }>({
  app: async ({ page }, use, info) => {
    const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => m.type() === 'error' && !/409|404|503/.test(m.text()) && errors.push(m.text()));
    const tag = `E2E ${info.title}`.slice(0, 60); const api = async (m: string, p: string, b?: unknown) => { const r = await page.request.fetch('/api/v1' + p, { method: m, data: b }); if (r.status() >= 400) throw new Error(`${m} ${p} ${r.status()} ${await r.text()}`); return r.status() === 204 ? null : r.json(); };
    await page.request.get('/api/v1/session'); const before = new Set((await api('GET', '/media?limit=2000')).media.map((m: any) => m.id)); const pid = (await api('POST', '/projects', { name: tag })).id;
    await page.addInitScript(id => { if (!location.protocol.startsWith('http')) return; localStorage.setItem('waveforge-last', id); if (!localStorage.getItem('waveforge-tutorial')) localStorage.setItem('waveforge-tutorial', '{"seen":true}'); }, pid); await page.goto('/'); await expect(page.getByTestId('position')).toBeVisible();
    await use({ page, pid, api, doc: async () => (await api('GET', `/projects/${pid}`)).document,
      level: () => page.evaluate(async () => { const c = document.querySelector('[data-testid=master-meter]') as HTMLCanvasElement; let best = 0; for (let i = 0; i < 20; i++) { const d = c.getContext('2d')!.getImageData(0, Math.round(c.height * .25), c.width - 12, 1).data; let w = 0; for (let x = 0; x < d.length; x += 4) if (d[x + 1] > 120 && d[x] < 240) w++; best = Math.max(best, w / (d.length / 4)); await new Promise(r => setTimeout(r, 50)); } return best; }) });
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${info.title.replace(/[^\w\u3040-\u9fff]+/g, '_')}.png` });
    await page.goto('about:blank'); await dropProject(page, pid); void before; expect(errors).toEqual([]);
  },
});
export { expect };
export async function importWav(page: Page, name: string, buf: Buffer, mode = 'track') { const ch = page.waitForEvent('filechooser'); await page.getByTestId('import').click(); await (await ch).setFiles({ name, mimeType: 'audio/wav', buffer: buf }); const d = page.getByRole('dialog', { name: 'インポート' }); await d.locator(`input[value=${mode}]`).check(); await d.getByRole('button', { name: 'インポート' }).click(); await expect(d).toBeHidden({ timeout: 30000 }); }
