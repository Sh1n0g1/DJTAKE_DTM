import { expect, test } from './util.ts';
test('トラックを選んでグループにまとめ、ツリーで見て、たたんで、出し入れして、解除する', async ({ app }) => {
  const { page, pid, api, doc } = app; await api('POST', `/projects/${pid}/commands`, { commands: [...['A', 'B', 'C', 'D'].map(id => ({ type: 'create_track', parameters: { type: 'instrument', id, name: `曲${id}` } })), ...['B', 'D'].map(track_id => ({ type: 'create_midi_clip', parameters: { track_id, id: 'k' + track_id, notes: [{ pitch: 60, start: 0, duration: 960 }] } }))] });
  const heads = page.getByTestId('track-header'), head = (n: string) => heads.filter({ hasText: n }), name = (n: string) => head(n).getByText(n, { exact: false }).first(), menu = page.getByRole('menu');
  const tree = () => heads.evaluateAll(hs => hs.map(h => '-'.repeat(+h.getAttribute('data-depth')!) + (h.querySelector('span[title]') as HTMLElement).title).join(' ')), out = async (i: string) => (await doc()).tracks[i].output; await expect.poll(tree).toBe('曲A 曲B 曲C 曲D Master');
  // Ctrl+クリックで離れた2本を選び、Ctrl+G
  await name('曲B').click(); await name('曲D').click({ modifiers: ['Control'] }); await page.keyboard.press('Control+g'); const box = page.getByRole('dialog').getByRole('textbox'); await box.fill('歌'); await box.press('Enter'); await expect.poll(tree).toBe('曲A 歌 -曲B -曲D 曲C Master'); const g = await out('B'); expect(await out('D')).toBe(g); await expect(head('歌')).toContainText('(2)');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/groups.png` });
  // たたむと中が隠れ、読み直しても続く
  await page.getByRole('button', { name: '歌 たたむ' }).click(); await expect.poll(tree).toBe('曲A 歌 曲C Master'); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/groups-folded.png` }); await page.reload(); await expect(page.getByTestId('position')).toBeVisible(); await expect.poll(tree).toBe('曲A 歌 曲C Master'); await page.getByRole('button', { name: '歌 開く' }).click(); await expect.poll(tree).toBe('曲A 歌 -曲B -曲D 曲C Master');
  // ドラッグで入れ、メニューで外す
  await name('曲C').dragTo(head('歌'), { targetPosition: { x: 80, y: 40 } }); await expect.poll(tree).toBe('曲A 歌 -曲B -曲D -曲C Master'); expect(await out('C')).toBe(g);
  await name('曲B').click({ button: 'right' }); await menu.getByText('グループから外す').click(); await expect.poll(tree).toBe('曲A 歌 -曲D -曲C 曲B Master'); expect(await out('B')).toBe('');
  // Shift+クリックで間を選び、右クリックからもう1段まとめる
  await name('曲D').click(); await name('曲C').click({ modifiers: ['Shift'] }); await name('曲C').click({ button: 'right' }); await menu.getByText('グループにする…').click(); await box.fill('ハモリ'); await box.press('Enter'); await expect.poll(tree).toBe('曲A 歌 -ハモリ --曲D --曲C 曲B Master');
  await page.keyboard.press('Control+Shift+G'); await expect.poll(tree).toBe('曲A 歌 -曲D -曲C 曲B Master'); await name('歌').click({ button: 'right' }); await menu.getByText('グループを解除').click(); await expect.poll(tree).toBe('曲A 曲D 曲C 曲B Master'); expect(await out('D')).toBe(''); await page.keyboard.press('Control+z'); await expect.poll(tree).toBe('曲A 歌 -曲D -曲C 曲B Master');
});
