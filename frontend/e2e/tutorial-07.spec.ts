import type { Locator } from '@playwright/test';
import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(170000); test.use({ actionTimeout: 15000 });
/** 案内のとおりに、下の「サンプラー」を開く */
const sampler = async (t: Tour) => { await expect(t.page.getByTestId('guide-way')).toContainText('サンプラー'); await t.tour('lower:sampler').click(); await expect(t.page.getByTestId('guide-way')).toBeHidden(); };
// プリセットは全ての曲で共通なので、このテストが作ったIDだけを消す
let presets: string[] = [];
test.beforeEach(({ page }) => { presets = []; page.on('response', async r => { if (r.request().method() === 'POST' && r.status() === 201 && r.url().endsWith('/api/v1/presets')) presets.push((await r.json()).id); }); });
test.afterEach(async ({ request }) => { await request.get('/api/v1/session'); for (const id of presets) expect((await request.delete('/api/v1/presets/' + id)).ok()).toBe(true); });

const knob = async (t: Tour, key: string, dy: number) => { const s = t.tour('param:' + key).getByRole('slider'); await s.scrollIntoViewIfNeeded(); const b = (await s.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; await t.page.mouse.move(x, y); await t.page.mouse.down(); await t.page.mouse.move(x, y + dy / 2, { steps: 4 }); await t.page.mouse.move(x, y + dy, { steps: 4 }); await t.page.mouse.up(); };
const db = async (b: Locator) => { await expect(b).toContainText('dB', { timeout: 20000 }); return parseFloat((await b.textContent())!.match(/-?[\d.]+(?= dB)/)![0]); };
const full = async (t: Tour) => { const x = await t.api('GET', `/projects/${(await t.run()).projectId}`); return { document: x.document, revision: x.revision }; };
/** 期待値は、同じ音符と設定をエンジンだけで鳴らして求めたトラックの音量 */
const near = (v: number, want: number) => expect(Math.abs(v - want), `${v} dB (期待 ${want} dB)`).toBeLessThan(.6);

test('チュートリアル07 自分の操作で完了し、聴き比べは音だけを切り替える', async ({ t }) => {
  const { page } = t; await t.start('07'); const before = await t.api('GET', `/projects/${t.pid}`), A = page.getByTestId('ab-A'), B = page.getByTestId('ab-B'), status = page.getByTestId('guide-status'), r = await t.run(), head = (id: string) => t.tour('track:' + id).click({ position: { x: 200, y: 32 } });
  await t.at('play'); await t.notPassed(); await shot(page, '07-play'); await t.tour('tp:play').click(); await t.pass('pulse'); await sampler(t);
  // 反対に動かしても合格にしない
  await shot(page, '07-pulse'); await t.tour('param:pulse_width').getByRole('button', { name: '50%' }).click(); await expect(status).toContainText('0.5'); await t.notPassed();
  await t.tour('param:pulse_width').getByRole('button', { name: '12.5%' }).click(); await t.pass('pulse_ab');
  // 片方だけでは合格にしない。切り替えても文書は変わらない
  const d0 = await full(t); near(await db(A), -35); await t.notPassed(); await B.click(); await expect(B).toHaveAttribute('aria-checked', 'true'); near(await db(B), -32.6); await expect(status).toContainText('✓'); await shot(page, '07-pulse_ab');
  const v = [await db(B)]; for (let i = 0; i < 3; i++) { await page.waitForTimeout(700); v.push(await db(B)); } expect(Math.max(...v) - Math.min(...v)).toBeLessThan(.4); expect(await full(t)).toEqual(d0);
  // 再読込の後も「加工前」はレッスン開始時の値
  await page.reload(); await expect(page.getByTestId('guide-resume')).toBeVisible(); await shot(page, '07-resume'); await page.getByRole('button', { name: '続きから再開' }).click(); await t.at('pulse_ab'); await t.notPassed(); await expect(A).toHaveAttribute('aria-checked', 'true'); await t.tour('tp:play').click(); await B.click(); near(await db(B), -32.6); await t.notPassed(); await A.click(); near(await db(A), -35); expect(await full(t)).toEqual(d0);
  await t.pass('bell');
  // 元のトラックの音源を入れ替えたら合格にしない
  await expect(page.getByTestId('guide-way')).toContainText('音源'); await t.tour('right:instruments').click(); await t.tour('inst:search').fill('ベル'); await page.getByTestId('inst-kawaii.bell').click(); await expect(page.getByTestId('instrument-detail')).toBeVisible(); await page.waitForTimeout(300); await shot(page, '07-bell'); await page.getByRole('button', { name: '選択トラックに読み込む' }).click(); await expect(status).toContainText('入れ替わりました'); await t.notPassed();
  await page.keyboard.press('Control+z'); await expect(status).not.toContainText('入れ替わりました'); await page.getByRole('button', { name: '新しいトラックで使う' }).click(); await t.pass('bell_play');
  const bell = (await t.run()).vars.bell; expect((await t.doc()).tracks[bell].instrument.instrument_id).toBe('kawaii.bell'); expect((await t.doc()).tracks[r.refs.piko].instrument.instrument_id).toBe('chip.pico');
  const key = () => page.locator('[data-key="72"]').click({ position: { x: 8, y: 50 }, delay: 150 }); await head(r.refs.piko); await key(); await expect(status).toContainText('Piko Piko'); await t.notPassed(); await head(bell); await key(); await shot(page, '07-bell_play'); await t.pass('width');
  await shot(page, '07-width'); await knob(t, 'width', 20); await expect(status).toContainText('0.45'); await t.notPassed(); await knob(t, 'width', 62); await t.pass('duck');
  await shot(page, '07-duck'); await knob(t, 'ducking', -12); await expect(status).toContainText('もう少し'); await t.notPassed(); await knob(t, 'ducking', -84); await t.pass('saw_ab');
  await t.tour('tp:play').click(); const a = await db(A); await t.notPassed(); await B.click(); near(await db(B), -28.3); expect(a).toBeLessThan(-29.5); await shot(page, '07-saw_ab');
  // 「加工前」を聴きながらつまみを動かしたら「調整後」に戻り、「加工前」の値は混ざらない
  await knob(t, 'ducking', -10); await expect(A).toHaveAttribute('aria-checked', 'true'); near(await db(B), -28.3); await t.notPassed(); expect(await db(A)).toBeLessThan(-29.5); await t.pass('save');
  // 別の音源の保存では合格にしない
  const save = async (name: string) => { const p = t.tour('preset'); await p.getByRole('button', { name: '保存…' }).click(); await p.getByPlaceholder('プリセット名').fill(name); await p.getByRole('button', { name: '保存', exact: true }).click(); }, tag = Date.now().toString(36);
  await head(r.refs.piko); await save('E2E別 ' + tag); await expect(status).toContainText('別の音源'); await t.notPassed(); await head(r.refs.saw); await shot(page, '07-save'); await save('E2Eふわふわ ' + tag); await expect(status).toContainText('✓');
  // 案内のとおり、音源一覧の「自作」に加わる
  await t.tour('inst:search').fill(''); await page.getByLabel('カテゴリ').selectOption('user'); await expect(page.getByTestId('instrument-browser')).toContainText('E2Eふわふわ ' + tag); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); await shot(page, '07-done'); expect(presets).toHaveLength(2);
  const p = (await t.api('GET', '/presets?kind=pack:future.saw')).presets.find((x: any) => x.id === presets[1]); expect(p.data.params).toEqual((await t.doc()).tracks[r.refs.saw].instrument.params);
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/); const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル07 お手本は文書を変えず、スキップだけで最後まで進める', async ({ t }) => {
  const { page } = t; await t.start('07'); const r = await t.run();
  for (const id of ['play', 'pulse', 'pulse_ab', 'bell', 'bell_play', 'width', 'duck', 'saw_ab', 'save']) {
    await t.at(id); const b = t.guide.getByRole('button', { name: 'お手本' });
    if (/_ab|save/.test(id)) await expect(b).toBeDisabled(); else { const d = await full(t); await b.click(); await page.getByRole('button', { name: '元に戻って自分でやる' }).click({ timeout: 20000 }); await expect(page.getByTestId('guide-step')).toBeVisible(); expect(await full(t)).toEqual(d); await t.notPassed(); }
    await t.guide.getByRole('button', { name: 'スキップ' }).click();
  }
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ'); await expect(page.getByTestId('guide-done')).toContainText('自作プリセットの保存は行っていません');
  const T = (await t.doc()).tracks; expect(T[r.refs.piko].instrument.params.pulse_width).toBe(.125); expect(T[r.refs.saw].instrument.params).toMatchObject({ width: .4, ducking: .6 }); expect(T[(await t.saved()).runs['07'].vars.bell].instrument.instrument_id).toBe('kawaii.bell'); expect(presets).toEqual([]);
});
