import type { Page } from '@playwright/test';
import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(150000);
const FRAMES = 196320, REST = [88560, 91440], NOISE = [145440, 149280];
const session = async (t: Tour) => t.api('GET', `/slice-sessions/${(await t.run()).refs.session}`), status = (t: Tour) => t.page.getByTestId('guide-status');
const cuts = (s: any) => s.slices.map((x: any) => [x.start_frame, x.end_frame]);
/** 波形の上の場所。縦は0〜-90 dBFS */
const at = async (page: Page, frame: number, db = -75) => { const b = (await page.getByTestId('slicer-wave').boundingBox())!; return [b.x + frame / FRAMES * b.width, b.y + db / -90 * (b.height - 14)] as const; };
const dragTo = async (page: Page, a: readonly [number, number], b: readonly [number, number]) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 }); await page.mouse.move(...b, { steps: 4 }); await page.mouse.up(); };
const type = async (page: Page, name: string, v: string) => { const i = page.getByTestId('slicer').getByRole('spinbutton', { name, exact: true }).or(page.getByTestId('slicer').locator(`input:not([type=range])[aria-label="${name}"]`)).first(); await i.fill(v); await i.press('Enter'); };
/** 波形に描かれた印の名札の中心(フレーム)。描いた色で探す */
const markAt = (page: Page, rgb: number[]) => page.getByTestId('slicer-wave').evaluate((e, [c, n]) => { const v = e as HTMLCanvasElement, d = v.getContext('2d')!.getImageData(0, 0, v.width, v.height).data; let lo = 1e9, hi = -1; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - c[0]) < 3 && Math.abs(d[i + 1] - c[1]) < 3 && Math.abs(d[i + 2] - c[2]) < 3) { const x = i / 4 % v.width; lo = Math.min(lo, x); hi = Math.max(hi, x); } return hi < 0 ? null : (lo + hi + 1) / 2 / v.width * n; }, [rgb, FRAMES] as const);
/** カードが対象にも、操作に使う場所にも重なっていない */
const clear = async (t: Tour, name: string, ids: string[]) => {
  await expect(t.page.getByTestId('guide-frame')).toBeVisible(); await t.page.waitForTimeout(400); await shot(t.page, name); const g = (await t.guide.boundingBox())!;
  for (const id of ids) { const b = (await t.page.locator(`[data-tour="${id}"],[data-testid="${id}"]`).first().boundingBox())!, w = Math.min(g.x + g.width, b.x + b.width) - Math.max(g.x, b.x), h = Math.min(g.y + g.height, b.y + b.height) - Math.max(g.y, b.y); expect.soft(w > 1 && h > 1 ? `${name}: ${id} に ${Math.round(w)}×${Math.round(h)} 重なる` : '').toBe(''); }
};
const slide = async (page: Page, key: string, v: number) => { await page.locator(`[data-tour="slicer:${key}"] input[type=range]`).fill(String(v)); };

