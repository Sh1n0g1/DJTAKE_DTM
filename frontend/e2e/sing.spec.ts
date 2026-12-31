import { expect, test } from './util.ts';
/** 本物の歌声エンジンを使う。動いていなければ、案内が出ることだけを確かめる */
test('歌詞を書いて歌声を作り、曲に入れる', async ({ app }) => {
  test.setTimeout(100000);
  const { page, pid, api, doc, level } = app, N = (pitch: number, i: number) => ({ pitch, start: i * 960, duration: 900, lyric: 'あさひがまぶ'[i] }), cfg = await api('GET', '/vocal');
  await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'create_track', parameters: { type: 'instrument', id: 'V', name: 'メロディー' } }, { type: 'create_midi_clip', parameters: { id: 'ly', track_id: 'V', length: 7680, notes: [69, 71, 72, 74, 76, 72].map(N) } }] });
  await page.getByTestId('arrangement').dblclick({ position: { x: 60, y: 30 } }); await expect(page.getByTestId('piano-roll')).toBeVisible(); await page.getByRole('button', { name: '歌詞', exact: true }).click();
  if (!cfg.available) { await expect(page.getByTestId('sing-off')).toContainText('--profile vocal'); return; }
  const box = page.getByTestId('sing'), sel = page.getByLabel('歌声', { exact: true }); await expect(sel).toHaveValue('3002'); expect(await sel.locator('option').count()).toBeGreaterThan(50);
  await box.getByRole('button', { name: '規約とクレジット' }).click(); await expect(page.getByTestId('sing-terms')).toContainText('VOICEVOX:四国めたん'); await box.getByRole('button', { name: '規約とクレジット' }).click();
  // 試聴: 鳴り終わる前にもう一度押すと止まる。一覧から声を選べる
  await box.getByRole('button', { name: '声を聴き比べる' }).click(); const list = page.getByTestId('sing-voices'), low = list.getByRole('button', { name: '四国めたんの試聴: 低音' }); await expect(low).toBeVisible(); expect(await list.locator('[data-voice]').count()).toBe(cfg.singers.length); await low.click(); await expect(low).toContainText('■', { timeout: 20000 }); await low.click(); await expect(low).toContainText('▶');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/voices.png` });
  await list.getByRole('button', { name: 'ずんだもんを選ぶ', exact: true }).click(); await expect(sel).toHaveValue('3003'); await list.getByRole('button', { name: '四国めたんを選ぶ', exact: true }).click(); await box.getByRole('button', { name: '声を聴き比べる' }).click();
  await box.getByRole('button', { name: '歌声を作る' }).click(); await expect(page.getByTestId('sing-done')).toContainText('歌声を曲に入れました', { timeout: 60000 }); await expect(page.getByTestId('sing-done')).toContainText('VOICEVOX:四国めたん');
  const vox = async () => Object.entries((await doc()).clips as Record<string, any>).filter(([, c]) => c.type === 'audio'), [[, c]] = await vox(), media = [c.media_id], d = await doc(); expect(d.tracks.V.mute).toBe(true); expect(d.tracks[c.track_id].name).toBe('歌: メロディー');
  // 出来た音を測り、書いた音程と位置で歌っているかを見る (150 BPM、1拍0.4秒)
  for (const [i, note] of [[0, 'A4'], [2, 'C5'], [4, 'E5']] as const) { const a = i * .4 + .14 - c.start / 960 * .4 + c.offset / 48000; expect((await api('POST', '/analysis/pitch', { media_id: c.media_id, start_sec: a, end_sec: a + .2 })).note).toBe(note); }
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sing.png` });
  await page.getByRole('button', { name: '再生', exact: true }).first().click(); await expect.poll(level, { timeout: 8000 }).toBeGreaterThan(.1); await page.getByRole('button', { name: '停止', exact: true }).first().click();
  // 声を替えて作り直すと、置き換わる
  await sel.selectOption('3003'); await box.getByRole('button', { name: '歌声を作る' }).click(); await expect(page.getByTestId('sing-done')).toContainText('前の歌声を置き換えました', { timeout: 60000 }); const v2 = await vox(); expect(v2).toHaveLength(1); expect(v2[0][1].name).toBe('ずんだもん'); media.push(v2[0][1].media_id);
  // 動かしても、歌の頭(余白の後)が拍に揃う
  const c2 = v2[0][1], lead = (await api('GET', '/media?vocal=true')).media.find((m: any) => m.id === c2.media_id).vocal.lead_frames, head = (k: any) => k.start + (lead - k.offset) / 48000 / .4 * 960; expect(Math.abs(head(c2))).toBeLessThan(2);
  await page.keyboard.press('Escape'); const y = await page.getByTestId('arrangement').evaluate((e, ts) => { let q = 0; for (const [, t] of ts as any) q += t; return q; }, Object.entries(d.tracks).filter(([i, t]: any) => i !== c.track_id && t.order < d.tracks[c.track_id].order).map(([i, t]: any) => [i, t.height]));
  await page.getByTestId('arrangement').dragTo(page.getByTestId('arrangement'), { sourcePosition: { x: 60, y: y + 30 }, targetPosition: { x: 260, y: y + 30 } }); await expect.poll(async () => (await vox())[0][1].start).toBeGreaterThan(400); const m1 = (await vox())[0][1]; expect(Math.abs(head(m1) / 240 - Math.round(head(m1) / 240))).toBeLessThan(.01);
  await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'delete_clips', parameters: { clip_ids: [v2[0][0]] } }] }); await page.goto('about:blank'); for (const m of media) await api('DELETE', `/media/${m}`);
});
