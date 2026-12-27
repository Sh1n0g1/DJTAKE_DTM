import { expect, shot, test } from './course-util.ts';
const cell = (page: any, pad: number, step: number) => page.locator(`[data-testid=course-grid] [data-pad="${pad}"][data-step="${step}"]`);
test('講座01 拍をタップする', async ({ c }) => {
  const { page } = c; await c.start('01'); await shot(page, 'c01_listen'); await expect(page.getByTestId('course-next')).toBeDisabled(); await c.hear('one', 'all'); await c.next();
  await page.getByTestId('predict-0').click(); await expect(page.getByText('拍と拍の間隔です')).toBeVisible(); await page.getByTestId('predict-1').click(); await c.next();
  // 画面の拍の表示に合わせて、1から4回タップする
  const tap = () => page.evaluate(() => new Promise<void>(ok => { const b = document.querySelector('[data-testid=course-tap]')!, n = b.querySelector('.num')!; let last = n.textContent, k = 0; const f = () => { const v = n.textContent; if (v !== last) { last = v; if (k || v === '1') { b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); if (++k === 4) return ok(); } } requestAnimationFrame(f); }; f(); }));
  if (await page.getByTestId('course-play').textContent() === '▶ 再生') await page.getByTestId('course-play').click(); await tap(); await expect(page.getByTestId('task-tap')).toHaveAttribute('data-done', 'true'); await expect(page.getByTestId('task-slow')).toHaveAttribute('data-done', 'false'); await shot(page, 'c01_tap');
  await page.getByRole('button', { name: '70 BPM' }).click(); await expect.poll(async () => (await c.doc()).tempo_map[0].bpm).toBe(70); await page.waitForTimeout(600); await tap(); await expect(page.getByTestId('task-slow')).toHaveAttribute('data-done', 'true');
});
test('講座02 ドラムを組み立てる', async ({ c }) => {
  const { page } = c; await c.start('02'); await c.hear('kick', 'snare', 'hat', 'beat'); await shot(page, 'c02_listen'); await c.next(); await page.getByTestId('predict-1').click(); await c.next();
  expect(await c.notes('drums')).toEqual([]); for (const s of [0, 4]) await cell(page, 36, s).click(); await expect(page.getByTestId('task-kick')).toHaveAttribute('data-done', 'true'); for (const s of [2, 6]) await cell(page, 38, s).click(); await expect(page.getByTestId('task-snare')).toHaveAttribute('data-done', 'true');
  // 取り消しで1つ戻り、やり直しで戻る
  await page.keyboard.press('Control+z'); await expect(cell(page, 38, 6)).toHaveAttribute('aria-pressed', 'false'); await page.keyboard.press('Control+Shift+z'); await expect(cell(page, 38, 6)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('task-hat').getByRole('button', { name: 'お手本を適用' }).click(); await expect(page.getByTestId('task-hat')).toContainText('お手本を使いました'); await shot(page, 'c02_grid');
  expect((await c.notes('drums')).map(n => n[0] + '@' + n[1] / 480).sort()).toEqual([...[0, 4].map(s => '36@' + s), ...[2, 6].map(s => '38@' + s), ...[0, 1, 2, 3, 4, 5, 6, 7].map(s => '42@' + s)].sort());
  await c.next(); await c.hear('own', 'nokick', 'soft'); await c.next(); await cell(page, 36, 3).click(); await page.getByTestId('keep-more').click(); await c.next(); await expect(page.getByTestId('course-done')).toBeVisible(); await shot(page, 'c02_done');
  // 次の回へ、自分のリズムが引き継がれる
  await page.getByTestId('course-done').getByRole('button', { name: /^次へ/ }).click(); await expect(page.getByTestId('course-next')).toBeVisible({ timeout: 20000 }); expect((await c.run()).lesson).toBe('03'); expect((await c.notes('drums')).some(n => n[0] === 36 && n[1] === 3 * 480)).toBe(true);
});
