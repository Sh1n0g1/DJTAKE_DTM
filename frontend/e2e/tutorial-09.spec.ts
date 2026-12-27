import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(150000);
const box = async (l: any) => (await l.boundingBox())!;
/** 案内カードが対象の枠と重なっていない */
const clear = async (t: Tour) => { await expect(async () => { const a = await box(t.guide), b = await box(t.page.getByTestId('guide-frame')); expect(Math.min(a.x + a.width, b.x + b.width - 3) - Math.max(a.x, b.x + 3) > 0 && Math.min(a.y + a.height, b.y + b.height - 3) - Math.max(a.y, b.y + 3) > 0).toBe(false); }).toPass({ timeout: 5000 }); };
const status = (t: Tour) => t.page.getByTestId('guide-status');
const drag = async (t: Tour, l: any, dx: number, dy: number) => { const b = await box(l), x = b.x + b.width / 2, y = b.y + b.height / 2; await t.page.mouse.move(x, y); await t.page.mouse.down(); await t.page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await t.page.mouse.move(x + dx, y + dy, { steps: 4 }); await t.page.mouse.up(); };
const slider = (t: Tour, tour: string) => t.tour(tour).getByRole('slider');
const start = async (t: Tour) => { await t.start('09'); await t.at('solo'); return (await t.run()).refs as Record<string, string>; };
const playing = (t: Tour) => expect(t.page.getByRole('button', { name: '再生', exact: true })).toHaveAttribute('aria-pressed', 'true');
/** 先頭から、達成の表示が出るまで再生する */
const listen = async (t: Tour) => { await t.page.getByRole('button', { name: '先頭に戻る' }).click(); await t.tour('tp:play').click(); await expect(status(t)).toContainText('✓', { timeout: 15000 }); await t.tour('tp:stop').click(); };

