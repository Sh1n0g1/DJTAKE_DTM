import { expect, test as base, type Locator, type Page } from '@playwright/test';
/** チュートリアル用。元の曲を1つ作り、初回の状態(または案内を閉じた状態)で開く。終わったら、このテストが作った曲と練習プロジェクトだけを消す。 */
export interface Tour {
  page: Page; pid: string; api: (m: string, p: string, b?: unknown) => Promise<any>; guide: Locator;
  /** ブラウザに保存された進み具合と、いまの練習 */
  saved: () => Promise<any>; run: () => Promise<any>; doc: () => Promise<any>;
  open: (first?: boolean) => Promise<void>; start: (lesson: string) => Promise<void>;
  /** その手順の案内が出ていることを確かめる */
  at: (step: string) => Promise<void>;
  /** 達成の表示を待ち、必要なら聴感の確認に印を付けて「次へ」 */
  pass: (nextStep?: string) => Promise<void>; notPassed: () => Promise<void>;
  tour: (id: string) => Locator;
}
export const test = base.extend<{ t: Tour }>({
  t: async ({ page }, use, info) => {
    const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => m.type() === 'error' && !/409|404|503/.test(m.text()) && errors.push(m.text()));
    const api = async (m: string, p: string, b?: unknown) => { const r = await page.request.fetch('/api/v1' + p, { method: m, data: b }); if (r.status() >= 400) throw new Error(`${m} ${p} ${r.status()} ${await r.text()}`); return r.status() === 204 ? null : r.json(); };
    await page.request.get('/api/v1/session'); const pid = (await api('POST', '/projects', { name: `E2E ${info.title}`.slice(0, 60) })).id, made = new Set<string>();
    page.on('response', async r => { if (r.request().method() === 'POST' && r.status() === 201 && /\/tutorial\/projects$|\/projects\/[^/]+\/duplicate$/.test(r.url())) try { made.add((await r.json()).id); } catch { /* 画面が閉じた後の応答 */ } });
    const guide = page.getByTestId('guide'), saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('waveforge-tutorial') ?? '{}')), run = async () => { const s = await saved(); return s.runs?.[s.active]; };
    const t: Tour = {
      page, pid, api, guide, saved, run, doc: async () => (await api('GET', `/projects/${(await run()).projectId}`)).document, tour: id => page.locator(`[data-tour="${id}"]`),
      open: async (first = false) => { await page.addInitScript(([id, f]) => { if (!location.protocol.startsWith('http') || localStorage.getItem('e2e-init')) return; localStorage.setItem('e2e-init', '1'); localStorage.setItem('waveforge-last', id as string); if (!f) localStorage.setItem('waveforge-tutorial', '{"seen":true}'); }, [pid, first] as const); await page.goto('/'); await expect(page.getByTestId('position')).toBeVisible(); },
      start: async lesson => { await t.open(); await t.tour('menu:help').click(); await page.getByRole('menuitem', { name: 'チュートリアル…' }).click(); await page.getByTestId('lesson-' + lesson).getByRole('button', { name: '始める' }).click(); await expect(guide).toBeVisible({ timeout: 20000 }); },
      at: async step => { await expect(page.getByTestId('guide-step')).toHaveAttribute('data-step', step, { timeout: 20000 }); },
      pass: async nextStep => { await expect(page.getByTestId('guide-status')).toContainText('✓', { timeout: 25000 }); const c = guide.getByRole('checkbox'); if (await c.count()) await c.check(); const n = page.getByTestId('guide-next'); await expect(n).toHaveAttribute('aria-disabled', 'false'); await n.click(); if (nextStep) await t.at(nextStep); },
      notPassed: async () => { await page.waitForTimeout(500); await expect(page.getByTestId('guide-status')).toContainText('○'); await expect(page.getByTestId('guide-next')).toHaveAttribute('aria-disabled', 'true'); },
    };
    await use(t); await page.goto('about:blank'); for (const id of [...made, pid]) await page.request.fetch('/api/v1/projects/' + id, { method: 'DELETE' }); expect(errors).toEqual([]);
  },
});
export { expect };
/** 撮影(SHOTSを指定した時だけ) */
export const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
