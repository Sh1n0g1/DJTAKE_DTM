import type { Page } from '@playwright/test';
import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(150000);
const PIANO = 'piano.upright_kw';
/** 鍵の上端(0)〜下端(1)を押す */
const key = async (page: Page, pitch: number, y: number, ms = 250) => { const b = (await page.locator(`[data-key="${pitch}"]`).boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + 2 + (b.height - 4) * y); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up(); };
/** 鍵盤の左の「読み込み中…」が、一度出てから消えるまで待つ */
const loaded = async (page: Page) => { await expect(page.getByTestId('keyboard')).toContainText('読み込み中', { timeout: 5000 }).catch(() => {}); await expect(page.getByTestId('keyboard')).not.toContainText('読み込み中', { timeout: 30000 }); };
const pad = (page: Page, note: number, ms = 40) => key(page, note, .5, ms);
const status = (page: Page) => page.getByTestId('guide-status');
const hats = async (page: Page, gap: number) => { await pad(page, 46); await page.waitForTimeout(gap); await pad(page, 42); };
const pads = async (t: Tour) => { const d = await t.doc(), r = await t.run(); return d.tracks[r.refs.drums].instrument.pads; };
const media = async (t: Tour, name: string) => (await t.api('GET', '/tutorial/materials')).materials[name].media_id as string;

test('チュートリアル06 実録ピアノの強弱、ハットのチョーク、パッドの差し替えを自分の操作で完了する', async ({ t }) => {
  const { page } = t; expect((await t.api('GET', '/instruments/' + PIANO)).status, '実録ピアノが未導入だと、この試験は実施できない').toBe('ready'); const before = await t.api('GET', `/projects/${t.pid}`);
  await t.start('06'); await t.at('ready'); await page.getByRole('button', { name: 'ここから開く' }).click(); await expect(t.tour('inst:search')).toBeVisible(); await shot(page, '06-ready'); await t.pass('soft');
  // 強く弾いても「弱く」は合格しない
  // 弾く前に録音を読み込むので、読み込みが終われば最初の1打から鳴る
  await loaded(page);
  await key(page, 60, 1); await expect(status(page)).toContainText('強い録音が鳴りました'); await t.notPassed();
  // 電子音で代わりに弱く弾いても合格しない
  const r = await t.run(), piano = r.refs.piano; await t.tour('right:instruments').click(); await t.tour('inst:search').fill('ピコピコ'); await page.getByTestId('inst-chip.pico').dblclick(); await expect.poll(async () => (await t.doc()).tracks[piano].instrument.instrument_id).toBe('chip.pico');
  await key(page, 60, 0); await expect(status(page)).toContainText('別のもの'); await t.notPassed();
  await page.getByTestId('track-header').first().click({ position: { x: 60, y: 12 } }); await page.keyboard.press('Control+z'); await expect.poll(async () => (await t.doc()).tracks[piano].instrument.instrument_id).toBe(PIANO); await t.tour(`track:${piano}`).click({ position: { x: 60, y: 12 } });
  await expect(status(page)).toContainText('強い録音が鳴りました'); // 画面にも実録ピアノが戻ってから弾く
  await key(page, 60, 0); await expect(status(page)).toContainText('弱い録音('); const soft = (await status(page).textContent())!.match(/弱い録音\((.+?)\)が/)![1]; await shot(page, '06-soft'); await t.pass('strong');
  // 弱い録音では「強く」は合格しない
  await key(page, 60, 0); await expect(status(page)).toContainText('まだ弱い録音です'); await t.notPassed();
  await key(page, 60, 1); await expect(status(page)).toContainText('強い録音('); const strong = (await status(page).textContent())!.match(/強い録音\((.+?)\)に/)![1]; expect(strong).not.toBe(soft); console.log(`録音の切り替え: ${soft} → ${strong}`);
  await expect(page.getByTestId('guide-next')).toHaveAttribute('aria-disabled', 'true'); await shot(page, '06-strong'); await t.pass('hat');
  // 閉じるだけ、開くだけ、十分遅れて閉じる、は合格しない
  await pad(page, 42); await t.notPassed(); await hats(page, 2500); await expect(status(page)).toContainText('残っているうちに'); await t.notPassed();
  await hats(page, 60); await expect(status(page)).toContainText('✓'); await shot(page, '06-hat'); await t.pass('replace');
  await expect(page.getByTestId('pad-snare')).toBeVisible(); // 音源を読み込んだ時に、サンプラーのパネルは開いている
  // パッドを選んだだけ、素材を選んだだけでは合格しない
  const box = t.tour('pad:replace'), hit = await media(t, 'hit'); await page.getByTestId('pad-snare').getByRole('button').first().click(); await expect(box).toContainText('差し替え先: スネア'); await box.getByLabel('素材').selectOption(hit); await t.notPassed(); await shot(page, '06-replace'); { const b = (await box.boundingBox())!, q = (await box.getByRole('button', { name: '差し替え', exact: true }).boundingBox())!; expect(q.x + q.width, 'ボタンが枠からはみ出さない').toBeLessThanOrEqual(b.x + b.width + 1); }
  await box.getByRole('button', { name: '差し替え', exact: true }).click(); await expect(status(page)).toContainText('✓'); expect(Object.keys(await pads(t))).toEqual(['snare']); expect((await pads(t)).snare.media_id).toBe(hit); await t.pass('hit');
  await pad(page, 36); await expect(status(page)).toContainText('別のパッド'); await t.notPassed(); await pad(page, 38, 200); await expect(status(page)).toContainText('差し替えた音'); await shot(page, '06-hit'); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); expect((await t.saved()).results['06']).toMatchObject({ status: 'self', notes: [] }); await shot(page, '06-done');
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/);
  const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル06 お手本は練習を変えず、素材のドラッグでも差し替えられる', async ({ t }) => {
  const { page } = t; await t.start('06'); await t.at('ready'); await expect(page.getByRole('button', { name: 'お手本', exact: true })).toBeDisabled(); await t.pass('soft'); await loaded(page);
  const same = async (step: string, sound?: string) => { const a = await t.doc(); await page.getByRole('button', { name: 'お手本', exact: true }).click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 30000 }); if (sound) await expect(page.getByTestId('strip-' + (await t.api('GET', `/projects/${(await t.saved()).demo}`).then(p => Object.entries(p.document.tracks).find(([, x]: any) => x.name === sound)![0]))), 'お手本の音がメーターに出る').not.toContainText('-∞'); await page.getByRole('button', { name: '元に戻って自分でやる' }).click(); await t.at(step); await expect(status(page)).toBeVisible(); expect(await t.doc()).toEqual(a); await t.notPassed(); };
  await same('soft', 'ピアノ'); await key(page, 60, 0); await t.pass('strong'); await same('strong', 'ピアノ'); await key(page, 60, 1); await t.pass('hat'); await same('hat', 'ドラム'); await hats(page, 60); await t.pass('replace');
  await page.getByRole('button', { name: 'ここから開く' }).click(); await same('replace');
  // 右の「メディア」からパッドへドラッグ
  if (await page.getByRole('button', { name: 'ここから開く' }).count()) await page.getByRole('button', { name: 'ここから開く' }).click();
  const hit = await media(t, 'hit'); await t.tour('right:media').click(); await t.tour('media:' + hit).dragTo(page.getByTestId('pad-clap')); await expect(status(page)).toContainText('✓'); expect((await pads(t)).clap.media_id).toBe(hit); expect(Object.keys(await pads(t))).toEqual(['clap']); await t.pass('hit');
  await same('hit'); await pad(page, 38, 200); await expect(status(page)).toContainText('別のパッド'); await pad(page, 39, 200); await expect(status(page)).toContainText('差し替えた音'); await t.pass(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了');
});

