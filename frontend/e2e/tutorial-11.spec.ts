import { readFileSync } from 'node:fs';
import { expect, shot, test as base, type Tour } from './tutorial-util.ts';

/** このテストの中で読み込んだ素材だけを、IDで消す */
const test = base.extend<{ made: Set<string> }>({
  made: [async ({ page }, use) => {
    const made = new Set<string>(), wait: Promise<unknown>[] = []; page.on('response', r => { if (r.request().method() === 'POST' && r.url().endsWith('/media/import') && r.ok()) wait.push(r.json().then(x => made.add(x.id), () => {})); });
    await use(made); await Promise.all(wait); for (const id of made) { const r = await page.request.fetch('/api/v1/media/' + id, { method: 'DELETE' }); expect([200, 204]).toContain(r.status()); }
  }, { auto: true }],
});
test.setTimeout(150000);
const status = (t: Tour) => t.page.getByTestId('guide-status'), sel = (t: Tour, label: string) => t.page.getByRole('dialog', { name: '書き出し' }).getByRole('combobox', { name: label, exact: true });
/** 「書き出す」を押し、ダウンロードしたファイルの中身を返す */
async function save(t: Tour) { const d = t.page.waitForEvent('download', { timeout: 60000, predicate: f => !f.suggestedFilename().endsWith('.txt') }); await t.tour('export:go').click(); const f = await d, path = await f.path(); await expect(t.page.getByText('完了しました')).toBeVisible(); return { name: f.suggestedFilename(), path, b: readFileSync(path) }; }
/** 製品の判定とは別に、ファイルのバイト列を読む */
function wav(b: Buffer) {
  expect(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12)).toBe('RIFFWAVE'); let f = -1, d = -1, n = 0; for (let i = 12; i + 8 <= b.length;) { const k = b.toString('latin1', i, i + 4), l = b.readUInt32LE(i + 4); if (k === 'fmt ') f = i + 8; if (k === 'data') { d = i + 8; n = l; break; } i += 8 + l + (l & 1); }
  const tag = b.readUInt16LE(f), ch = b.readUInt16LE(f + 2), bits = b.readUInt16LE(f + 14); let peak = 0; if (bits === 24) for (let i = d; i + 3 <= d + n; i += 3) peak = Math.max(peak, Math.abs(b.readIntLE(i, 3)) / 8388608);
  return { pcm: tag === 1 || (tag === 0xfffe && b.readUInt16LE(f + 24) === 1), rate: b.readUInt32LE(f + 4), bits, frames: n / ch / (bits / 8), whole: d + n <= b.length, peak };
}
/** 案内カードが対象に重なっていない */
const clear = async (t: Tour, id: string) => { const g = (await t.guide.boundingBox())!, b = (await t.tour(id).boundingBox())!; expect(g.x + g.width <= b.x || b.x + b.width <= g.x || g.y + g.height <= b.y || b.y + b.height <= g.y, `案内が ${id} に重なっている`).toBe(true); };
async function open(t: Tour) { await t.start('11'); await t.at('open'); await t.notPassed(); await t.tour('menu:file').click(); await t.page.getByRole('menuitem', { name: '書き出し…' }).click(); await t.pass('range'); }
async function listen(t: Tour, made: Set<string>) {
  const { page } = t, id = (await t.run()).vars.back; expect(made.has(id)).toBe(true); await t.at('listen'); await t.notPassed();
  // 別の素材を(キーボードで)試聴しても合格にしない。▶のEnterは試聴だけで、トラックには置かない
  const was = await t.doc();
  await page.locator(`[data-testid=media-item]:not([data-tour="media:${id}"])`).first().getByRole('button', { name: /試聴/ }).press('Enter'); await t.notPassed(); expect(await t.doc()).toEqual(was);
  await t.tour('media:' + id).getByRole('button', { name: /試聴/ }).click(); await expect(status(t)).toContainText('✓'); await expect(page.getByTestId('guide-next')).toHaveAttribute('aria-disabled', 'true'); await shot(page, '11-listen'); await t.pass(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了');
}

test('チュートリアル11 書き出したファイルの中身を確かめ、ボタンで読み込み直して試聴する', async ({ t, made }) => {
  const { page } = t; await open(t); const before = await t.api('GET', `/projects/${t.pid}`); await shot(page, '11-range');
  await expect(sel(t, '形式')).toHaveValue('wav24'); await expect(sel(t, 'サンプルレート')).toHaveValue('48000'); await expect(status(t)).toContainText('ループ範囲'); await t.notPassed();
  await sel(t, '範囲').selectOption('loop'); await sel(t, '形式').selectOption('wav16'); await expect(status(t)).toContainText('WAV 24bit PCM'); await t.notPassed(); await sel(t, '形式').selectOption('wav24'); await t.pass('export'); await t.notPassed(); await expect(page.getByTestId('guide-way')).toBeHidden(); await clear(t, 'dialog:export'); await shot(page, '11-export-before');
  const f = await save(t), w = wav(f.b); expect(w).toMatchObject({ pcm: true, bits: 24, rate: 48000, whole: true }); expect(w.frames).toBeGreaterThan(4 * 48000); expect(w.frames).toBeLessThan(8 * 48000); expect(w.peak).toBeGreaterThan(.01); expect(w.peak).toBeLessThan(1);
  await expect(status(t)).toContainText(`48000 Hz / 24 bit PCM / ${(w.frames / 48000).toFixed(2)} 秒 / 最大 ${(20 * Math.log10(w.peak)).toFixed(1)} dBFS`); await shot(page, '11-export'); await t.pass('back'); await t.notPassed(); await shot(page, '11-back');
  await page.getByRole('button', { name: '書き出したWAVを読み込む' }).click(); const d = page.getByRole('dialog', { name: 'インポート' }); await d.locator('input[value=library]').check(); await expect(d.getByRole('button', { name: 'インポート' })).toBeEnabled(); await clear(t, 'dialog:import'); await shot(page, '11-import'); await t.notPassed(); await d.getByRole('button', { name: 'インポート' }).click(); await expect(d).toBeHidden({ timeout: 30000 }); await t.pass('listen');
  const m = await t.api('GET', '/media/' + (await t.run()).vars.back); expect(m.frames).toBe(w.frames); await listen(t, made); await shot(page, '11-done');
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/); const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル11 範囲や形式が違う書き出しと、違うファイルの読み込みでは合格しない。自分で選んだファイルで完了する', async ({ t, made }) => {
  const { page } = t; await page.setViewportSize({ width: 1920, height: 1080 }); await open(t); await clear(t, 'dialog:export'); await sel(t, '範囲').selectOption('loop'); await t.pass('export'); await clear(t, 'dialog:export');
  // 手順を進めた後で設定を変えて書き出す
  await sel(t, '範囲').selectOption('project'); const all = wav((await save(t)).b); expect(all.frames).toBeGreaterThan(8 * 48000 - 1); await expect(status(t)).toContainText('プロジェクト全体'); await t.notPassed(); await shot(page, '11-wrong-range');
  await sel(t, '範囲').selectOption('loop'); await sel(t, '形式').selectOption('wav16'); const low = await save(t); expect(wav(low.b).bits).toBe(16); await expect(status(t)).toContainText('16bit'); await t.notPassed();
  await sel(t, '形式').selectOption('wav24'); await sel(t, 'サンプルレート').selectOption('44100'); expect(wav((await save(t)).b).rate).toBe(44100); await expect(status(t)).toContainText('44100 Hz'); await t.notPassed();
  await sel(t, 'サンプルレート').selectOption('48000'); const good = await save(t); expect(wav(good.b)).toMatchObject({ bits: 24, rate: 48000 }); await t.pass('back');
  await page.getByTestId('guide-way').getByRole('button', { name: '閉じる' }).click();
  const load = async (b: Buffer) => { const ch = page.waitForEvent('filechooser'); await page.getByTestId('import').click(); await (await ch).setFiles({ name: good.name, mimeType: 'audio/wav', buffer: b }); const d = page.getByRole('dialog', { name: 'インポート' }); await d.locator('input[value=library]').check(); await d.getByRole('button', { name: 'インポート' }).click(); await expect(d).toBeHidden({ timeout: 30000 }); };
  // 長さが同じでも、16bitで書き出した方のファイルは別のもの
  expect(wav(low.b).frames).toBe(wav(good.b).frames); await load(low.b); await expect(status(t)).toContainText('別のファイル'); await t.notPassed(); await load(good.b); await t.pass('listen'); expect(made.size).toBe(2); await listen(t, made);
});

test('チュートリアル11 お手本は練習を変えず、スキップだけで最後まで進める', async ({ t, made }) => {
  const { page } = t; await t.start('11'); const g = page.getByTestId('guide'), demo = g.getByRole('button', { name: 'お手本', exact: true });
  for (const s of ['open', 'range', 'export', 'back', 'listen']) {
    await t.at(s); if (['range', 'back'].includes(s)) await expect(demo).toBeDisabled(); else { const was = await t.doc(); await demo.click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 60000 }); await page.getByRole('button', { name: '元に戻って自分でやる' }).click(); await t.at(s); await t.notPassed(); expect(await t.doc()).toEqual(was); }
    await page.getByRole('button', { name: 'スキップ' }).click();
  }
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ', { timeout: 60000 }); expect(made.size).toBe(1); const o = (await t.saved()).results['11']; expect(o.status).toBe('assisted'); expect(o.notes).toHaveLength(5);
});
