import type { Locator } from '@playwright/test';
import { expect, shot, test as base, type Tour } from './tutorial-util.ts';

/** このテストが登録した素材だけを、IDで消す */
const test = base.extend<{ made: any[] }>({ made: async ({ page, t }, use) => {
  const made: any[] = [], wait: Promise<void>[] = []; page.on('response', r => { if (r.request().method() === 'POST' && r.ok() && /\/media\/(import|[^/]+\/slice)$/.test(new URL(r.url()).pathname)) wait.push(r.json().then(m => { made.push(m); }, () => {})); });
  await use(made); await Promise.all(wait); for (const m of [...made].reverse()) { await t.api('DELETE', `/media/${m.id}`); expect((await page.request.get(`/api/v1/media/${m.id}`)).status()).toBe(404); }
} });
test.setTimeout(120000);
const boxOf = async (l: Locator) => { await expect(l).toBeVisible(); return (await l.boundingBox())!; };
/** 案内カードが、その場所に少しも重なっていない */
const clear = async (t: Tour, ...ids: string[]) => { await expect.poll(async () => { const g = await boxOf(t.guide), hit: string[] = []; for (const i of ids) { const b = await boxOf(t.tour(i)); if (Math.min(g.x + g.width, b.x + b.width) - Math.max(g.x, b.x) > 0 && Math.min(g.y + g.height, b.y + b.height) - Math.max(g.y, b.y) > 0) hit.push(i); } return hit; }).toEqual([]); };
const status = (t: Tour) => t.page.getByTestId('guide-status');
const doImport = async (t: Tour, stream: string) => { const d = t.page.getByRole('dialog', { name: 'インポート' }); await d.getByRole('combobox').selectOption(stream); await expect(d.locator('input[value=library]')).toBeChecked(); await clear(t, 'import:go'); await t.tour('import:go').click(); await expect(d).toBeHidden({ timeout: 20000 }); };
/** 読み込みから、動画の画面を開くまで */
const toRange = async (t: Tour) => {
  await t.start('03'); await t.at('load'); await t.guide.getByRole('button', { name: '練習動画を読み込む' }).click(); await t.pass('stream'); await doImport(t, '0'); await t.pass('open');
  const v = (await t.run()).vars.video; await t.tour('media:' + v).getByRole('button', { name: /の操作$/ }).click(); await t.page.getByRole('menuitem', { name: '動画プレビュー / 音声の切り出し' }).click(); await t.pass('range'); return v as string;
};
const setNum = async (t: Tour, n: string, v: string) => { const i = t.page.getByRole('dialog').getByLabel(n, { exact: true }); await i.fill(v); await i.press('Enter'); };
const drag = async (t: Tour, a: number, b: number) => { const w = await boxOf(t.tour('video:wave')), y = w.y + w.height / 2, x0 = Math.round(w.x + w.width * a), x1 = Math.round(w.x + w.width * b); await t.page.mouse.move(x0, y); await t.page.mouse.down(); await t.page.mouse.move((x0 + x1) / 2, y, { steps: 4 }); await t.page.mouse.move(x1, y); await t.page.mouse.up(); return [(x0 - w.x) / w.width, (x1 - w.x) / w.width]; };