test('チュートリアル06 スキップだけで最後まで進めるが、自分で完了にはならない', async ({ t }) => {
  const { page } = t; await t.start('06'); await t.at('ready'); await t.pass('soft'); const skip = page.getByRole('button', { name: 'スキップ', exact: true });
  for (const s of ['strong', 'hat', 'replace', 'hit']) { await skip.click(); await t.at(s); } expect((await pads(t)).snare.media_id).toBe(await media(t, 'hit')); await skip.click();
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ・未実施を含みます'); expect((await t.saved()).results['06'].status).toBe('assisted'); await expect(page.getByTestId('guide-done')).toContainText('スキップしました');
});

// 音源の状態の応答だけを「未導入」に差し替えて、案内の流れを確かめる。実録音が鳴るかどうかは、ここでは確かめていない
test('チュートリアル06 未導入の案内(応答を差し替え): 飛ばすとドラムから続き、未確認と残る。後で導入すれば弾ける', async ({ t }) => {
  const { page } = t; let ready = false; const off = { status: 'not_installed', message: '音源データが未導入です' };
  await page.route(u => u.pathname === '/api/v1/instruments/' + PIANO, async x => { const q = await x.fetch(), j = await q.json(); await x.fulfill({ response: q, json: ready ? j : { ...j, ...off } }); });
  await page.route(u => u.pathname === '/api/v1/instruments', async x => { const q = await x.fetch(), j = await q.json(); await x.fulfill({ response: q, json: ready ? j : { ...j, instruments: j.instruments.map((i: any) => i.id === PIANO ? { ...i, ...off } : i) } }); });
  await t.start('06'); await t.at('ready'); await page.getByRole('button', { name: 'ここから開く' }).click(); await expect(status(page)).toContainText('まだ導入されていません'); await t.notPassed();
  await t.tour('inst:search').fill('ピアノ'); await page.getByTestId('inst-' + PIANO).click(); await expect(page.getByTestId('instrument-detail').getByRole('button', { name: /公式配布元から導入/ })).toBeVisible(); await page.getByRole('button', { name: 'ヒント', exact: true }).click(); await shot(page, '06-missing');
  const skip = page.getByRole('button', { name: 'スキップ', exact: true }); await skip.click(); await t.at('hat'); expect((await t.run()).marks).toEqual({ ready: 'na' });
  await hats(page, 60); await t.pass('replace'); await skip.click(); await t.at('hit'); await pad(page, 38, 200); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('未実施を含みます'); await expect(page.getByTestId('guide-done')).toContainText('実録ピアノの強弱の切り替えは未確認です'); await shot(page, '06-missing-done');
  // やり直して飛ばした後に導入済みになったら、「戻る」で弱奏・強奏の手順が現れる
  await page.getByRole('button', { name: 'このレッスンをやり直す' }).click(); await t.at('ready'); await expect(status(page)).toContainText('まだ導入されていません'); await skip.click(); await t.at('hat'); ready = true; await page.getByRole('button', { name: '戻る', exact: true }).click(); await t.at('ready'); await expect(status(page)).toContainText('導入済み'); await t.pass('soft');
});