for (const [w, h] of [[1366, 768], [1920, 1080]] as const) test(`チュートリアル04 自分の操作で完了する ${w}x${h}`, async ({ t }) => {
  const { page } = t, n = `04-${w}`; await page.setViewportSize({ width: w, height: h }); await t.start('04'); const before = await t.api('GET', `/projects/${t.pid}`);
  await t.at('open'); await clear(t, `${n}-1open`, []); await t.notPassed(); await t.guide.getByRole('button', { name: 'スライサーを開く' }).click(); await t.pass('lower');
  // 線を下げる: 波形の横線を直接ドラッグ
  await expect(status(t)).toContainText('候補: 3個。拾えた音は3/5'); await clear(t, `${n}-2lower`, ['slicer:threshold_db', 'slicer-wave']);
  await dragTo(page, await at(page, FRAMES * .98, -20), await at(page, FRAMES * .98, -26)); await expect(status(t)).toContainText('/5'); await t.notPassed();
  await dragTo(page, await at(page, FRAMES * .98, -26), await at(page, FRAMES * .98, -62)); await expect(status(t)).toContainText('候補: 3個 → 7個。5つの音をすべて拾えました'); await t.pass('noise');
  // 雑音を拾っている間は進めない
  await expect(status(t)).toContainText('小さな雑音も拾っています'); await t.notPassed(); expect(Math.abs((await markAt(page, [232, 176, 75]))! - (NOISE[0] + NOISE[1]) / 2)).toBeLessThan(FRAMES * .02);
  await t.guide.getByRole('button', { name: 'ヒント', exact: true }).click(); const r = (await t.api('GET', '/tutorial/materials')).materials.five.threshold_range; await expect(page.getByTestId('guide-hint')).toContainText(`${r[0]} 〜 ${r[1]} dBFS`); await clear(t, `${n}-3noise`, ['slicer:threshold_db', 'slicer-wave']);
  await slide(page, 'threshold_db', 511); await expect(status(t)).toContainText('候補: 7個 → 6個。雑音は入っていません'); await t.pass('gap');
  await expect(status(t)).toContainText('3番の音が途中で分かれています'); await t.notPassed(); expect(Math.abs((await markAt(page, [229, 122, 168]))! - (REST[0] + REST[1]) / 2)).toBeLessThan(FRAMES * .02); await clear(t, `${n}-4gap`, ['slicer:min_silence_ms', 'slicer-wave']);
  await t.guide.getByRole('button', { name: 'ヒント', exact: true }).click(); await clear(t, `${n}-4hint`, ['slicer:min_silence_ms', 'slicer-wave']);
  await type(page, '最小無音長', '1000'); await expect(status(t)).toContainText('つながっています'); await t.notPassed(); await type(page, '最小無音長', '100'); await expect(status(t)).toContainText('候補: 6個 → 5個。ちょうど5つです'); await t.pass('edge');
  // 境界: 試聴だけ、欠けていない音を動かす、動かすだけ、では合格しない
  const s0 = await session(t), a = s0.slices[3].start_frame, mid = 125000; await page.mouse.click(...await at(page, mid)); await expect(page.getByTestId('slice-detail')).toBeVisible(); await clear(t, `${n}-5edge`, ['slicer-wave', 'slice-detail']); await t.guide.getByRole('button', { name: 'ヒント', exact: true }).click(); await clear(t, `${n}-5hint`, ['slicer-wave', 'slice-detail']); await t.notPassed();
  const b0 = s0.slices[1].start_frame; await dragTo(page, await at(page, b0), await at(page, b0 - 2400)); await page.mouse.click(...await at(page, 56000)); await expect(status(t)).toContainText('初めから頭が欠けていません'); await t.notPassed();
  if (w === 1366) await dragTo(page, await at(page, a), await at(page, a - 2000)); else { await page.mouse.click(...await at(page, mid)); await type(page, '開始(秒)', String((a - 2000) / 48000)); }
  await expect(status(t)).toContainText('4番の頭を動かせました。試聴して'); await t.notPassed();
  if (w === 1366) await page.mouse.click(...await at(page, mid)); else await page.getByRole('button', { name: '仕上がりを試聴' }).click(); await expect(status(t)).toContainText('ms前へ動かして試聴しました'); await t.pass('mode');
  // 割り当て方を選んでも、手で動かした境界は残る
  const moved = cuts(await session(t)); expect(moved[3][0]).toBeLessThan(a - 1000); await clear(t, `${n}-6mode`, ['map-mode', 'make-sampler']); await t.notPassed(); await page.getByTestId('map-mode').selectOption('drum'); await t.pass('map'); expect(cuts(await session(t))).toEqual(moved);
  await clear(t, `${n}-7map`, ['make-sampler', 'map-mode']); await t.notPassed(); await page.getByTestId('make-sampler').click(); await t.pass('pads');
  const run = await t.run(), d = await t.doc(), z = Object.values<any>(d.samplers[d.tracks[run.vars.pads].sampler_id].zones); expect(z.length).toBe(5); expect(new Set(z.map(x => x.key_low)).size).toBe(5); expect(z.map(x => [x.start, x.end]).sort((x, y) => x[0] - y[0])).toEqual(moved);
  await clear(t, `${n}-8pads`, ['keyboard']); const pad = page.locator('[data-key][data-flat]'); await expect(pad).toHaveCount(5); await pad.nth(2).click({ delay: 120 }); await expect(status(t)).toContainText('1種類'); await pad.nth(2).click({ delay: 120 }); await t.notPassed(); await pad.nth(0).click({ delay: 120 }); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); await shot(page, `${n}-9done`); await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/);
  const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル04 スキップだけで最後まで進める', async ({ t }) => {
  const { page } = t; await t.start('04'); const skip = async (next?: string) => { await t.guide.getByRole('button', { name: 'スキップ' }).click(); if (next) await t.at(next); };
  await skip('lower'); await skip('noise'); await expect(status(t)).toContainText('小さな雑音も拾っています'); await skip('gap'); await expect(status(t)).toContainText('途中で分かれています'); await skip('edge'); await skip('mode'); await skip('map'); await skip('pads'); await expect(page.locator('[data-key][data-flat]')).toHaveCount(5); await skip();
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ・未実施を含みます'); expect((await t.saved()).results['04'].notes.length).toBe(8);
});

