import type { Locator } from '@playwright/test';
import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(170000); test.use({ actionTimeout: 15000 });
/** 案内のとおりに、下の「サンプラー」を開く */
const sampler = async (t: Tour) => { await expect(t.page.getByTestId('guide-way')).toContainText('サンプラー'); await t.tour('lower:sampler').click(); await expect(t.page.getByTestId('guide-way')).toBeHidden(); };
const knob = async (t: Tour, key: string, dy: number) => { const s = t.tour('param:' + key).getByRole('slider'); await s.scrollIntoViewIfNeeded(); const b = (await s.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; await t.page.mouse.move(x, y); await t.page.mouse.down(); await t.page.mouse.move(x, y + dy / 2, { steps: 4 }); await t.page.mouse.move(x, y + dy, { steps: 4 }); await t.page.mouse.up(); };
const db = async (b: Locator) => { await expect(b).toContainText('dB', { timeout: 20000 }); return parseFloat((await b.textContent())!.match(/-?[\d.]+(?= dB)/)![0]); };
const full = async (t: Tour) => { const x = await t.api('GET', `/projects/${(await t.run()).projectId}`); return { document: x.document, revision: x.revision }; };
/** 期待値は、同じ音符と設定をエンジンだけで鳴らして求めたトラックの音量 */
const near = (v: number, want: number) => expect(Math.abs(v - want), `${v} dB (期待 ${want} dB)`).toBeLessThan(.6);

test('チュートリアル08 自分の操作で完了し、音量を揃えないと合格しない', async ({ t }) => {
  const { page } = t; await t.start('08'); const before = await t.api('GET', `/projects/${t.pid}`), A = page.getByTestId('ab-A'), B = page.getByTestId('ab-B'), status = page.getByTestId('guide-status'), r = await t.run(), head = (id: string) => t.tour('track:' + id).click({ position: { x: 200, y: 32 } }), P = async (k: string) => (await t.doc()).tracks[r.refs[k]].instrument.params;
  await t.at('play'); await t.notPassed(); await t.tour('tp:play').click(); await t.pass('drive'); await sampler(t);
  // 別のトラックや、小さな変化では合格にしない
  await shot(page, '08-drive'); expect((await P('lead')).drive_db).toBe(12); await head(r.refs.glitch); await knob(t, 'bits', 60); await t.notPassed(); await page.keyboard.press('Control+z'); await head(r.refs.lead);
  await knob(t, 'drive_db', -9); await expect(status).toContainText('もう少し'); await t.notPassed(); await knob(t, 'drive_db', -27); await t.pass('lead_ab');
  const d0 = await full(t); near(await db(A), -28.1); await t.notPassed(); await B.click(); near(await db(B), -33.9); await expect(status).toContainText('「音量」を下げて'); await t.notPassed(); await expect(t.guide.getByRole('checkbox')).toBeDisabled(); expect(await full(t)).toEqual(d0); await shot(page, '08-lead_ab');
  // 再読込の後も「加工前」はバイパスの値
  await page.reload(); await expect(page.getByTestId('guide-resume')).toBeVisible(); await shot(page, '08-resume'); await page.getByRole('button', { name: '続きから再開' }).click(); await t.at('lead_ab'); await expect(A).toHaveAttribute('aria-checked', 'true'); await t.tour('tp:play').click(); await B.click(); near(await db(B), -33.9); await t.notPassed();
  // トラックの音量を変えると両方が測り直しになり、消音では合格にしない
  const mute = page.getByTestId('track-header').filter({ hasText: 'Glass Lead' }).getByRole('button', { name: /ミュート|Mute/ }); await mute.click(); await expect(B).toContainText('%'); expect(await db(A)).toBeLessThan(-100); await B.click(); expect(await db(B)).toBeLessThan(-100); await expect(status).toContainText('ミュート'); await t.notPassed(); await mute.click(); await expect(A).toContainText('%');
  // 「加工前」を聴きながら「音量」を下げる。1回のドラッグで揃う
  await B.click(); near(await db(B), -33.9); await knob(t, 'gain_db', 28); await expect(A).toHaveAttribute('aria-checked', 'true'); const a = await db(A), g = (await P('lead')).gain_db; console.log(`音量 ${g.toFixed(1)} dB → 調整後 ${a} dB`); near(await db(B), -33.9); expect(Math.abs(a - await db(B))).toBeLessThan(2); await shot(page, '08-lead_ab2'); await t.pass('bits');
  await shot(page, '08-bits'); expect((await P('glitch')).bits).toBe(6); await knob(t, 'bits', 6); await expect(status).toContainText('もう少し'); await t.notPassed(); await t.tour('param:bits').getByRole('button').click(); await t.tour('param:bits').locator('input').fill('4'); await page.keyboard.press('Enter'); await t.pass('glitch_ab');
  await t.tour('tp:play').click(); near(await db(A), -35.1); await t.notPassed(); await B.click(); near(await db(B), -35.5); await shot(page, '08-glitch_ab'); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); await shot(page, '08-done'); await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/); const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル08 お手本は文書を変えず、スキップだけで最後まで進める', async ({ t }) => {
  const { page } = t; await t.start('08'); const r = await t.run();
  for (const id of ['play', 'drive', 'lead_ab', 'bits', 'glitch_ab']) {
    await t.at(id); const b = t.guide.getByRole('button', { name: 'お手本' });
    if (/_ab/.test(id)) await expect(b).toBeDisabled(); else { const d = await full(t); await b.click(); await page.getByRole('button', { name: '元に戻って自分でやる' }).click({ timeout: 20000 }); await expect(page.getByTestId('guide-step')).toBeVisible(); expect(await full(t)).toEqual(d); await t.notPassed(); }
    await t.guide.getByRole('button', { name: 'スキップ' }).click();
  }
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ'); const T = (await t.doc()).tracks; expect(T[r.refs.lead].instrument.params.drive_db).toBe(20); expect(T[r.refs.glitch].instrument.params.bits).toBe(4);
});
