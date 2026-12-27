import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(120000);
const key = (t: Tour, n: number) => t.page.locator(`[data-testid=keyboard] [data-key="${n}"]`).click({ position: { x: 8, y: 50 }, delay: 250 });
const root = async (t: Tour, v: string) => { const i = t.tour('zone:root').getByRole('textbox'); await i.fill(v); await i.press('Enter'); };
const zone = async (t: Tour) => Object.values<any>((await t.doc()).samplers[(await t.run()).refs.sampler].zones)[0];
/** 案内カードが、対象と操作に使う場所に重なっていない */
const clear = async (t: Tour, ...ids: string[]) => { const g = (await t.guide.boundingBox())!; for (const i of ids) { const b = (await t.tour(i).or(t.page.getByTestId(i)).first().boundingBox())!; expect(g.x + g.width <= b.x || b.x + b.width <= g.x || g.y + g.height <= b.y || b.y + b.height <= g.y, `案内が ${i} に重なっている`).toBe(true); } };

test('チュートリアル05 自分の操作で完了し、違う操作では合格しない', async ({ t }) => {
  const { page } = t; await t.start('05'); const before = await t.api('GET', `/projects/${t.pid}`), r = await t.run(), note = page.getByTestId('pitch-note');
  await t.at('pitch'); await page.getByTestId('guide-way').getByRole('button').click(); await shot(page, '05-pitch');
  await t.notPassed(); await t.tour('audio:pitch').click(); await expect(note).toHaveText('A4'); await expect(page.getByTestId('guide-status')).toContainText(/A4 \/ (439\.[5-9]|440\.[0-4]) Hz/); await clear(t, 'audio:pitch', 'pitch-note', 'audio:wave'); await shot(page, '05-pitch-ok'); await t.pass('none');
  // 無音は判定不能。音名も周波数も出さない
  await t.notPassed(); const res = page.waitForResponse(x => x.url().endsWith('/analysis/pitch')); await t.tour('audio:pitch').click(); const x = await (await res).json(); expect([x.midi_note, x.note ?? null, x.frequency_hz]).toEqual([null, null, null]); expect(x.reason).toBeTruthy();
  await expect(note).toHaveText('判定不能'); await expect(page.locator('aside', { has: note })).not.toContainText(/Hz \d|\d Hz/); await clear(t, 'audio:pitch', 'pitch-note'); await shot(page, '05-none');
  // ヒントのとおり、3小節目の短い「打音」も判定不能になる
  const row = (await t.tour('track:' + r.refs.track).boundingBox())!, lane = (await page.getByTestId('arrangement').boundingBox())!; await page.mouse.click(lane.x + 2 * 115.2 + 6, row.y + row.height * .7); await expect(t.tour('audio:wave')).toBeVisible(); await expect(note).toHaveText('—'); await t.tour('audio:pitch').click(); await expect(note).toHaveText('判定不能'); await shot(page, '05-hit'); await t.pass('root');
  // 近いだけの音(A3)では合格しない
  await page.getByTestId('guide-way').getByRole('button').click(); await shot(page, '05-root'); await clear(t, 'zone:root', 'zone:tune'); await root(t, 'A3'); await expect.poll(async () => (await zone(t)).root_note).toBe(57); await expect(page.getByTestId('guide-status')).toContainText('57'); await t.notPassed();
  await root(t, 'A4'); await expect.poll(async () => (await zone(t)).root_note).toBe(69); await t.pass('play');
  // 別のトラックで両方を弾いても合格しない
  await t.api('POST', `/projects/${r.projectId}/commands`, { commands: [{ type: 'load_instrument', parameters: { instrument_id: 'chip.pico' } }] }); await expect.poll(async () => Object.keys((await t.doc()).tracks).length).toBeGreaterThan(Object.keys(r.base.doc.tracks).length);
  const other = Object.entries<any>((await t.doc()).tracks).find(([, k]) => k.instrument?.instrument_id === 'chip.pico')![0]; await t.tour('track:' + other).click({ position: { x: 60, y: 12 } }); await key(t, 69); await key(t, 81); await expect(page.getByTestId('guide-status')).toContainText('○'); await t.notPassed();
  await t.tour('track:' + r.refs.inst).click({ position: { x: 60, y: 12 } }); await clear(t, 'keyboard'); await shot(page, '05-play');
  // 本文どおり、A4だけが黄色く、白い鍵を7つ右に進むとA5
  const whites = await page.locator('[data-testid=keyboard] [data-key]').evaluateAll(a => a.map(e => ({ n: +(e as HTMLElement).dataset.key!, bg: getComputedStyle(e).backgroundColor })).filter(k => ![1, 3, 6, 8, 10].includes(k.n % 12))), at = whites.findIndex(k => k.n === 69);
  expect(whites.filter(k => k.bg === 'rgb(240, 200, 118)').map(k => k.n)).toEqual([69]); expect(whites[at + 7].n).toBe(81);
  await key(t, 69); await expect(page.getByTestId('guide-status')).toContainText('次は1オクターブ上'); await t.notPassed(); await key(t, 71); await t.notPassed(); await key(t, 81); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); await shot(page, '05-done'); expect((await t.saved()).results['05']).toMatchObject({ status: 'self', notes: [] });
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/);
  const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル05 別の素材では合格せず、「音程を解析」と「適用」でも合格する。A5だけでは合格しない', async ({ t }) => {
  const { page } = t; await page.setViewportSize({ width: 1920, height: 1080 }); await t.start('05'); await page.getByTestId('guide-way').getByRole('button').click();
  // 1手順目で「無音」のクリップを選んで解析しても合格にしない(1小節 = 115px)
  const r = await t.run(), row = (await t.tour('track:' + r.refs.track).boundingBox())!, lane = (await page.getByTestId('arrangement').boundingBox())!, pick = (bar: number) => page.mouse.click(lane.x + bar * 115.2 + 8, row.y + row.height * .7);
  await pick(1); await t.tour('audio:pitch').click(); await expect(page.getByTestId('pitch-note')).toHaveText('判定不能'); await clear(t, 'audio:pitch', 'pitch-note', 'audio:wave'); await expect(page.getByTestId('guide-status')).toContainText('別の素材'); await t.notPassed(); await pick(0);
  await t.tour('audio:pitch').click(); await t.pass('none'); await t.tour('audio:pitch').click(); await t.pass('root'); await page.getByTestId('guide-way').getByRole('button').click();
  await t.tour('zone:tune').getByRole('button', { name: '音程を解析' }).click(); await expect(t.tour('zone:tune')).toContainText('A4'); await clear(t, 'zone:tune'); await t.notPassed(); await shot(page, '05-tune'); await t.tour('zone:tune').getByRole('button', { name: '適用' }).click(); await expect.poll(async () => (await zone(t)).root_note).toBe(69); await t.pass('play'); await clear(t, 'keyboard'); await shot(page, '05-play-1920');
  await key(t, 81); await expect(page.getByTestId('guide-status')).toContainText('基準の音'); await t.notPassed(); await key(t, 69); await t.pass(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了');
});

