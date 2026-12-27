import { expect, test } from './util.ts';
/** 追加の録音音源は、使う人が導入したものだけを確かめる */
test('録音音源を探して読み込み、画面の再生で鳴らす', async ({ app }) => {
  const { page, pid, api, doc, level } = app; const all = (await api('GET', '/instruments')).instruments as { id: string; name_ja: string; status: string }[];
  const want = ['guitar.dist', 'organ.pipe', 'organ.rock'].filter(i => all.find(x => x.id === i)?.status === 'ready'); test.skip(!want.length, '追加音源が未導入');
  const box = page.getByTestId('instrument-browser'); if (!await box.isVisible()) await page.getByRole('tab', { name: '音源', exact: true }).first().click();
  await box.getByLabel('カテゴリ').selectOption('organ'); await expect(page.getByTestId('inst-organ.pipe')).toBeVisible(); await box.getByLabel('カテゴリ').selectOption('');
  for (const id of want) {
    const n = Object.keys((await doc()).tracks).length; await box.getByRole('searchbox').fill(all.find(x => x.id === id)!.name_ja); await page.getByTestId('inst-' + id).click(); await expect(page.getByTestId('instrument-detail')).toContainText('音が出る範囲');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${id}.png` });
    await page.getByTestId('instrument-detail').getByRole('button', { name: '新しいトラックで使う' }).click(); await expect.poll(async () => Object.keys((await doc()).tracks).length).toBe(n + 1);
    const [tid] = Object.entries((await doc()).tracks as Record<string, any>).find(([, t]) => t.instrument?.instrument_id === id)!;
    const c = (await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'create_midi_clip', parameters: { track_id: tid, length: 7680, notes: [52, 59, 64].map(pitch => ({ pitch, start: 0, duration: 7000, velocity: 110 })) } }] })).results[0].clip_id;
    await page.keyboard.press('Escape'); await page.getByTestId('arrangement').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('Home'); await page.keyboard.press('Space'); await expect.poll(level, { timeout: 20000 }).toBeGreaterThan(0); await page.keyboard.press('Space');
    await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'delete_clips', parameters: { clip_ids: [c] } }] });
  }
});
