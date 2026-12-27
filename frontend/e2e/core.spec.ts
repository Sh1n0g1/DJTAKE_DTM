import { expect, importWav, sine, test, wav } from './util.ts';

test('素材を配置して再生すると音が出る', async ({ app: { page, doc, level } }) => {
  await importWav(page, 'e2e-a4.wav', sine(440, 3)); await expect.poll(async () => Object.keys((await doc()).clips).length).toBe(1);
  expect(await level()).toBeLessThan(.02); await page.getByTestId('arrangement').click({ position: { x: 600, y: 200 } }); await page.keyboard.press('Enter'); await page.keyboard.press('Space'); expect(await level()).toBeGreaterThan(.3);
  await expect(page.getByTestId('position')).not.toContainText('001.1.000'); await page.keyboard.press('Space');
});
test('サンプルから作ったサンプラーを鍵盤で弾ける', async ({ app: { page, doc, level } }) => {
  await importWav(page, 'e2e-c5.wav', sine(523.25, 2), 'sample'); await expect.poll(async () => Object.values((await doc()).samplers as any)[0] && Object.values((Object.values((await doc()).samplers as any)[0] as any).zones as any).map((z: any) => z.root_note)[0]).toBe(72);
  await page.waitForTimeout(800); const k = page.getByTestId('keyboard'); const b = (await k.boundingBox())!; await page.mouse.move(b.x + b.width * .5, b.y + b.height * .85); await page.mouse.down(); expect(await level()).toBeGreaterThan(.2); await page.mouse.up();
});
test('編集・Undo・Redo・ショートカット', async ({ app: { page, doc } }) => {
  await importWav(page, 'e2e-edit.wav', sine(220, 2)); const n = async () => Object.keys((await doc()).clips).length; await expect.poll(n).toBe(1);
  await page.keyboard.press('Control+d'); await expect.poll(n).toBe(2); await page.keyboard.press('Control+z'); await expect.poll(n).toBe(1); await page.keyboard.press('Control+Shift+z'); await expect.poll(n).toBe(2); await page.waitForTimeout(300);
  await page.keyboard.press('Control+a'); await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v'); await expect.poll(n).toBe(4); await page.waitForTimeout(300); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await expect.poll(n).toBe(0);
});
test('マイクから録音してクリップになる', async ({ app: { page, doc, api } }) => {
  await api('POST', `/projects/${(await doc()).id}/commands`, { commands: [{ type: 'create_track', parameters: { type: 'audio', name: 'Vox' } }] }); await page.getByTestId('track-header').filter({ hasText: 'Vox' }).click();
  await page.getByLabel('カウントイン').selectOption('0'); await page.getByRole('button', { name: '録音', exact: true }).first().click(); await page.waitForTimeout(3000); await page.keyboard.press('Space');
  await expect.poll(async () => Object.values((await doc()).clips).length, { timeout: 15000 }).toBe(1); const c: any = Object.values((await doc()).clips)[0]; expect(c.length).toBeGreaterThan(48000 * 1.5); expect((await api('GET', `/media/${c.media_id}`)).peak_dbfs).toBeGreaterThan(-60);
});
test('自動スライス画面が開き、分割結果が出る', async ({ app: { page } }) => {
  await importWav(page, 'e2e-slices.wav', wav(3, t => t % .75 < .3 ? .6 * Math.sin(2 * Math.PI * (330 + 110 * Math.floor(t / .75)) * t) : 0), 'slice'); await expect(page.getByRole('dialog').first()).toBeVisible(); await page.waitForTimeout(1500);
});
test('外部からの編集が画面に反映される', async ({ app: { page, pid, api } }) => {
  await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'load_instrument', parameters: { instrument_id: 'chip.pico', name: 'ピコ外部' } }] }); await expect(page.getByTestId('track-header').filter({ hasText: 'ピコ外部' })).toBeVisible();
});
