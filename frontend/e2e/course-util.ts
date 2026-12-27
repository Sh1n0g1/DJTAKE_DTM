import { expect, test as base, type Page } from '@playwright/test';
/** 音楽制作講座用。元の曲を1つ作り、終わったら、このテストが作った曲と練習プロジェクトだけを消す。元の曲が変わっていないことも毎回確かめる。 */
export interface Kit {
  page: Page; pid: string; api: (m: string, p: string, b?: unknown) => Promise<any>; saved: () => Promise<any>; run: () => Promise<any>; doc: () => Promise<any>;
  /** ノートを [音高, 開始tick] の一覧で読む */
  notes: (ref: string) => Promise<[number, number, number, number][]>; home: () => Promise<void>; start: (lesson: string) => Promise<void>; next: () => Promise<void>; hear: (...takes: string[]) => Promise<void>;
  /** スピーカーへ出ている信号の実効値(dBFS)。secの間で一番大きい値 */
  level: (sec?: number) => Promise<number>; bar: () => Promise<number>;
}
export const test = base.extend<{ c: Kit }>({
  c: async ({ page }, use, info) => {
    const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => m.type() === 'error' && !/409|404|503/.test(m.text()) && errors.push(m.text()));
    const api = async (m: string, p: string, b?: unknown) => { const r = await page.request.fetch('/api/v1' + p, { method: m, data: b }); if (r.status() >= 400) throw new Error(`${m} ${p} ${r.status()} ${await r.text()}`); return r.status() === 204 ? null : r.json(); };
    await page.request.get('/api/v1/session'); const pid = (await api('POST', '/projects', { name: `E2E ${info.title}`.slice(0, 60) })).id, before = JSON.stringify((await api('GET', `/projects/${pid}`)).document), made = new Set<string>();
    page.on('response', async r => { if (r.request().method() === 'POST' && r.status() === 201 && /\/tutorial\/(projects|course|course\/sample)$|\/projects\/[^/]+\/duplicate$/.test(r.url())) try { made.add((await r.json()).id); } catch { /* 画面が閉じた後の応答 */ } });
    await page.addInitScript(id => {
      if (!location.protocol.startsWith('http')) return; if (!localStorage.getItem('e2e-init')) { localStorage.setItem('e2e-init', '1'); localStorage.setItem('waveforge-last', id); localStorage.setItem('waveforge-tutorial', '{"seen":true}'); }
      const c = AudioNode.prototype.connect as any; (AudioNode.prototype as any).connect = function (d: any, ...a: any[]) { if (d instanceof AudioDestinationNode) { const n = this.context.createAnalyser(); n.fftSize = 8192; c.call(this, n); (window as any).__out = n; } return c.call(this, d, ...a); };
    }, pid);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('waveforge-course') ?? '{}')), run = async () => { const s = await saved(); return s.runs?.[s.active]; }, doc = async () => (await api('GET', `/projects/${(await run()).projectId}`)).document;
    const c: Kit = {
      page, pid, api, saved, run, doc, notes: async ref => { const r = await run(), d = await doc(); return Object.values(d.clips as Record<string, any>).filter(x => x.track_id === r.refs[ref]).flatMap(x => Object.values(x.notes as Record<string, any>).map(n => [n.pitch, n.start + x.start, n.duration, n.velocity] as [number, number, number, number])).sort((a, b) => a[1] - b[1] || a[0] - b[0]); },
      home: async () => { await page.goto('/'); await expect(page.getByTestId('position')).toBeVisible(); await page.getByRole('menuitem', { name: '学ぶ' }).click(); await page.getByRole('menuitem', { name: '音楽制作講座…' }).click(); await expect(page.getByTestId('course-point')).toBeVisible({ timeout: 20000 }); },
      start: async lesson => { await c.home(); await page.getByTestId('course-lesson-' + lesson).getByRole('button', { name: '始める', exact: true }).click(); await expect(page.getByTestId('course-next')).toBeVisible({ timeout: 20000 }); },
      next: async () => { await expect(page.getByTestId('course-next')).toBeEnabled({ timeout: 15000 }); await page.getByTestId('course-next').click(); },
      hear: async (...takes) => { for (const t of takes) { await page.getByTestId('hear-' + t).click(); await expect(page.getByTestId('hear-' + t)).toContainText('✓', { timeout: 15000 }); } },
      level: (sec = 1) => page.evaluate(async s => { const n = (window as any).__out as AnalyserNode; if (!n) return -200; const b = new Float32Array(n.fftSize); let m = 0; for (const end = performance.now() + s * 1000; performance.now() < end;) { n.getFloatTimeDomainData(b); m = Math.max(m, Math.sqrt(b.reduce((a, x) => a + x * x, 0) / b.length)); await new Promise(r => setTimeout(r, 60)); } return m ? 20 * Math.log10(m) : -200; }, sec),
      bar: async () => { const x = await page.getByTestId('course-roll').locator('line[stroke="#fff"]').getAttribute('x1'), w = Number(await page.getByTestId('course-roll').locator('svg').getAttribute('width')); return (Number(x) - 44) / (w - 48); },
    };
    await use(c); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${info.title.replace(/[^\w\u3040-\u9fff]+/g, '_')}.png` });
    await page.goto('about:blank'); expect(JSON.stringify((await api('GET', `/projects/${pid}`)).document)).toBe(before); for (const id of [...made, pid]) await page.request.fetch('/api/v1/projects/' + id, { method: 'DELETE' }); expect(errors).toEqual([]);
  },
});
export { expect };
export const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
