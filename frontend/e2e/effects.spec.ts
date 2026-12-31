import { expect, shot, test } from './course-util.ts';
const open = async (page: any) => { await page.goto('/'); await expect(page.getByTestId('position')).toBeVisible(); await page.getByRole('menuitem', { name: '学ぶ' }).click(); await page.getByRole('menuitem', { name: 'エフェクト講座…' }).click(); await expect(page.getByTestId('effects')).toBeVisible(); };
test('エフェクト講座 聴き比べ・課題・聴き当て・クイズ', async ({ c }) => {
  const { page } = c; await open(page); await expect(page.locator('[data-testid^="fx-card-"]')).toHaveCount(20); await shot(page, 'fx_home');
  await page.getByTestId('fx-card-where').click(); await page.getByTestId('fx-play').click(); await expect.poll(() => c.level(.5), { timeout: 15000 }).toBeGreaterThan(-50); for (const [k, text] of [['clip', '前半'], ['track', '最初から最後まで'], ['mix', '全部の楽器']] as const) { await page.getByTestId('fx-place-' + k).click(); await expect(page.getByTestId('fx-point')).toContainText(text); await expect.poll(() => c.level(.5)).toBeGreaterThan(-60); } await expect(page.getByTestId('fx-picture')).toHaveAttribute('data-ready', 'true', { timeout: 40000 }); await shot(page, 'fx_where'); await page.getByRole('button', { name: '← 一覧' }).click();
  await page.getByTestId('fx-card-reverb').click(); await expect(page.getByTestId('fx-role')).toBeVisible(); await page.getByTestId('fx-play').click(); await expect.poll(() => c.level(.5), { timeout: 15000 }).toBeGreaterThan(-50);
  await expect(page.getByTestId('fx-picture')).toHaveAttribute('data-ready', 'true', { timeout: 40000 }); for (const k of ['good', 'much']) { await page.getByTestId('fx-take-' + k).click(); await expect.poll(() => c.level(.5)).toBeGreaterThan(-50); } await shot(page, 'fx_page');
  // つまみを動かすと「自分の設定」に替わる
  const knob = page.locator('[data-testid^="fx-knob-"]').first(); await knob.getByRole('slider').focus(); await page.keyboard.press('ArrowUp'); await expect(page.getByTestId('fx-take-mine')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('fx-place-clip').click(); await page.getByTestId('fx-place').scrollIntoViewIfNeeded(); await shot(page, 'fx_place'); await page.getByTestId('fx-ear-start').click(); for (let i = 0; i < 3; i++) { await page.getByTestId('fx-ear-on').click(); await page.getByTestId('fx-ear-next').click(); } await expect(page.getByTestId('fx-ear-start')).toBeVisible();
  for (let i = 0; i < 3 && !await page.getByTestId('fx-quiz').getByText('できました').isVisible(); i++) await page.getByTestId('fx-quiz-' + i).click(); await expect(page.getByTestId('fx-quiz')).toContainText('できました'); await page.getByTestId('fx-quiz').scrollIntoViewIfNeeded(); await shot(page, 'fx_quiz');
  await page.getByRole('button', { name: '← 一覧' }).click(); await expect(page.getByTestId('fx-card-reverb')).toContainText('途中まで'); await page.getByRole('button', { name: '閉じる' }).click(); await expect(page.getByTestId('effects')).toBeHidden();
});
test('エフェクト講座 全ての曲をスタジオで開ける', async ({ c }) => {
  test.setTimeout(240000); const seen = new Set<string>(); const { page } = c, before = new Set((await c.api('GET', '/projects')).projects.map((p: any) => p.id)); await open(page); const types = (await page.locator('[data-testid^="fx-card-"]').evaluateAll(xs => xs.map(x => (x as HTMLElement).dataset.testid!.slice(8)).filter(x => x !== 'where'))) as string[];
  try {
    for (const [i, t] of types.entries()) {
      if (i) { await page.getByRole('menuitem', { name: '学ぶ' }).click(); await page.getByRole('menuitem', { name: 'エフェクト講座…' }).click(); } await page.getByTestId('fx-card-' + t).click(); await page.getByTestId('fx-studio').click(); await expect(page.getByTestId('effects')).toBeHidden({ timeout: 15000 });
      const last = () => page.evaluate(() => localStorage.getItem('waveforge-last')!); await expect.poll(async () => { const x = await last(); return !!x && !before.has(x) && !seen.has(x); }, { message: t, timeout: 15000 }).toBe(true); const id = await last(); seen.add(id); const d = (await c.api('GET', '/projects/' + id)).document, fx = [...Object.values<any>(d.tracks), ...Object.values<any>(d.clips)].flatMap(x => Object.values<any>(x.effects ?? {})).filter(e => e.type === t); expect(fx.length, t).toBeGreaterThan(0); if (t === 'tape_stop') await shot(page, 'fx_studio');
    }
  } finally { for (const p of (await c.api('GET', '/projects')).projects) if (!before.has(p.id) && p.name.startsWith('エフェクト講座 ')) await c.api('DELETE', '/projects/' + p.id); }
});
test('クリップのエフェクト 右クリックで足し、インスペクターで直して、元に戻せる', async ({ c }) => {
  const { page } = c, p = await c.api('POST', '/projects', { name: 'E2E clipfx' });
  try {
    await c.api('POST', `/projects/${p.id}/commands`, { commands: [{ type: 'load_instrument', parameters: { instrument_id: 'chip.pico' } }, { type: 'create_midi_clip', parameters: { track_id: '$0.track_id', start: 0, length: 7680, name: 'fx clip', notes: [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ pitch: 72 + i, start: i * 960, duration: 800, velocity: 100 })) } }] });
    const clip = async () => Object.values<any>((await c.api('GET', '/projects/' + p.id)).document.clips)[0]; await page.goto('/'); await expect(page.getByTestId('position')).toBeVisible(); await page.evaluate(id => localStorage.setItem('waveforge-last', id), p.id); await page.reload(); await expect(page).toHaveTitle(/E2E clipfx/);
    await page.getByTestId('arrangement').click({ position: { x: 60, y: 30 }, button: 'right' }); await page.getByRole('menuitem', { name: 'エフェクトを追加' }).click(); await page.getByRole('menuitem', { name: 'テープストップ' }).click();
    await expect.poll(async () => Object.values<any>((await clip()).effects ?? {}).map(e => e.type)).toEqual(['tape_stop']); const sec = page.locator('[data-tour="insp:clipfx"]'); await sec.getByRole('button', { name: 'テープストップ' }).click(); await expect(sec.getByText('止まる長さ')).toBeVisible(); await expect(sec.getByText('停止', { exact: true })).toHaveCount(0);
    await sec.getByRole('combobox').selectOption('1/2'); await expect.poll(async () => Object.values<any>((await clip()).effects)[0].params.length).toBe('1/2'); await shot(page, 'clipfx');
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await expect.poll(async () => (await clip()).effects).toBeUndefined();
  } finally { await page.goto('about:blank'); await c.api('DELETE', '/projects/' + p.id); }
});
