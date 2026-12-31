import { expect, test } from './util.ts';
test('MIDIの楽器の指定から音源を選び、結果を知らせる', async ({ app }) => {
  const { page } = app, u = (...b: number[]) => Buffer.from(b), trk = (b: Buffer) => { const h = Buffer.alloc(8); h.write('MTrk', 0); h.writeUInt32BE(b.length, 4); return Buffer.concat([h, b]); };
  const note = (c: number, n: number) => [0, 0x90 | c, n, 90, 0x83, 0x60, 0x80 | c, n, 0], end = [0, 0xff, 0x2f, 0];
  const mid = Buffer.concat([Buffer.from('MThd'), u(0, 0, 0, 6, 0, 1, 0, 4, 1, 0xe0), trk(u(0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, 0, 0xff, 0x58, 4, 3, 2, 24, 8, ...end)), trk(u(0, 0xc0, 80, ...note(0, 72), ...end)), trk(u(0, 0xc1, 107, ...note(1, 60), ...end)), trk(u(...note(9, 65), ...end))]);
  await page.getByRole('menuitem', { name: 'ファイル' }).click(); await page.getByRole('menuitem', { name: 'MIDIをインポート…' }).click();
  let d = page.getByRole('dialog', { name: 'MIDIをインポート' }); await expect(d.getByRole('checkbox')).toBeChecked(); await d.getByLabel('ファイル', { exact: true }).setInputFiles({ name: 'a.mid', mimeType: 'audio/midi', buffer: mid }); await d.getByRole('button', { name: '読み込む' }).click();
  d = page.getByRole('dialog', { name: 'MIDIを取り込みました' }); const rows = d.getByRole('listitem'); await expect(rows).toHaveCount(3); await expect(rows.nth(0)).toContainText('対応あり'); await expect(rows.nth(1)).toContainText('琴 (108)'); await expect(rows.nth(1)).toContainText('近い音で代用'); await expect(rows.nth(2)).toContainText('近い打楽器');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/midi-result.png` });
  const doc = await app.doc(), ids = Object.keys(doc.tracks).filter(i => doc.tracks[i].type === 'instrument'); expect(ids).toHaveLength(3); expect(doc.tempo_map[0].bpm).toBeCloseTo(100, 1); expect(doc.time_signatures[0]).toMatchObject({ num: 3, den: 4 });
  await rows.nth(1).getByRole('button', { name: '音源を選ぶ' }).click(); await expect(page.getByTestId('instrument-browser')).toBeVisible(); await page.getByTestId('inst-chip.bubble').click(); await page.getByRole('button', { name: '選択トラックに読み込む' }).click();
  await expect.poll(async () => { const t = (await app.doc()).tracks; return Object.values<any>(t).filter(x => x.instrument?.instrument_id === 'chip.bubble').length; }).toBe(1); expect(Object.values<any>((await app.doc()).tracks).filter(x => x.type === 'instrument')).toHaveLength(3);
});
