import { expect, importWav, sine, test } from './util.ts';
test.use({ timezoneId: 'America/New_York' });
test('書き出したファイルを、後からもう一度ダウンロードして消す', async ({ app }) => {
  test.setTimeout(90_000); const { page, pid, api } = app; await importWav(page, 'e2e-a.wav', sine(440, 1));
  await expect.poll(async () => Object.keys((await app.doc()).clips).length).toBe(1);
  const j = await api('POST', `/projects/${pid}/render`, { format: 'mp3', wait: true }); await expect.poll(async () => (await api('GET', `/jobs/${j.id}`)).status, { timeout: 60_000 }).toBe('done');
  const all = (await api('GET', `/exports?project_id=${pid}`)).exports; expect(all).toHaveLength(2); const mp3 = all.find((e: any) => e.filename.endsWith('.mp3'));
  await page.getByRole('menuitem', { name: 'ファイル' }).click(); await page.getByRole('menuitem', { name: '書き出し…', exact: true }).click(); await page.getByRole('dialog').getByRole('button', { name: '書き出したファイル…' }).click();
  const d = page.getByRole('dialog', { name: '書き出したファイル' }); await expect(d).toContainText('America/New_York'); await d.getByLabel('この曲だけ').check(); await expect(d.getByRole('listitem')).toHaveCount(1);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(mp3.created_at * 1000).map(x => [x.type, x.value]));
  await expect(d.locator('time')).toContainText(`${p.month}/${p.day}`); await expect(d.locator('time')).toContainText(`${p.hour}:${p.minute}`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/exports-one.png` });
  for (const [b, end] of [[/をダウンロード/, '.mp3'], ['権利情報', '_copyrights.txt']] as const) { const dl = page.waitForEvent('download'); await d.getByRole('button', { name: b }).click(); expect((await dl).suggestedFilename().endsWith(end)).toBe(true); }
  await d.getByRole('button', { name: /を削除/ }).click(); await d.getByRole('button', { name: 'やめる' }).click(); await expect(d.getByRole('listitem')).toHaveCount(1);
  await d.getByRole('button', { name: /を削除/ }).click(); await d.getByRole('button', { name: '本当に削除' }).click(); await expect(d).toContainText('書き出したファイルはまだありません');
  expect((await api('GET', `/exports?project_id=${pid}`)).total).toBe(0);
});