test('チュートリアル04 お手本は別のスライスで動き、設定と手動の境界が元のまま戻る', async ({ t }) => {
  const { page } = t; await t.start('04'); await t.guide.getByRole('button', { name: 'スライサーを開く' }).click(); await t.pass('lower'); const pick = (s: any) => ({ revision: s.revision, params: s.params, slices: s.slices });
  const demo = async (step: string) => {
    await t.at(step); const doc = await t.doc(), own = pick(await session(t)), id = (await t.run()).refs.session, used = new Set<string>(), f = (r: any) => { const m = /slice-sessions\/(sls_\w+)/.exec(r.url()); if (m && r.method() !== 'GET') used.add(m[1]); }; page.on('request', f);
    await t.guide.getByRole('button', { name: 'お手本', exact: true }).click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 40000 }); await shot(page, `04-demo-${step}`); page.off('request', f); expect(used.has(id)).toBe(false);
    await page.getByRole('button', { name: '元に戻って自分でやる' }).click(); await t.at(step); await expect(status(t)).toBeVisible(); expect(await t.doc()).toEqual(doc); expect(pick(await session(t))).toEqual(own); await t.notPassed(); return used.size;
  };
  expect(await demo('lower')).toBe(1); await expect(page.getByTestId('slice-count')).toHaveText('3個'); await slide(page, 'threshold_db', 311); await t.pass('noise'); expect(await demo('noise')).toBe(1); await slide(page, 'threshold_db', 511); await t.pass('gap'); expect(await demo('gap')).toBe(1); await type(page, '最小無音長', '100'); await t.pass('edge');
  // 自分で動かしてから、お手本を見る
  const a = (await session(t)).slices[3].start_frame; await dragTo(page, await at(page, a), await at(page, a - 1500)); await expect(status(t)).toContainText('動かせました'); expect(await demo('edge')).toBe(1); await expect(status(t)).toContainText('動かせました'); await page.mouse.click(...await at(page, 125000)); await t.pass('mode');
  await demo('mode'); await expect(page.getByTestId('map-mode')).toHaveValue('chromatic'); await page.getByTestId('map-mode').selectOption('drum'); await t.pass('map'); await demo('map'); await expect(page.getByTestId('slicer')).toBeVisible(); await expect(page.getByTestId('map-mode')).toHaveValue('drum');
  await page.getByTestId('make-sampler').click(); await t.pass('pads'); await demo('pads'); await expect(page.locator('[data-key][data-flat]')).toHaveCount(5);
});

