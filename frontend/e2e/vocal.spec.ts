import type { Page } from '@playwright/test';
import { expect, importWav, test, wav } from './util.ts';

/** 声の代わり。220Hzに倍音を足した音 */
const voice = (sec: number, hz = 220) => wav(sec, t => .3 * (Math.sin(2 * Math.PI * hz * t) + .5 * Math.sin(4 * Math.PI * hz * t) + .3 * Math.sin(6 * Math.PI * hz * t)) * Math.min(1, t * 20, (sec - t) * 20));
const tour = (page: Page, id: string) => page.locator(`[data-tour="${id}"]`);
const vox = (d: any) => Object.entries(d.tracks as any).find(([, t]: any) => t.vocal?.enabled) as [string, any] | undefined;
const fxs = (t: any) => Object.values(t.effects as any).sort((a: any, b: any) => a.order - b.order) as any[];
async function open(page: Page, doc: () => Promise<any>) { await tour(page, 'lower:vocal').click(); await tour(page, 'vocal-new').click(); await expect(page.getByTestId('vocal-editor')).toBeVisible(); await expect.poll(async () => !!vox(await doc())).toBe(true); }
/** 声のクリップを置いて、そのトラックをボーカルモードにする */
async function withVoice(page: Page, doc: () => Promise<any>, sec = 3) { await importWav(page, 'e2e-voice.wav', voice(sec)); await expect.poll(async () => Object.keys((await doc()).clips).length).toBe(1); await tour(page, 'lower:vocal').click(); await page.getByTestId('vocal-empty').getByRole('button', { name: 'ボーカルモードにする' }).click(); await expect(page.getByTestId('vocal-editor')).toBeVisible(); }

