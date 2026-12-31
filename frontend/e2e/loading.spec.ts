import { expect, test } from './util.ts';
test('曲を開いている間は輪が回り、開くと消える', async ({ app }) => {
  const { page, api } = app, id = (await api('POST', '/projects', { name: 'E2E 読み込み' })).id; let hold = true;
  try {
    await page.route(`**/projects/${id}`, async r => { while (hold) await new Promise(f => setTimeout(f, 50)); await r.continue(); });
    await page.getByRole('menuitem', { name: 'ファイル' }).click(); await page.getByRole('menuitem', { name: /開く/ }).first().click(); await page.getByRole('button', { name: 'E2E 読み込み', exact: true }).click();
    const s = page.getByRole('status').filter({ hasText: '曲を読み込んでいます…' }); await expect(s).toBeVisible(); await expect(s.getByTestId('spinner')).toBeVisible(); await page.waitForTimeout(400); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/opening.png` });
    hold = false; await expect(s).toHaveCount(0); await expect(page.getByText('E2E 読み込み').first()).toBeVisible();
  } finally { hold = false; await page.goto('about:blank'); await api('DELETE', `/projects/${id}`); }
});
