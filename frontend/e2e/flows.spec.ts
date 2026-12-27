import { expect, sine, importWav, test } from './util.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const one = (pid: string, commands: any[]) => ['POST', `/projects/${pid}/commands`, { commands }] as const;

test('音源検索→ピアノロール入力→再生→書き出し', async ({ app: { page, doc, level } }) => {
  await page.getByRole('tab', { name: '音源' }).click(); await page.getByLabel('音源を検索').fill('ピコピコ'); await page.getByTestId('inst-chip.pico').dblclick();
  await expect.poll(async () => Object.values((await doc()).tracks).some((t: any) => t.instrument?.instrument_id === 'chip.pico')).toBe(true);
  await page.getByTestId('arrangement').dblclick({ position: { x: 60, y: 30 } }); const roll = page.getByTestId('piano-roll'); await expect(roll).toBeVisible(); await page.waitForTimeout(400); const c = roll.locator('canvas').last(), b = (await roll.boundingBox())!;
  void c; await page.mouse.dblclick(b.x + 120, b.y + b.height * .45); const notes = async () => (Object.values((await doc()).clips) as any[]).reduce((n, x) => n + Object.keys(x.notes ?? {}).length, 0); await expect.poll(notes).toBe(1);
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: '先頭に戻る' }).click(); await page.getByRole('button', { name: '再生', exact: true }).first().click(); expect(await level()).toBeGreaterThan(.1); await page.getByRole('button', { name: '停止', exact: true }).first().click();
  await page.getByRole('menuitem', { name: 'ファイル' }).click(); await page.getByRole('menuitem', { name: '書き出し…', exact: true }).click(); const d = page.getByRole('dialog', { name: '書き出し' }), dl = page.waitForEvent('download'), txt = page.waitForEvent('download', f => f.suggestedFilename().endsWith('_copyrights.txt')); await expect(d.getByLabel('著作権者')).toHaveValue('DJTAKE17'); await d.getByLabel('著作権者').fill('DJ TAKE'); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/export-rights.png` }); await d.getByRole('button', { name: '書き出す', exact: true }).click(); await expect(d.getByTestId('export-eta')).toContainText(/残り|まもなく/); const w = (await dl).suggestedFilename(); expect(w).toMatch(/\.wav$/); await expect(d).toContainText('LUFS');
  const f = await txt; expect(f.suggestedFilename()).toBe(w.replace(/\.wav$/, '_copyrights.txt')); const s: Buffer[] = []; for await (const x of await f.createReadStream()) s.push(x as Buffer); expect(Buffer.concat(s).toString()).toMatch(/© \d{4} DJ TAKE/); await expect(d).toContainText('_copyrights.txt');
});
test('実録音ピアノが鳴る', async ({ app: { page, pid, api, level } }) => {
  await api(...one(pid, [{ type: 'load_instrument', parameters: { instrument_id: 'piano.upright_kw' } }, { type: 'create_midi_clip', parameters: { track_id: '$0.track_id', length: 7680, notes: [0, 1, 2, 3].map(i => ({ pitch: 60 + i * 4, start: i * 480, duration: 4000, velocity: 110 })) } }])); await expect(page.getByTestId('track-header')).toHaveCount(2);
  await page.getByRole('button', { name: '再生', exact: true }).first().click(); await expect(page.getByTestId('position')).not.toContainText('001.1.000', { timeout: 15000 }); expect(await level()).toBeGreaterThan(.2);
});
test('ループ録音がテイクに分かれる', async ({ app: { page, pid, api, doc } }) => {
  await api(...one(pid, [{ type: 'create_track', parameters: { type: 'audio', name: 'Vox' } }, { type: 'set_loop', parameters: { enabled: true, start: 0, end: 1920 } }])); await page.getByTestId('track-header').filter({ hasText: 'Vox' }).click(); await page.getByLabel('カウントイン').selectOption('0');
  await page.keyboard.press('r'); await page.waitForTimeout(3200); await page.keyboard.press('r'); await expect.poll(async () => Object.keys((await doc()).clips).length, { timeout: 15000 }).toBeGreaterThan(2); const cs = Object.values((await doc()).clips) as any[]; expect(cs.filter(c => !c.muted)).toHaveLength(1); expect(new Set(cs.map(c => c.media_id)).size).toBe(1);
});
test('鍵盤の演奏をMIDI録音できる', async ({ app: { page, pid, api, doc } }) => {
  await api(...one(pid, [{ type: 'load_instrument', parameters: { instrument_id: 'kawaii.pluck', name: 'Pluck' } }])); await page.getByTestId('track-header').filter({ hasText: 'Pluck' }).click(); await page.getByLabel('カウントイン').selectOption('0'); await page.keyboard.press('r'); await page.waitForTimeout(700); const b = (await page.getByTestId('keyboard').boundingBox())!;
  for (const x of [.4, .5, .6]) { await page.mouse.move(b.x + b.width * x, b.y + b.height * .85); await page.mouse.down(); await page.waitForTimeout(200); await page.mouse.up(); await page.waitForTimeout(80); } await page.keyboard.press('r');
  await expect.poll(async () => (Object.values((await doc()).clips)[0] as any)?.notes && Object.keys((Object.values((await doc()).clips)[0] as any).notes).length).toBe(3); for (const n of Object.values((Object.values((await doc()).clips)[0] as any).notes) as any[]) expect(n.duration).toBeGreaterThan(200);
});
test('動画の範囲からサンプラーを作る', async ({ app: { page, doc } }) => {
  const ch = page.waitForEvent('filechooser'); await page.getByTestId('import').click(); await (await ch).setFiles(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/g4.webm')); const d = page.getByRole('dialog', { name: 'インポート' }); await expect(d).toContainText('vorbis'); await d.locator('input[value=library]').check(); await d.getByRole('button', { name: 'インポート' }).click(); await expect(d).toBeHidden();
  await page.getByTestId('media-item').filter({ hasText: 'g4' }).filter({ hasText: '動画' }).first().click({ button: 'right' }); await page.getByRole('menuitem', { name: /動画プレビュー/ }).click(); await page.getByLabel('終了').fill('2'); await page.getByLabel('終了').press('Enter'); await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1); await page.getByRole('button', { name: '範囲からサンプラーを作成' }).click();
  await expect.poll(async () => (Object.values((await doc()).samplers) as any[]).flatMap(s => Object.values(s.zones) as any[]).map(z => z.root_note), { timeout: 15000 }).toEqual([67]);
});
test('ミュートで無音になり、ZIP書き出しと英語表示が使える', async ({ app: { page, level, doc } }) => {
  const muted = async () => (Object.values((await doc()).tracks) as any[]).some(t => t.mute); await importWav(page, 'e2e-mute.wav', sine(300, 4)); await page.waitForTimeout(500); await page.keyboard.press('m'); await expect.poll(muted).toBe(true); await page.waitForTimeout(300); await page.keyboard.press('Space'); await page.waitForTimeout(300); expect(await level()).toBeLessThan(.02); await page.keyboard.press('m'); await expect.poll(muted).toBe(false); await page.waitForTimeout(300); expect(await level()).toBeGreaterThan(.2); await page.keyboard.press('Space');
  await page.getByRole('menuitem', { name: 'ファイル' }).click(); const dl = page.waitForEvent('download'); await page.getByRole('menuitem', { name: 'プロジェクトをZIPで書き出し' }).click(); expect((await dl).suggestedFilename()).toMatch(/\.zip$/);
  await page.getByRole('menuitem', { name: 'ヘルプ' }).click(); await page.getByRole('menuitem', { name: 'English' }).click(); await expect(page.getByRole('menuitem', { name: 'File' })).toBeVisible(); const left = await page.locator('nav [role=menuitem], [role=tab]').allInnerTexts(); expect(left.join()).not.toMatch(/[\u3040-\u30ff]/);
});

test('実録音源は、まだ読み込んでいない鍵でも最初の1打から鳴る', async ({ app: { page, pid, api, level } }) => {
  test.skip((await api('GET', '/instruments/piano.upright_kw')).status !== 'ready', '実録ピアノが未導入');
  const got: string[] = []; page.on('requestfinished', r => { if (/\/instruments\/[^/]+\/samples\//.test(r.url())) got.push(r.url()); });
  await api(...one(pid, [{ type: 'load_instrument', parameters: { instrument_id: 'piano.upright_kw', name: 'Upright' } }])); await page.getByTestId('track-header').filter({ hasText: 'Upright' }).click(); expect(got).toHaveLength(0);
  const b = (await page.getByTestId('keyboard').boundingBox())!, n = () => got.length;
  for (const x of [.5, .6]) { const c = n(); await page.mouse.move(b.x + b.width * x, b.y + b.height * .85); await page.mouse.down(); await expect.poll(n).toBeGreaterThan(c); expect(await level()).toBeGreaterThan(.1); await page.mouse.up(); await page.waitForTimeout(1500); }
});