test('チュートリアル09 ミキサーの操作だけで最後まで完了する', async ({ t }) => {
  const { page } = t; const before = await t.api('GET', `/projects/${t.pid}`), r = await start(t); await clear(t); await shot(page, '09-solo');
  // ソロにする前に聴いた分と、別のトラックのソロでは合格しない
  await t.tour('tp:play').click(); await playing(t); await page.waitForTimeout(700); await t.tour('tp:stop').click(); await t.notPassed();
  await t.tour(`mix:solo:${r.drums}`).click(); await expect(status(t)).toContainText('「ドラム」がソロになっています'); await t.tour('tp:play').click(); await playing(t); await t.notPassed(); await t.tour('tp:stop').click();
  await t.tour(`mix:solo:${r.vocal}`).click(); await expect(status(t)).toContainText('「ドラム」もソロになっています'); await t.tour(`mix:solo:${r.drums}`).click();
  await expect(status(t)).toContainText('再生して聴きましょう'); await t.notPassed(); await page.getByRole('button', { name: '先頭に戻る' }).click(); await t.tour('tp:play').click(); await t.pass('clear');
  await t.notPassed(); await t.tour(`mix:solo:${r.vocal}`).click(); await t.pass('mute'); await clear(t);
  // 再生したまま別のトラックをミュートしても合格しない
  await t.tour(`mix:mute:${r.chords}`).click(); await expect(status(t)).toContainText('「コード」がミュートされています'); await t.notPassed(); await t.tour(`mix:mute:${r.chords}`).click(); await t.tour('tp:stop').click();
  await t.tour(`mix:mute:${r.drums}`).click(); await t.notPassed(); await listen(t); await shot(page, '09-mute'); await t.pass('unmute');
  await t.tour(`mix:mute:${r.drums}`).click(); await t.pass('volume'); await clear(t); await shot(page, '09-volume');
  // 別のトラック、下げる向き、小さすぎる動きでは合格しない
  await drag(t, slider(t, `mix:volume:${r.drums}`), 0, 12); await expect(status(t)).toContainText('「ドラム」が動きました'); await t.notPassed();
  await drag(t, slider(t, `mix:volume:${r.vocal}`), 0, 14); await expect(status(t)).toContainText('反対に'); await t.notPassed();
  await drag(t, slider(t, `mix:volume:${r.vocal}`), 0, -40); await expect(status(t)).toContainText('dB'); expect((await t.doc()).tracks[r.vocal].volume_db).toBeGreaterThan(-13); await t.pass('pan'); await clear(t); await shot(page, '09-pan');
  await drag(t, slider(t, `mix:pan:${r.vocal}`), 15, 0); await expect(status(t)).toContainText('「録音」が動きました'); await t.notPassed();
  await drag(t, slider(t, `mix:pan:${r.chords}`), -18, 0); expect((await t.doc()).tracks[r.chords].pan).toBeLessThan(-.1); await t.pass('send'); await clear(t); await shot(page, '09-send');
  // 別のトラックに付けても合格しない。メニューは案内に隠れない
  await t.tour(`track:${r.drums}`).click({ position: { x: 60, y: 12 } }); await t.tour(`mix:sends:${r.drums}`).getByRole('button', { name: '＋ センド' }).click(); await page.getByRole('menuitem', { name: 'リバーブ' }).click(); await expect(status(t)).toContainText('「ドラム」に付きました'); await t.notPassed();
  await t.tour(`track:${r.vocal}`).click({ position: { x: 60, y: 12 } }); await t.tour(`mix:sends:${r.vocal}`).getByRole('button', { name: '＋ センド' }).click(); const item = page.getByRole('menuitem', { name: 'リバーブ' }); await expect(item).toBeVisible(); await shot(page, '09-menu');
  expect(await item.evaluate(e => { const b = e.getBoundingClientRect(); return [.05, .5, .95].every(k => e.contains(document.elementFromPoint(b.x + b.width * k, b.y + b.height / 2))); })).toBe(true); await item.click(); await t.pass('all'); await clear(t);
  // 途中まで、ソロのまま、では合格しない。ソロを外しただけでも合格しない
  await page.getByRole('button', { name: '先頭に戻る' }).click(); await t.tour('tp:play').click(); await expect(status(t)).toContainText(/[2-6]\d% 再生しました/); await t.tour('tp:stop').click(); await t.notPassed();
  await t.tour(`mix:solo:${r.vocal}`).click(); await expect(status(t)).toContainText('ソロが残っています'); await page.getByRole('button', { name: '先頭に戻る' }).click(); await t.tour('tp:play').click(); await expect(page.getByTestId('position')).toContainText(/3\.\d/, { timeout: 10000 }); await t.tour('tp:stop').click(); await t.notPassed(); await t.tour(`mix:solo:${r.vocal}`).click(); await t.notPassed();
  await listen(t); await expect(status(t)).toContainText(/マスターの最大 -\d+\.\d dBFS。クリップなし/); await shot(page, '09-all'); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); expect((await t.saved()).results['09'].notes).toEqual([]); await shot(page, '09-done');
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/);
  const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル09 ショートカット・アレンジ画面・数値入力でも合格し、クリップを正しく示す', async ({ t }) => {
  const { page } = t, r = await start(t), head = (id: string) => t.tour(`track:${id}`);
  await head(r.vocal).click({ position: { x: 60, y: 12 } }); await page.keyboard.press('s'); await expect(t.tour(`mix:solo:${r.vocal}`)).toHaveAttribute('aria-pressed', 'true'); await page.keyboard.press('Enter'); await page.keyboard.press('Space'); await t.pass('clear');
  // 「次へ」を押した直後も、キーは画面の操作に届く
  await page.keyboard.press('s'); await t.pass('mute'); await page.keyboard.press('Space'); await expect(page.getByRole('button', { name: '再生', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await head(r.drums).getByRole('button', { name: 'ドラム ミュート' }).click(); await page.keyboard.press('Enter'); await page.keyboard.press('Space'); await t.pass('unmute'); await head(r.drums).getByRole('button', { name: 'ドラム ミュート' }).click(); await t.pass('volume'); await t.tour('tp:stop').click();
  const f = slider(t, `mix:volume:${r.vocal}`); await f.focus(); await page.keyboard.press('ArrowUp'); await expect(status(t)).toContainText('もう少し'); await page.keyboard.press('PageUp'); await expect(status(t)).toContainText('✓'); expect((await t.doc()).tracks[r.vocal].volume_db).toBe(-10.5);
  const n = t.tour(`mix:volume:${r.vocal}`).getByRole('textbox'); await n.fill('-14'); await n.press('Enter'); await t.notPassed(); await n.fill('-9'); await n.press('Enter'); await expect(status(t)).toContainText('-14.0 → -9.0 dB'); await t.pass('pan');
  const p = slider(t, `mix:pan:${r.chords}`); await p.focus(); await page.keyboard.press('ArrowRight'); await t.notPassed(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await t.pass('send');
  await t.tour(`mix:sends:${r.vocal}`).getByRole('button', { name: '＋ センド' }).focus(); await page.keyboard.press('Enter'); await page.getByRole('menuitem', { name: 'リバーブ' }).click(); await t.pass('all');
  // トラックだけを大きくした時は、リミッターが抑えるのでクリップしない
  const m = (id: string) => t.tour(`mix:volume:${id}`).getByRole('textbox'), put = async (id: string, v: string) => { await m(id).fill(v); await m(id).press('Enter'); }; await put(r.drums, '12'); await listen(t); await expect(status(t)).toContainText('クリップなし'); const peak = parseFloat((await status(t).textContent())!.match(/最大 (-?[\d.]+)/)![1]); expect(peak).toBeGreaterThan(-3); expect(peak).toBeLessThan(0);
  // マスターのフェーダーはリミッターの後なので、上げると0 dBFSを超える
  await put(r.master, '6'); await t.notPassed(); await listen(t); await expect(status(t)).toContainText('クリップあり(0 dBFSを超えました)'); const read = page.getByTestId(`strip-${r.master}`).getByTitle(/最大ピーク/); await expect(read).toHaveCSS('background-color', 'rgb(239, 83, 80)'); await shot(page, '09-clip');
  await put(r.master, '0'); await t.notPassed(); await read.click(); await listen(t); await expect(status(t)).toContainText('クリップなし'); await expect(read).not.toHaveCSS('background-color', 'rgb(239, 83, 80)'); await t.pass(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了');
});

test('チュートリアル09 お手本は練習の内容を変えず、スキップだけでも最後まで進める', async ({ t }) => {
  const { page } = t, r = await start(t);
  const show = async () => { const a = await t.doc(); await t.guide.getByRole('button', { name: 'お手本' }).click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 30000 }); await page.getByRole('button', { name: '元に戻って自分でやる' }).click(); await expect(page.getByTestId('guide-status')).toBeVisible({ timeout: 15000 }); expect(await t.doc()).toEqual(a); };
  const skip = async (next?: string) => { await t.guide.getByRole('button', { name: 'スキップ' }).click(); if (next) await t.at(next); };
  const steps = ['solo', 'clear', 'mute', 'unmute', 'volume', 'pan', 'send', 'all']; for (let i = 0; i < steps.length; i++) { await t.at(steps[i]); await show(); await t.notPassed(); await skip(steps[i + 1]); }
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ'); expect((await t.saved()).results['09'].status).toBe('assisted');
  const d = await t.doc(); expect(d.tracks[r.vocal]).toMatchObject({ solo: false, volume_db: -9 }); expect(d.tracks[r.drums].mute).toBe(false); expect(d.tracks[r.chords].pan).toBe(-.3); expect(Object.values(d.tracks[r.vocal].sends)).toHaveLength(1);
});