test('ボーカル用のトラックを作り、通常モードに戻せる', async ({ app: { page, doc } }) => {
  await open(page, doc); expect(vox(await doc())![1]).toMatchObject({ type: 'audio', monitor: false }); await expect(page.locator('[data-tour^="vocal-knob-"]')).toHaveCount(8); await expect(page.locator('[data-tour^="vocal-preset-"]')).toHaveCount(18);
  await page.locator('aside').getByRole('radio', { name: '通常' }).click(); await expect.poll(async () => !!vox(await doc())).toBe(false); await expect(page.getByTestId('vocal-empty')).toBeVisible();
});
test('プリセットとつまみで、エフェクトが挿さる', async ({ app: { page, doc } }) => {
  await open(page, doc); await tour(page, 'vocal-preset-natural_pop').getByRole('button').first().click(); await expect.poll(async () => vox(await doc())![1].vocal.preset).toBe('natural_pop'); expect(fxs(vox(await doc())![1]).map(e => e.type)).toContain('vocal_tune'); await expect(page.getByTestId('vocal-ab')).toBeVisible();
  await page.keyboard.press('Control+z'); await expect.poll(async () => fxs(vox(await doc())![1]).length).toBe(0); await expect(page.getByTestId('vocal-ab')).toBeHidden();
  const k = tour(page, 'vocal-knob-distortion').getByRole('slider'); await k.scrollIntoViewIfNeeded(); const b = (await k.boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y - 40, { steps: 6 }); expect(fxs(vox(await doc())![1])).toHaveLength(0); await page.mouse.up();
  await expect.poll(async () => fxs(vox(await doc())![1]).map(e => e.type)).toEqual(['vocal_dist']); expect(fxs(vox(await doc())![1])[0].params.drive).toBeGreaterThan(3);
});
test('曲を変えずに試聴してから、当てられる', async ({ app: { page, doc } }) => {
  await withVoice(page, doc); const p = tour(page, 'vocal-preset-deep_voice'); await p.getByRole('button', { name: /曲を変えずに聴く/ }).click(); const ab = page.getByTestId('vocal-ab'); await expect(ab).toContainText('まだ曲は変わっていません'); expect(fxs(vox(await doc())![1])).toHaveLength(0);
  await ab.getByRole('button', { name: /^A:/ }).click(); await ab.getByRole('button', { name: /^B:/ }).click(); await ab.getByRole('button', { name: 'この声にする' }).click(); await expect.poll(async () => vox(await doc())![1].vocal.preset).toBe('deep_voice');
});
test('再生中の声の音程が出る', async ({ app: { page, doc } }) => {
  await withVoice(page, doc, 6); await tour(page, 'vocal-knob-tune').getByRole('slider').press('ArrowUp'); await page.keyboard.press('Enter'); await tour(page, 'tp:play').click(); await expect(page.getByTestId('vocal-note')).toHaveText('A3', { timeout: 6000 }); await expect(page.getByTestId('vocal-aim')).toHaveText('A3'); await tour(page, 'tp:stop').click(); await expect(page.getByTestId('vocal-note')).toHaveText('—');
});
test('2回録ると段に並び、選んだテイクだけが鳴る', async ({ app: { page, doc } }) => {
  await open(page, doc); await page.getByLabel('カウントイン', { exact: true }).selectOption('0'); const clips = async () => Object.values((await doc()).clips) as any[];
  for (let n = 1; n < 3; n++) { await tour(page, 'tp:stop').click(); await page.keyboard.press('Enter'); await page.getByTestId('vocal-rec').click(); await page.waitForTimeout(2500); await page.getByTestId('vocal-rec').click(); await expect.poll(async () => new Set((await clips()).map(c => c.media_id)).size, { timeout: 15000 }).toBe(n); await expect(page.getByTestId('vocal-rec')).toContainText('録音する'); }
  const on = async () => new Set((await clips()).filter(c => !c.muted && c.start < 1000).map(c => c.media_id)), last = [...await on()]; expect(last).toHaveLength(1);
  await page.getByRole('radio', { name: 'くわしい' }).click(); await tour(page, 'vocal-panel-record').click(); await expect(page.getByTestId('take-lane')).toHaveCount(2); for (const l of await page.getByTestId('take-lane').all()) { await l.focus(); await l.press('Enter'); await page.waitForTimeout(500); if (![...await on()].includes(last[0])) break; }
  expect([...await on()]).toHaveLength(1); expect([...await on()][0]).not.toBe(last[0]);
});
test('パンチインは、決めた範囲だけをクリップにする', async ({ app: { page, pid, api, doc } }) => {
  await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'set_loop', parameters: { enabled: false, start: 3840, end: 5760 } }] }); await open(page, doc); await page.getByRole('radio', { name: 'くわしい' }).click(); await tour(page, 'vocal-panel-record').click(); await page.getByRole('button', { name: 'ループの範囲を使う' }).click(); await page.getByTestId('vocal-rec').click();
  await expect.poll(async () => Object.values((await doc()).clips).length, { timeout: 20000 }).toBe(1); const c: any = Object.values((await doc()).clips)[0], bpm = (await doc()).tempo_map[0].bpm; expect(c.start).toBe(3840); expect(c.length / 48000).toBeCloseTo(2 * 60 / bpm, 1); expect(c.offset).toBeGreaterThan(48000);
});
test('マイクチェックが言葉で答える', async ({ app: { page, doc } }) => {
  await open(page, doc); await page.getByRole('radio', { name: 'くわしい' }).click(); await tour(page, 'vocal-panel-record').click(); await tour(page, 'vocal-check').click(); await expect(tour(page, 'vocal-mic')).toContainText(/最大 -?[\d.]+ dB/, { timeout: 12000 });
});
test('ハモリを足し、別のトラックにする', async ({ app: { page, doc } }) => {
  await withVoice(page, doc); await page.getByRole('radio', { name: 'くわしい' }).click(); await tour(page, 'vocal-panel-harmony').click(); await tour(page, 'vocal-harmony-fifth_up').click(); await expect.poll(async () => fxs(vox(await doc())![1])[0]?.params.v1_interval).toBe('fifth_up');
  const n = Object.keys((await doc()).tracks).length; await page.getByRole('button', { name: 'いまのハモリを別のトラックにする' }).click(); await expect.poll(async () => Object.keys((await doc()).tracks).length).toBe(n + 1);
});
test('狭い画面でも、横にはみ出さない', async ({ app: { page, doc } }) => {
  await page.setViewportSize({ width: 900, height: 700 }); await open(page, doc); const wide = () => page.getByTestId('vocal-editor').evaluate(e => [...e.querySelectorAll('*')].filter(x => x.clientWidth && getComputedStyle(x).overflowX === 'hidden' && x.scrollWidth > x.clientWidth + 1 && !x.className.toString().includes('truncate')).length); expect(await wide()).toBe(0);
  await page.getByRole('radio', { name: 'くわしい' }).click(); for (const p of ['record', 'tune', 'character', 'harmony', 'effects', 'presets']) { await tour(page, 'vocal-panel-' + p).click(); expect(await wide(), p).toBe(0); }
});
test('声を素材にして、チョップを作る', async ({ app: { page, doc } }) => {
  await withVoice(page, doc); await page.getByRole('radio', { name: '加工前', exact: true }).click(); await tour(page, 'vocal-send-chops').click(); await expect.poll(async () => Object.keys((await doc()).samplers).length, { timeout: 60000 }).toBe(1);
});
test('クリップだけに加工をかける', async ({ app: { page, doc } }) => {
  await withVoice(page, doc); const id = Object.keys((await doc()).clips)[0];
  await page.locator('[data-tour="vocal-scope"]').getByRole('radio').nth(1).click(); await tour(page, 'vocal-knob-reverb').getByRole('slider').press('ArrowUp'); await expect.poll(async () => Object.values((await doc()).clips[id].effects ?? {}).map((e: any) => e.type)).toEqual(['reverb']); expect(fxs(vox(await doc())![1])).toHaveLength(0);
});
test('自分で選ぶ音階と、チェーンの保存・書き出し・取り込み・削除', async ({ app: { page, doc, api } }) => {
  const mine = async () => (await api('GET', '/vocal/presets')).presets.filter((p: any) => !p.builtin && p.name.startsWith('e2e声')), wipe = async () => { for (const p of await mine()) await api('DELETE', '/vocal/presets/' + p.id); }; await wipe();
  await open(page, doc); await page.getByRole('radio', { name: 'くわしい' }).click(); await tour(page, 'vocal-panel-tune').click(); const box = tour(page, 'vocal-tune'); await box.getByRole('button', { name: 'ケロケロ' }).click(); await expect(box.getByRole('group', { name: '使う音' })).toHaveCount(0); await box.getByLabel('スケール').selectOption('custom'); await box.getByRole('group', { name: '使う音' }).getByRole('button', { name: 'C#', exact: true }).click(); await expect.poll(async () => fxs(vox(await doc())![1])[0].params).toMatchObject({ scale: 'custom', note_1: false, mode: 'hard' });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tune.png` });
  await tour(page, 'vocal-panel-presets').click(); await tour(page, 'vocal-preset-save').click(); await page.getByRole('dialog').getByRole('textbox').fill('e2e声'); await page.keyboard.press('Enter'); await expect.poll(async () => (await mine()).length).toBe(1);
  const card = page.locator(`[data-tour="vocal-preset-${(await mine())[0].id}"]`), dl = page.waitForEvent('download'); await card.getByRole('button', { name: /のメニュー/ }).click(); await page.getByRole('menuitem', { name: 'JSONで書き出し' }).click(); const path = await (await dl).path(); await page.getByTestId('vocal-import').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: (await import('node:fs')).readFileSync(path) }); await expect.poll(async () => (await mine()).length).toBe(2);
  await page.getByTestId('vocal-import').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') }); await expect(page.getByText('ボーカルのプリセットではないファイルです')).toBeVisible(); page.on('dialog', d => void d.accept()); await card.getByRole('button', { name: /のメニュー/ }).click(); await page.getByRole('menuitem', { name: '削除' }).click(); await expect.poll(async () => (await mine()).length).toBe(1); await wipe();
});
test('自分の声を聴く: 初期はオフ、加工後と加工前を切り替えられる', async ({ app: { page, doc } }) => {
  await open(page, doc); const m = tour(page, 'vocal-monitor'); await expect(m.getByRole('radio', { name: '切' })).toHaveAttribute('aria-checked', 'true'); await m.getByRole('radio', { name: '加工した声' }).click(); await expect.poll(async () => vox(await doc())![1].monitor).toBe(true); await expect(m).toContainText('ヘッドホン'); await m.getByRole('radio', { name: '加工前の声' }).click(); await expect.poll(async () => vox(await doc())![1].monitor).toBe(false); await expect(m.getByRole('radio', { name: '加工前の声' })).toHaveAttribute('aria-checked', 'true'); await m.getByRole('radio', { name: '切' }).click(); await expect(m).not.toContainText('ヘッドホン');
});
test('音程エディタが、くわしい表示の中で開く', async ({ app: { page, doc } }) => {
  await withVoice(page, doc); await page.getByRole('radio', { name: 'くわしい' }).click(); await tour(page, 'vocal-panel-pitch').click(); const c = page.getByRole('button', { name: 'e2e-voice', exact: true }); if (await c.count()) await c.first().click(); await expect(tour(page, 'vocal-pitch')).toBeVisible(); await tour(page, 'vocal-analyze').click(); await expect(tour(page, 'vocal-analyze')).toBeHidden({ timeout: 30000 });
});
