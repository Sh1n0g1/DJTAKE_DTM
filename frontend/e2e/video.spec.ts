import { expect, test } from './util.ts';
test('小節を指定して、歌詞つきの縦動画を書き出す', async ({ app }) => {
  test.setTimeout(120_000);
  const { page, pid, api } = app, shot = (n: string) => process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null;
  await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'create_track', parameters: { type: 'instrument', id: 'V', name: 'ボーカル' } }, { type: 'create_midi_clip', parameters: { id: 'ly', track_id: 'V', length: 15360, notes: [...'あさのまどぎわできみのあしおと'].map((lyric, i) => ({ pitch: 72 + i % 5, start: i * 960, duration: 900, lyric })) } }] });
  await page.getByRole('menuitem', { name: 'ファイル' }).click(); await page.getByRole('menuitem', { name: '書き出し…', exact: true }).click(); const d = page.getByRole('dialog', { name: '書き出し' });
  await d.getByLabel('形式').selectOption('mp4'); await expect(d.getByAltText('動画の見本')).toBeVisible(); await expect(d.getByRole('radio', { name: 'バー' })).toBeChecked(); await shot('video-landscape');
  await d.getByRole('radio', { name: /縦動画/ }).click(); await expect(d.getByRole('radio', { name: 'サークル' })).toBeChecked(); await d.getByRole('radio', { name: 'クリップ' }).click(); await expect(d.getByText('縦に詰めて並べます')).toBeVisible(); await page.waitForTimeout(1500); await shot('video-clips'); await d.getByLabel('タイトル').fill('朝のうた'); await d.getByLabel('作者').fill('DJ TAKE');
  await d.getByLabel('範囲').selectOption('bars'); await d.getByLabel('開始の小節').fill('2'); await d.getByLabel('開始の小節').press('Enter'); await d.getByLabel('終わりの小節').fill('2'); await d.getByLabel('終わりの小節').press('Enter'); await expect(d.getByTestId('span')).toContainText('長さ');
  await page.waitForTimeout(1200); await shot('video-portrait');
  await d.getByTestId('artwork').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('nope') }); await expect(page.getByText('画像を読めません')).toBeVisible();
  await d.getByTestId('artwork').setInputFiles('public/demo-cat-candy.jpg'); await expect(d.getByRole('radio', { name: '最初の画面' })).toBeChecked(); await page.waitForTimeout(1500); await shot('video-cover');
  const req = page.waitForRequest(r => r.url().endsWith('/video')), dl = page.waitForEvent('download', { timeout: 100_000 }); await d.getByRole('button', { name: '書き出す', exact: true }).click();
  expect((await req).postDataJSON()).toMatchObject({ orientation: 'portrait', style: 'clips', artwork: expect.stringMatching(/^data:image\/jpeg;base64,/), title: '朝のうた', author: 'DJ TAKE', lyrics: true, range: 'custom', start_tick: 3840, end_tick: 7680 });
  expect((await dl).suggestedFilename()).toBe('朝のうた.mp4'); await expect(d).toContainText('完了しました'); await shot('video-done');
  // 秒での指定は、音だけの書き出しでも使える
  await d.getByLabel('形式').selectOption('mp3'); await d.getByLabel('範囲').selectOption('seconds'); await d.getByLabel('終わりの秒').fill('3.5'); await d.getByLabel('終わりの秒').press('Enter'); await expect(d.getByTestId('span')).toContainText('0:03.5'); await shot('audio-seconds');
});
