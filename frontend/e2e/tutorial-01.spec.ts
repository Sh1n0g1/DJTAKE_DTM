import { expect, shot, test } from './tutorial-util.ts';

test.setTimeout(90000);
test('チュートリアル01 初回の案内から最後まで、自分の操作で完了する', async ({ t }) => {
  const { page } = t; await t.open(true); const before = await t.api('GET', `/projects/${t.pid}`);
  await expect(page.getByTestId('welcome')).toBeVisible(); await shot(page, '01-welcome'); await page.getByRole('button', { name: /まず音を鳴らす/ }).click();
  await t.at('start'); await shot(page, '01-start'); await page.getByTestId('guide-next').click(); await t.at('load');
  // 別のトラックに読み込んでも合格にしない
  await expect(page.getByTestId('guide-way')).toContainText('音源'); await t.tour('right:instruments').click(); const r = await t.run(); await t.tour(`track:${r.refs.other}`).click({ position: { x: 60, y: 12 } }); await t.tour('inst:search').fill('ピコピコ'); await page.getByTestId('inst-chip.pico').dblclick(); await expect(page.getByTestId('guide-status')).toContainText('別のトラック'); await t.notPassed();
  await t.tour(`track:${r.refs.track}`).click({ position: { x: 60, y: 12 } }); await page.getByTestId('inst-chip.pico').dblclick(); await shot(page, '01-load'); await t.pass('key');
  await page.locator('[data-key="72"]').click({ position: { x: 8, y: 50 }, delay: 120 }); await t.pass('roll');
  await t.tour('lower:piano').click(); await t.pass('note'); await shot(page, '01-note');
  const b = (await t.tour('roll:canvas').boundingBox())!; await page.mouse.dblclick(b.x + 40, b.y + b.height / 2); await t.pass('loop');
  await t.tour('tp:loop').click(); await t.pass('play'); await t.tour('tp:play').click(); await t.pass('stop'); await t.tour('tp:stop').click(); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); await shot(page, '01-done');
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/);
  const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});