test('チュートリアル03 自分の操作で完了し、選んだ範囲と同じフレームが保存される', async ({ t, made }) => {
  const { page } = t, dlg = page.getByRole('dialog', { name: 'インポート' }); await t.start('03'); const before = await t.api('GET', `/projects/${t.pid}`);
  await t.at('load'); await t.notPassed(); await shot(page, '03-load'); await t.guide.getByRole('button', { name: '練習動画を読み込む' }).click(); await expect(dlg).toContainText('Click only'); await t.pass('stream'); await t.notPassed(); await shot(page, '03-stream');
  // 2番の音声では合格にならず、読み込み直せる
  await doImport(t, '1'); await expect(status(t)).toContainText('クリックだけの音声が選ばれました'); await t.notPassed(); expect((await t.run()).vars.video).toBeUndefined();
  await t.guide.getByRole('button', { name: '読み込み直す' }).click(); await expect(dlg).toContainText('Five sounds'); await doImport(t, '0'); await t.pass('open');
  const video = (await t.run()).vars.video, wrong = made.find(m => m.stream === 1), item = t.tour('media:' + video); expect(made.find(m => m.id === video).stream).toBe(0); await shot(page, '03-open');
  // 別の素材(2番の音声)を開いても合格にしない
  await t.tour('media:' + wrong.id).click({ button: 'right' }); await page.getByRole('menuitem', { name: /動画プレビュー/ }).click(); await expect(t.tour('video:wave')).toBeVisible(); await t.notPassed(); await page.getByRole('dialog').getByRole('button', { name: '閉じる' }).click();
  await item.getByRole('button', { name: /の操作$/ }).click(); await page.getByRole('menuitem', { name: '動画プレビュー / 音声の切り出し' }).click(); await t.pass('range');
  // クリックだけでは合格にしない。ドラッグで選ぶ
  await t.notPassed(); await clear(t, 'video:screen', 'video:wave', 'video:range', 'video:save'); await t.tour('video:wave').click(); await t.notPassed(); const dur = made.find(m => m.id === video).duration_sec;
  const [a, b] = await drag(t, .06, .16); await expect(status(t)).toContainText(`${(a * dur).toFixed(3)}〜${(b * dur).toFixed(3)} 秒`); await shot(page, '03-range'); await t.pass('hear');
  // 押した直後はまだ合格にしない。最後まで鳴ってから
  await t.notPassed(); await clear(t, 'video:screen', 'video:play', 'video:wave', 'video:save'); await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  await setNum(t, '終了', '4'); await t.tour('video:play').click(); await t.notPassed(); await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => !v.paused)).toBe(true);
  // 鳴っている途中で画面を閉じたら、聴いたことにしない
  await page.getByRole('dialog').getByRole('button', { name: '閉じる' }).click(); await expect(page.getByTestId('guide-way')).toContainText('閉じています'); await t.notPassed(); await page.getByTestId('guide-way').getByRole('button', { name: '動画の画面を開く' }).click();
  // 選んだ範囲が残っている
  expect(+(await page.getByRole('dialog').getByLabel('開始', { exact: true }).inputValue())).toBeCloseTo(a * dur, 2); await drag(t, .06, .16); await t.tour('video:play').click(); await expect(status(t)).toContainText('✓', { timeout: 10000 }); await expect(page.getByTestId('guide-next')).toHaveAttribute('aria-disabled', 'true'); await shot(page, '03-hear'); expect(await page.locator('video').evaluate((v: HTMLVideoElement) => v.paused && !v.muted)).toBe(true); await t.pass('save');
  await t.notPassed(); await clear(t, 'video:screen', 'video:save', 'video:wave'); await t.tour('video:save').click(); await expect(status(t)).toContainText('フレーム'); await shot(page, '03-save');
  const s1 = await t.api('GET', `/media/${(await t.run()).vars.sample}`); expect([s1.source.start_frame, s1.source.end_frame, s1.frames]).toEqual([Math.round(a * dur * 48000), Math.round(b * dur * 48000), Math.round(b * dur * 48000) - Math.round(a * dur * 48000)]); expect(s1.source.media_id).toBe(video);
  // 数値で選んだ範囲も同じ
  await setNum(t, '開始', '0.3'); await setNum(t, '終了', '0.65'); await t.tour('video:save').click(); await expect(status(t)).toContainText('14400〜31200 フレーム'); await t.pass('listen');
  const sample = (await t.run()).vars.sample, s2 = await t.api('GET', `/media/${sample}`); expect([s2.source.start_frame, s2.source.end_frame, s2.frames]).toEqual([14400, 31200, 16800]);
  await expect(page.getByTestId('guide-way')).toContainText('手前の画面'); await page.getByRole('dialog').getByRole('button', { name: '閉じる' }).click(); await item.getByRole('button', { name: /を試聴$/ }).click(); await t.notPassed(); await shot(page, '03-listen');
  await t.tour('media:' + sample).getByRole('button', { name: /を試聴$/ }).click(); await t.pass(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); expect((await t.saved()).results['03'].notes).toEqual([]); await shot(page, '03-done');
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page).toHaveTitle(/E2E/); const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル03 数値入力だけで選べる。お手本は練習の内容を変えず、再読込しても続けられる', async ({ t, made }) => {
  const { page } = t; const video = await toRange(t), doc = await t.doc();
  const demo = async (step: string) => { await t.guide.getByRole('button', { name: 'お手本', exact: true }).click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 30000 }); await shot(page, '03-demo-' + step); await page.getByRole('button', { name: '元に戻って自分でやる' }).click(); await t.at(step); await expect(page.getByTestId('guide-demo')).toBeHidden(); expect(await t.doc()).toEqual(doc); };
  await demo('range'); await t.notPassed(); await page.getByRole('button', { name: '動画の画面を開く' }).click(); await t.notPassed(); await setNum(t, '終了', '0.75'); await setNum(t, '開始', '0.7'); await expect(status(t)).toContainText('短すぎます'); await t.notPassed(); await setNum(t, '開始', '0.25'); await t.pass('hear');
  await demo('hear'); await t.notPassed(); await page.reload(); await page.getByRole('button', { name: '続きから再開' }).click(); await t.at('hear'); await page.getByRole('button', { name: '動画の画面を開く' }).click(); await expect(page.getByRole('dialog').getByLabel('開始', { exact: true })).toHaveValue('0.25');
  // 動画全体を保存・再生しても合格にしない
  await setNum(t, '開始', '0'); await setNum(t, '終了', '99'); await t.tour('video:play').click(); await expect(status(t)).toContainText('動画全体を再生しました', { timeout: 15000 }); await t.notPassed(); await setNum(t, '終了', '0.75'); await setNum(t, '開始', '0.25'); await t.tour('video:play').click(); await t.pass('save');
  await expect(t.guide.getByRole('button', { name: 'お手本', exact: true })).toBeDisabled(); await t.tour('video:save').click(); await t.pass('listen'); const s = await t.api('GET', `/media/${(await t.run()).vars.sample}`); expect([s.source.media_id, s.source.start_frame, s.source.end_frame]).toEqual([video, 12000, 36000]); expect(made).toHaveLength(2);
});

