import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(90000);
const NAMES = ['音声エンジン', '素材の読み込み', 'ミュートとソロ', 'トラックのメーター', 'マスターのメーター'];
const rows = (t: Tour) => t.page.getByTestId('sound-check').getByRole('listitem');
const dialog = (t: Tour) => t.page.getByRole('dialog', { name: '音が出ない時の確認' });
const fromHelp = async (t: Tour) => { await t.tour('menu:help').click(); await t.page.getByRole('menuitem', { name: '音が出ない時の確認…' }).click(); await expect(dialog(t)).toBeVisible(); };
const close = async (t: Tour) => { await dialog(t).getByRole('button', { name: '閉じる' }).last().click(); await expect(dialog(t)).toBeHidden(); };

test('音が出ない確認 ヘルプから開き、順番に原因を示し、試しに鳴らせる', async ({ t }) => {
  const { page } = t, add = async (name: string) => (await t.api('POST', `/projects/${t.pid}/commands`, { commands: [{ type: 'load_instrument', parameters: { instrument_id: 'chip.pico', name } }] })).results[0].track_id as string;
  const a = await add('音源A'), b = await add('音源B'); await t.open();
  const set = (id: string, p: object) => t.api('POST', `/projects/${t.pid}/commands`, { commands: [{ type: 'update_track', parameters: { track_id: id, ...p } }] });
  // クリックの前は、ブラウザが音を止めている(キーもマウスも使わずに開く)
  await page.evaluate(() => (document.querySelector('[data-tour="menu:help"]') as HTMLElement).click()); await page.evaluate(() => ([...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent?.includes('音が出ない時の確認')) as HTMLElement).click());
  await expect(rows(t)).toHaveCount(5); for (let i = 0; i < 5; i++) await expect(rows(t).nth(i)).toContainText(`${i + 1}. ${NAMES[i]}`);
  await expect(rows(t).nth(0)).toContainText('原因'); await expect(rows(t).nth(0)).toContainText('まだ動いていません'); await shot(page, 'sound-off'); await rows(t).nth(0).getByRole('button', { name: '音声を有効にする' }).click(); await expect(rows(t).nth(0)).toContainText('OK'); await close(t);
  await t.tour(`track:${a}`).click({ position: { x: 60, y: 12 } }); await fromHelp(t); for (const i of [0, 1, 2]) await expect(rows(t).nth(i)).toContainText('OK'); for (const i of [3, 4]) await expect(rows(t).nth(i)).toContainText('未確認');
  // 選んだトラックのミュート、別のトラックのソロ、マスターのミュートを原因として示す
  await set(a, { mute: true }); await expect(rows(t).nth(2)).toContainText('原因'); await expect(rows(t).nth(2)).toContainText('「音源A」がミュート'); await shot(page, 'sound-mute'); await page.getByRole('button', { name: '試しに鳴らす' }).click(); await page.waitForTimeout(900); await expect(rows(t).nth(3)).toContainText('未確認');
  await set(a, { mute: false }); await set(b, { solo: true }); await expect(rows(t).nth(2)).toContainText('「音源B」がソロ'); await set(b, { solo: false, mute: true }); await expect(rows(t).nth(2)).toContainText('OK');
  const mid = Object.entries((await t.api('GET', `/projects/${t.pid}`)).document.tracks).find(([, x]: any) => x.type === 'master')![0]; await set(mid, { mute: true }); await expect(rows(t).nth(2)).toContainText('マスターがミュート'); await set(mid, { mute: false });
  await page.getByRole('button', { name: '試しに鳴らす' }).click(); await expect(rows(t).nth(3)).toContainText('OK'); await expect(rows(t).nth(3)).toContainText('「音源A」'); await expect(rows(t).nth(4)).toContainText('OK'); await expect(rows(t).nth(4)).toContainText('出力先'); await expect(rows(t).nth(4)).toContainText('タブの消音');
  await page.waitForTimeout(3500); await expect(rows(t).nth(4)).toContainText('タブの消音'); await shot(page, 'sound-ok'); await close(t); await expect(t.guide).toBeHidden();
});

test('音が出ない確認 案内カードから開き、閉じると同じ手順に戻る。試し弾きは達成に数えない', async ({ t }) => {
  const { page } = t; await t.start('01'); await page.getByTestId('guide-next').click(); await t.at('load'); const r = await t.run(); await t.tour('right:instruments').click(); await t.tour('inst:search').fill('ピコピコ'); await t.tour(`track:${r.refs.track}`).click({ position: { x: 60, y: 12 } }); await page.getByTestId('inst-chip.pico').dblclick(); await t.pass('key');
  await t.guide.getByRole('button', { name: '音が出ない' }).click(); await expect(dialog(t)).toBeVisible(); await expect(t.guide).toBeHidden(); await page.getByRole('button', { name: '試しに鳴らす' }).click(); await expect(rows(t).nth(3)).toContainText('OK'); await expect(rows(t).nth(4)).toContainText('OK'); await expect(page.getByRole('button', { name: '試しに鳴らす' })).toBeEnabled(); await shot(page, 'sound-lesson');
  await close(t); await t.at('key'); await t.notPassed(); await fromHelp(t); await page.keyboard.press('Escape'); await expect(dialog(t)).toBeHidden(); await t.at('key'); await t.notPassed();
  await page.locator('[data-key="72"]').click({ position: { x: 8, y: 50 }, delay: 120 }); await t.pass('roll');
});

test('音が出ない確認 録音のトラックでは、置いてあるクリップを鳴らし、手順の記録と再生位置を変えない', async ({ t }) => {
  const { page } = t; await t.start('09'); await t.at('solo'); const r = await t.run(); await t.tour(`mix:solo:${r.refs.vocal}`).click(); await t.notPassed(); const pos = await page.getByTestId('position').textContent();
  await t.guide.getByRole('button', { name: '音が出ない' }).click(); await page.getByRole('button', { name: '試しに鳴らす' }).click(); await expect(rows(t).nth(3)).toContainText('「録音」から音が出ました'); await expect(rows(t).nth(4)).toContainText('OK'); await expect(page.getByRole('button', { name: '試しに鳴らす' })).toBeEnabled({ timeout: 8000 });
  await close(t); await t.at('solo'); await t.notPassed(); await expect(page.getByTestId('position')).toHaveText(pos!);
});
