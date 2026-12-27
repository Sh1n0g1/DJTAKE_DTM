import { expect, test } from './util.ts';
/** AIには送らず、履歴の応答だけを差し替えて、表示を確かめる */
const text = '**観察**\n1~4小節目は `C → F → G → C` です。これは**「一度帰る」**形です。\n\n## 試すこと\n1. 4小節目の**ソ(G4)**をラへ\n2. ループで聴く\n   - 元の形\n   - Am の形\n\n| 小節 | コード | 役割 | 構成音 | 印象 |\n|---|---|---|---|---|\n| 1 | C | 根音はド | ド・ミ・ソ | 落ち着く |\n| 4 | Am | 根音はラ | ラ・ド・ミ | まだ続く |\n\n> 耳で選んでください\n\n```json\n{"type":"add_notes","parameters":{"clip_id":"clp_0123456789","notes":[]}}\n```\n\n[参考](https://example.com) ![図](https://example.com/a.png) <img src=x>';
test('AIの回答をMarkdownで表示する', async ({ app }) => {
  const { page, pid } = app, out: string[] = []; page.on('request', r => /example\.com/.test(r.url()) && out.push(r.url()));
  await page.route(`**/projects/${pid}/chat`, r => r.fulfill({ json: { messages: [{ id: 'a', role: 'user', text: '**そのまま**', data: {}, created_at: 1 }, { id: 'b', role: 'assistant', text, data: {}, created_at: 2 }] } }));
  await page.reload(); await page.locator('[data-tour="right:chat"]').click(); const md = page.locator('.md');
  await expect(md.locator('h2')).toHaveText('試すこと'); await expect(md.locator('strong')).toHaveText(['観察', '「一度帰る」', 'ソ(G4)']); await expect(md.locator('ol > li')).toHaveCount(2); await expect(md.locator('td')).toHaveCount(10); await expect(md.locator('pre')).toContainText('add_notes');
  await expect(md.locator('img, del')).toHaveCount(0); await expect(md.getByRole('link', { name: '参考' })).toHaveAttribute('target', '_blank'); expect(out).toEqual([]);
  // ユーザーの文は書いたまま。長い表やコードでも欄の幅を広げない
  await expect(page.getByText('**そのまま**')).toBeVisible(); expect(await md.evaluate(e => { const p = e.closest('[data-selectable]')!; return p.scrollWidth - p.clientWidth; })).toBeLessThanOrEqual(0);
});
test('歌声の案: 内容を見て適用し、進み具合と表記が出る', async ({ app }) => {
  const { page, pid } = app; let p: any = { summary: 's', commands: [], preview: { change_count: 2 }, status: 'pending', vocal: { voice: '猫使ビィ', mute_source: true, clips: [{ clip_id: 'a', name: 'Vocal A', start: 30720, notes: 32 }, { clip_id: 'b', name: 'Vocal B', start: 61440, notes: 19 }] } }, polls = 0; const msg = () => ({ id: 'm', role: 'assistant', text: '案です', data: { proposal: p }, created_at: 1 });
  await page.route(`**/projects/${pid}/chat`, r => r.fulfill({ json: { messages: [msg()] } })); await page.route(`**/projects/${pid}/chat/m/apply`, r => { p = { ...p, status: 'running', job_id: 'job_x' }; return r.fulfill({ json: msg() }); });
  await page.route('**/jobs/job_x', r => { const done = ++polls > 4; if (done) p = { ...p, status: 'applied', result: { credit: 'VOICEVOX:猫使ビィ' } }; return r.fulfill({ json: { id: 'job_x', status: done ? 'done' : 'running', progress: done ? 1 : .4, result: {} } }); });
  await page.reload(); await page.locator('[data-tour="right:chat"]').click(); await expect(page.getByText('声: 猫使ビィ')).toBeVisible(); await expect(page.getByText('009.1.000 / 32音')).toBeVisible();
  await page.getByRole('button', { name: '適用', exact: true }).click(); await expect(page.getByText('歌声を作っています… 40%')).toBeVisible(); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/chat-vocal.png` });
  await expect(page.getByText('公開する時の表記: VOICEVOX:猫使ビィ')).toBeVisible(); await expect(page.getByRole('button', { name: '変更を取り消す' })).toBeVisible();
});