test('チュートリアル03 スキップだけで最後まで進め、途中から自分でもできる', async ({ t, made }) => {
  const { page } = t; await t.start('03'); const skip = async (next?: string) => { await t.guide.getByRole('button', { name: 'スキップ', exact: true }).click(); if (next) await t.at(next); };
  await t.at('load'); await skip('stream'); await expect(page.getByRole('dialog', { name: 'インポート' })).toBeVisible(); await skip('open'); expect(made).toHaveLength(1); await skip('range'); await expect(t.tour('video:wave')).toBeVisible(); await skip('hear'); await skip('save');
  await expect(page.getByRole('dialog').getByLabel('終了', { exact: true })).toHaveValue('0.75'); await skip('listen'); await skip(); await expect(page.getByTestId('done-status')).toContainText('スキップ'); const o = (await t.saved()).results['03']; expect(o.status).toBe('assisted'); expect(o.notes).toHaveLength(7); await expect.poll(() => made.length).toBe(2);
  // 範囲までを飛ばし、保存は自分で行う
  await page.getByRole('button', { name: 'このレッスンをやり直す' }).click(); await t.at('load'); await skip('stream'); await skip('open'); await skip('range'); await skip('hear'); await skip('save'); await t.tour('video:save').click(); await t.pass('listen'); const s = await t.api('GET', `/media/${(await t.run()).vars.sample}`); expect([s.source.start_frame, s.source.end_frame]).toEqual([12000, 36000]);
});

test('チュートリアル03 映像を再生できなくても音は聴ける。音が鳴らない時は「聴けた」にしない', async ({ t, made }) => {
  const { page } = t; await page.route('**/api/v1/media/*/original', r => r.fulfill({ status: 200, contentType: 'video/webm', body: 'broken' })); let block = true; await page.route('**/api/v1/media/*/audio*', r => block ? r.fulfill({ status: 503, body: '{}' }) : r.continue());
  await toRange(t); await expect(page.getByText('このブラウザでは映像を再生できない形式です')).toBeVisible(); await setNum(t, '終了', '0.75'); await setNum(t, '開始', '0.25'); await t.pass('hear');
  await t.tour('video:play').click(); await expect(page.getByText(/素材を読み込めません/).first()).toBeVisible(); await page.waitForTimeout(3500); await t.notPassed(); await shot(page, '03-broken');
  block = false; await t.tour('video:play').click(); await t.pass('save'); expect(made).toHaveLength(1);
});

test('チュートリアル03 1920×1080でも案内が操作する場所を隠さない', async ({ t, made }) => {
  await t.page.setViewportSize({ width: 1920, height: 1080 }); await toRange(t); await clear(t, 'video:screen', 'video:wave', 'video:range', 'video:save'); await drag(t, .06, .16); await t.pass('hear'); await clear(t, 'video:screen', 'video:play', 'video:wave', 'video:save'); await shot(t.page, '03-hear-1920'); expect(made).toHaveLength(1);
});