test('チュートリアル04 閉じたスライサーを開き直し、始めの状態へ戻せる', async ({ t }) => {
  const { page } = t; await t.start('04'); const menu = async (name: string) => { if (await t.tour('right:media').getAttribute('aria-selected') !== 'true') await t.tour('right:media').click(); await page.getByRole('button', { name: `${name}の操作` }).click(); await page.getByRole('menuitem', { name: '自動スライス' }).click(); await expect(page.getByTestId('slicer')).toBeVisible(); }, close = () => page.getByTestId('slicer').getByRole('button', { name: '閉じる', exact: true }).click();
  // 別の素材では進まない。「5つの音」は「⋯」から開いても練習用の設定になる
  await menu('練習素材 単音(A4)'); await expect(status(t)).toContainText('別の素材'); await t.notPassed(); await close(); await menu('練習素材 5つの音'); await expect(page.getByTestId('slice-count')).toHaveText('3個'); await t.pass('lower');
  await close(); await expect(page.getByTestId('guide-way')).toContainText('閉じています'); await shot(page, '04-closed'); await t.notPassed(); await page.getByTestId('guide-way').getByRole('button', { name: 'スライサーを開く' }).click(); await expect(page.getByTestId('slice-count')).toHaveText('3個');
  // 途中で閉じて「⋯」から開いても、初期設定(6分割)の別のスライスで合格しない
  await close(); await menu('練習素材 5つの音'); await expect(page.getByTestId('slice-count')).toHaveText('3個'); await t.notPassed(); await slide(page, 'threshold_db', 500); await t.pass('noise'); await t.pass('gap'); await type(page, '最小無音長', '100'); await t.pass('edge');
  // 数字を打ち、再読込しても続きから判定できる
  const s = await session(t), a = s.slices[3].start_frame; await page.mouse.click(...await at(page, 125000)); await type(page, '開始(秒)', String((a - 1440) / 48000)); await expect(status(t)).toContainText('動かせました'); await page.reload(); await page.getByRole('button', { name: '続きから再開' }).click(); await t.at('edge'); await expect(page.getByTestId('slicer')).toBeVisible(); await expect(status(t)).toContainText('動かせました'); await t.notPassed();
  await t.guide.getByRole('button', { name: 'やり直す…' }).click(); await t.guide.getByRole('button', { name: 'この手順の始めに戻す' }).click(); await expect.poll(async () => cuts(await session(t))).toEqual(cuts(s)); await t.at('edge'); await t.notPassed();
});

test('チュートリアル04 後の手順で分割が6個に戻っても、理由が出て直せる', async ({ t }) => {
  const { page } = t; await t.start('04'); const skip = async (next: string) => { await t.guide.getByRole('button', { name: 'スキップ' }).click(); await t.at(next); }; await skip('lower'); await skip('noise'); await skip('gap'); await skip('edge');
  // 頭を手で直した後に、最小無音長が短くなってしまった
  const fix = page.getByTestId('guide-fix'); await skip('mode'); await type(page, '最小無音長', '30.8'); await expect(status(t)).toContainText('いまの分割は6個です。3番の音が途中で分かれています'); await page.getByTestId('map-mode').selectOption('drum'); await t.notPassed();
  await skip('map'); const s = await session(t); expect(s.count).toBe(6); const x = s.slices[4]; await t.api('PATCH', `/slices/${x.id}`, { start_frame: x.start_frame - 1200 }); await page.getByTestId('make-sampler').click(); await expect(page.getByTestId('slicer')).toBeHidden(); await expect(status(t)).toContainText('先に「5つに直す」'); await t.notPassed(); await shot(page, '04-fix');
  await fix.click(); await expect(fix).toBeHidden(); const f = await session(t); expect(f.count).toBe(5); expect(f.slices[3].start_frame).toBe(x.start_frame - 1200); await expect(status(t)).toContainText('もう一度「サンプラーを作成」'); await t.guide.getByRole('button', { name: 'スライサーを開く' }).click(); await page.getByTestId('make-sampler').click(); await t.pass('pads');
});