test('チュートリアル05 お手本は練習を変えず、スキップだけで最後まで進める', async ({ t }) => {
  const { page } = t; await t.start('05');
  for (const [i, s] of ['pitch', 'none', 'root', 'play'].entries()) {
    await t.at(s); const was = await t.doc(); await page.getByTestId('guide').getByRole('button', { name: 'お手本', exact: true }).click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 30000 });
    if (s === 'pitch') await expect(page.getByTestId('pitch-note')).toHaveText('A4'); if (s === 'none') await expect(page.getByTestId('pitch-note')).toHaveText('判定不能'); if (s === 'root') { const d = (await t.api('GET', `/projects/${(await t.saved()).demo}`)).document; expect(Object.values<any>(Object.values<any>(d.samplers)[0].zones)[0].root_note).toBe(69); } await shot(page, `05-demo-${i + 1}`);
    await page.getByRole('button', { name: '元に戻って自分でやる' }).click(); await expect(page.getByTestId('guide-step')).toBeVisible(); await t.at(s); await t.notPassed(); expect(await t.doc()).toEqual(was); await page.getByRole('button', { name: 'スキップ' }).click();
  }
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ'); expect((await zone(t)).root_note).toBe(69); const o = (await t.saved()).results['05']; expect(o.status).toBe('assisted'); expect(o.notes).toHaveLength(4);
});
