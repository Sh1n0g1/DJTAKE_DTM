import { expect, test } from './util.ts';
test('トラックの音量スライダーを大きく動かしてもトラックは動かず、名前の所からは並べ替えられる', async ({ app }) => {
  const { page, pid, api, doc } = app; await api('POST', `/projects/${pid}/commands`, { commands: ['A', 'B', 'C'].map(id => ({ type: 'create_track', parameters: { type: 'instrument', id, name: `曲${id}` } })) });
  const order = async () => { const t = (await doc()).tracks; return ['A', 'B', 'C'].sort((a, b) => t[a].order - t[b].order).join(''); }, vol = async () => (await doc()).tracks.B.volume_db;
  await page.evaluate(() => { (window as any).drags = 0; addEventListener('dragstart', e => setTimeout(() => { if (!e.defaultPrevented) (window as any).drags++; })); });
  const s = page.getByRole('main').getByRole('slider', { name: '曲B 音量' }), knob = async () => { const b = (await s.boundingBox())!, v = +(await s.inputValue()); return { b, x: b.x + 7 + (b.width - 14) * (v + 60) / 72, y: b.y + b.height / 2 }; };
  // つまみ・溝・すぐ脇のどこを押しても、左右の端を越えて上下に外れても、トラックの移動は始まらない
  for (const [dx, dy, to] of [[0, 0, 400], [0, 0, -300], [-30, 0, 400], [0, 7, 400], [0, -7, -300]]) { const k = await knob(); await page.mouse.move(k.x + dx, k.y + dy); await page.mouse.down(); await page.mouse.move(k.x + dx + Math.sign(to) * 20, k.y + dy, { steps: 4 }); await page.mouse.move(k.x + to, k.y + 70, { steps: 12 }); await page.mouse.up(); expect(await page.evaluate(() => (window as any).drags), `${dx},${dy},${to}`).toBe(0); expect(await order()).toBe('ABC'); }
  { const k = await knob(); await page.mouse.move(k.x, k.y); await page.mouse.down(); await page.mouse.move(k.b.x + k.b.width + 300, k.y + 70, { steps: 12 }); await page.mouse.up(); await expect.poll(vol).toBe(12); }
  await page.getByTestId('track-header').filter({ hasText: '曲C' }).getByText('曲C').dragTo(page.getByTestId('track-header').filter({ hasText: '曲A' })); await expect.poll(order).not.toBe('ABC');
});
