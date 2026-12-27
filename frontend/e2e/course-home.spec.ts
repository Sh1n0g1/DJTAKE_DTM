import { expect, shot, test } from './course-util.ts';
test('講座 最初の試聴と版の切り替え', async ({ c }) => {
  const { page } = c; await c.home(); await expect(page.getByRole('heading', { name: '同じピアノが、どこからロックに聴こえる？' })).toBeVisible();
  await expect(page.getByTestId('course-play')).toHaveText('▶ 再生'); await shot(page, 'c_home'); await page.getByTestId('course-play').click(); await expect.poll(() => c.level(.5), { timeout: 15000 }).toBeGreaterThan(-50);
  await expect(page.getByTestId('course-gain')).toContainText('dB', { timeout: 30000 });
  // 切り替えても位置は戻らず、鳴り続ける
  let last = await c.bar(); for (const [id, point] of [['drums', '何拍目'], ['bass', '重なる瞬間'], ['rock', '5小節目から'], ['piano', '低い音']] as const) { await page.getByTestId('take-' + id).click(); await expect(page.getByTestId('course-point')).toContainText(point); const at = await c.bar(); expect((at - last + 1) % 1).toBeLessThan(.25); expect(await c.level(.8)).toBeGreaterThan(-50); last = await c.bar(); }
  await page.getByTestId('take-rock').click(); await shot(page, 'c_home_rock');
  // 全部をミュートすると止まって聴こえ、解除すると戻る
  await page.getByTestId('take-drums').click(); await page.getByRole('button', { name: 'ドラムをミュート' }).click(); await page.getByRole('button', { name: 'ピアノをミュート' }).click(); await page.waitForTimeout(2500); expect(await c.level(.6)).toBeLessThan(-55); await page.getByRole('button', { name: 'ドラムをソロ' }).click(); expect(await c.level(1.5)).toBeGreaterThan(-45);
  await page.keyboard.press('Space'); await expect(page.getByTestId('course-play')).toHaveText('▶ 再生'); await page.getByText('曲の出典と、編曲した所').click(); await expect(page.getByTestId('course-source')).toContainText('IMSLP #02206'); await expect(page.getByTestId('course-lesson-kf')).toContainText('第12回を終えると開きます');
  await page.getByRole('button', { name: '閉じる' }).click(); await expect(page.getByTestId('course')).toBeHidden();
});
test('講座 見本の複製は普通の曲になる', async ({ c }) => {
  const { page } = c; await c.home(); await page.getByRole('button', { name: 'ロック版の見本を複製して開く' }).click(); await expect(page.getByTestId('course')).toBeHidden({ timeout: 20000 }); await expect(page).toHaveTitle(/ロック版/);
  const p = (await c.api('GET', '/projects')).projects.find((x: any) => x.name.startsWith('見本: ')); expect(p.practice).toBeFalsy(); await shot(page, 'c_sample');
});
test('講座 実録の音でも聴き比べと練習ができる', async ({ c }) => {
  const { page } = c, st = await Promise.all(['piano.upright_kw', 'drums.muldjord'].map(async i => (await c.api('GET', '/instruments/' + i)).status)); test.skip(st.some(s => s !== 'ready'), '実録音源が未導入'); await c.home(); await page.getByRole('button', { name: 'アップライトピアノ(実録)' }).click(); await page.getByRole('button', { name: '生ドラム MuldjordKit(実録)' }).click(); await page.getByTestId('take-drums').click(); await page.getByTestId('course-play').click(); await expect.poll(() => c.level(1), { timeout: 25000 }).toBeGreaterThan(-45); await expect(page.getByTestId('course-gain')).toContainText('dB', { timeout: 60000 });
  await page.getByTestId('course-lesson-10').getByRole('button', { name: '始める' }).click(); await expect(page.getByTestId('course-next')).toBeVisible({ timeout: 20000 }); expect(Object.values((await c.doc()).tracks as Record<string, any>).map(t => t.instrument?.instrument_id).filter(Boolean)).toEqual(expect.arrayContaining(['piano.upright_kw', 'drums.muldjord']));
});
