import { expect, test } from './util.ts';
test('音符に歌詞を書き、まとめて割り当て、MIDIに書き出す', async ({ app }) => {
  const { page, pid, api, doc } = app, N = (pitch: number, i: number) => ({ pitch, start: i * 480, duration: 420 });
  await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'create_track', parameters: { type: 'instrument', id: 'V', name: 'ボーカル' } }, { type: 'create_midi_clip', parameters: { id: 'ly', track_id: 'V', notes: [72, 74, 76, 77, 79, 81].map(N) } }] });
  const ly = async () => Object.values((await doc()).clips.ly.notes as Record<string, any>).sort((a, b) => a.start - b.start).map(n => n.lyric ?? '');
  await page.getByTestId('arrangement').dblclick({ position: { x: 60, y: 30 } }); const roll = page.getByTestId('piano-roll'); await expect(roll).toBeVisible(); await roll.focus();
  // 1音ずつ。Enterで次、Shift+Tabで前、Escでやめる
  await page.keyboard.press('Enter'); const box = page.getByTestId('lyric-input'); await expect(box).toBeFocused(); await box.fill('きゃ'); await box.press('Enter'); await expect(box).toHaveValue(''); await box.fill('ん'); await box.press('Tab'); await expect.poll(ly).toEqual(['きゃ', 'ん', '', '', '', '']);
  await box.press('Shift+Tab'); await expect(box).toHaveValue('ん'); await box.fill('捨てる'); await box.press('Escape'); await expect(box).toBeHidden(); await expect(roll).toBeFocused(); expect(await ly()).toEqual(['きゃ', 'ん', '', '', '', '']);
  // まとめて。選択を外すと最初から、余りは欄に残る
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: '歌詞', exact: true }).click(); const bar = page.getByTestId('lyrics'), all = page.getByLabel('歌詞をまとめて入力'); await all.fill('あさひが まぶしい'); await expect(bar).toContainText('歌詞 8音 / 音符 6個'); await expect(bar).toContainText('2音あまります');
  await bar.getByRole('button', { name: '音符に割り当てる' }).click(); await expect.poll(ly).toEqual([...'あさひがまぶ']); await expect(all).toHaveValue('し い'); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lyrics.png` });
  const d = page.waitForEvent('download'); await bar.getByRole('link', { name: '歌詞つきMIDIを書き出し' }).click(); const f = await d; if (process.env.SHOTS) await f.saveAs(`${process.env.SHOTS}/lyrics.mid`); const s = await f.createReadStream(), b: Buffer[] = []; for await (const x of s) b.push(x as Buffer); const m = Buffer.concat(b); for (const c of 'あさひ') expect(m.includes(Buffer.concat([Buffer.from([0xff, 5, 3]), Buffer.from(c)]))).toBe(true);
  // 一覧: クリップ名の見出しの下に並び、見出しからピアノロールへ戻れる
  const list = page.getByTestId('lyric-list'); await expect(list).toContainText('[MIDI]'); await expect(list).toContainText('あさひがまぶ'); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lyric-list.png` }); await list.getByRole('button', { name: '[MIDI]' }).click(); await expect(roll).toBeVisible(); if (!await bar.isVisible()) await page.getByRole('button', { name: '歌詞', exact: true }).click();
  await bar.getByRole('button', { name: '歌詞を消す' }).click(); await expect.poll(ly).toEqual(['', '', '', '', '', '']);
});
test('歌詞一覧は下の右側に出たままで、隠して戻せて、再生中は歌っている行まで動く', async ({ app }) => {
  const { page, pid, api } = app, notes = Array.from({ length: 8 }, (_, i) => ({ pitch: 72, start: i * 960, duration: 480, lyric: 'ね' }));
  await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'create_track', parameters: { type: 'instrument', id: 'V', name: 'ボーカル' } }, ...Array.from({ length: 20 }, (_, i) => ({ type: 'create_midi_clip', parameters: { id: `s${i}`, track_id: 'V', name: `Hook ${i}`, start: i * 7680, length: 7680, notes } }))] });
  const list = page.getByTestId('lyric-list'), heads = list.getByRole('heading'), box = page.getByTestId('lyric-scroll'), top = () => box.evaluate(e => e.scrollTop); await expect(heads).toHaveCount(20);
  // どのタブでも出ている。縦1列で、最後までたどれる
  for (const n of ['ピアノロール', 'ミキサー']) { await page.getByRole('tab', { name: n }).click(); await expect(list).toBeVisible(); }
  const at = await heads.evaluateAll(hs => hs.map(h => { const r = h.getBoundingClientRect(); return [r.left, r.top]; })); expect(new Set(at.map(a => a[0])).size).toBe(1); expect(at.every((a, i) => !i || a[1] > at[i - 1][1])).toBe(true);
  await box.hover(); await page.mouse.wheel(0, 5000); await expect(heads.last()).toBeInViewport({ ratio: 1 });
  // 再生すると、歌っている行が見える所へ戻り、進むと付いていく
  const line = list.locator('[aria-current]'); await page.keyboard.press('Space'); await expect(line).toHaveText(/^1ね/); await expect(line).toBeInViewport({ ratio: 1 }); await page.keyboard.press('Space'); await expect(line).toHaveCount(0);
  await heads.nth(12).scrollIntoViewIfNeeded(); await list.getByRole('button', { name: /^25/ }).click(); await box.evaluate(e => { e.scrollTop = 0; }); await page.keyboard.press('Space'); await expect(line).toHaveText(/^25ね/); await expect(line).toBeInViewport({ ratio: 1 }); const a = await top(); expect(a).toBeGreaterThan(100); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lyric-follow.png` });
  await expect(line).toHaveText(/^27ね/, { timeout: 8000 }); await expect(line).toBeInViewport({ ratio: 1 }); await expect.poll(top).toBeGreaterThan(a); await page.keyboard.press('Space');
  // 隠した状態は読み直しても続き、メニューとボタンで戻せる
  await list.getByRole('button', { name: '歌詞一覧を隠す' }).click(); await expect(list).toBeHidden(); await page.reload(); await expect(page.getByTestId('position')).toBeVisible(); await expect(list).toBeHidden(); await page.getByRole('button', { name: '歌詞一覧を表示' }).click(); await expect(list).toBeVisible();
  await page.getByRole('menuitem', { name: 'スタジオ' }).click(); await page.getByRole('menu').getByText('歌詞一覧').click(); await expect(list).toBeHidden();
  // 歌詞一覧がタブだった頃の保存でも開ける
  await page.evaluate(() => { const o = JSON.parse(localStorage.getItem('waveforge-ui')!); o.state.lowerTab = 'lyrics'; delete o.state.showLyrics; localStorage.setItem('waveforge-ui', JSON.stringify(o)); }); await page.goto('about:blank'); await page.goBack(); await expect(list).toBeVisible(); await expect(page.getByRole('tab', { name: 'ピアノロール' })).toHaveAttribute('aria-selected', 'true');
});
