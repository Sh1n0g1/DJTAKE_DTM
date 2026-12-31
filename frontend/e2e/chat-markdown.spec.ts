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
test('考えている間は絵文字。押すと思考が見え、返事の後も開ける', async ({ app }) => {
  // AIには送らない。サーバーから届く知らせも、WebSocketの中継で差し込む
  const { page, pid } = app; let ws: any, done!: () => void; const wait = new Promise<void>(r => { done = r; }), ms: any[] = [{ id: 'z', role: 'assistant', text: '前の返事', data: {}, created_at: 1 }];
  await page.route('**/ai/config', r => r.fulfill({ json: { provider: 'local', model: 'm', configured: true, adapters: [], models: [] } }));
  await page.route(`**/projects/${pid}/chat`, async r => { if (r.request().method() === 'GET') return r.fulfill({ json: { messages: ms } }); await wait; ms.push({ id: 'a', role: 'user', text: 'x', data: {}, created_at: 2 }, { id: 'b', role: 'assistant', text: '答えです', data: { thinking: '最初の考え\n\n次の考え' }, created_at: 3 }); return r.fulfill({ json: { messages: ms.slice(1) } }); });
  await page.routeWebSocket(/\/ws\/projects\//, w => { const s = w.connectToServer(); s.onMessage(m => w.send(m)); w.onMessage(m => s.send(m)); ws = w; });
  await page.reload(); await page.locator('[data-tour="right:chat"]').click(); await page.getByLabel('AIへの指示').fill('x'); await page.getByRole('button', { name: '送信' }).click();
  const live = page.getByTestId('thinking-live'); await expect(live).toHaveText(/🧠|💭|🎵/); await expect(live).toHaveAttribute('aria-expanded', 'false'); const face = await live.textContent(); await expect(live).not.toHaveText(face!);
  await live.click(); await expect(page.getByText('まだ思考は届いていません')).toBeVisible();
  ws.send(JSON.stringify({ type: 'chat_thinking', text: '最初の考え' })); await expect(page.getByText('最初の考え')).toBeVisible(); ws.send(JSON.stringify({ type: 'chat_thinking', text: '次の考え' })); await expect(page.getByText('次の考え')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/think-live.png` });
  done(); await expect(page.getByText('答えです')).toBeVisible(); await expect(live).toHaveCount(0); const b = page.getByTestId('thinking'); await expect(b).toHaveCount(1); await expect(b).toHaveAttribute('aria-expanded', 'true'); await expect(page.getByText('最初の考え')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/think-done.png` });
  await b.click(); await expect(page.getByText('最初の考え')).toHaveCount(0); await expect(page.getByText('答えです')).toBeVisible();
});
test('会話が長くても、送信で画面全体がずれない', async ({ app }) => {
  const { page, pid } = app; let done!: () => void; const wait = new Promise<void>(r => { done = r; }), ms = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', text: `発言${i}\n\n続き`, data: i % 2 ? { thinking: '考え' } : {}, created_at: i }));
  await page.route('**/ai/config', r => r.fulfill({ json: { provider: 'local', model: 'm', configured: true, adapters: [], models: [] } }));
  await page.route(`**/projects/${pid}/chat`, async r => { if (r.request().method() !== 'GET') await wait; return r.fulfill({ json: { messages: ms } }); });
  await page.reload(); await page.locator('[data-tour="right:chat"]').click(); await expect(page.getByText('発言39')).toBeInViewport();
  const moved = () => page.evaluate(() => { let n = 0; for (let e: Element | null = document.querySelector('[data-testid="chat-log"]')!.parentElement; e; e = e.parentElement) n += e.scrollTop; return n + scrollY; });
  const b = page.getByLabel('AIへの指示'); await b.fill('x'); await b.press('Enter'); await expect(page.getByTestId('thinking-live')).toBeInViewport(); expect(await moved()).toBe(0); await expect(page.getByText('ファイル', { exact: true }).first()).toBeInViewport({ ratio: 1 });
  done(); await expect(page.getByTestId('thinking-live')).toHaveCount(0); expect(await moved()).toBe(0);
});
test('歌声の案: 内容を見て適用し、進み具合と表記が出る', async ({ app }) => {
  const { page, pid } = app; let p: any = { summary: 's', commands: [], preview: { change_count: 2 }, status: 'pending', vocal: { voice: '猫使ビィ', mute_source: true, clips: [{ clip_id: 'a', name: 'Vocal A', start: 30720, notes: 32 }, { clip_id: 'b', name: 'Vocal B', start: 61440, notes: 19 }] } }, polls = 0; const msg = () => ({ id: 'm', role: 'assistant', text: '案です', data: { proposal: p }, created_at: 1 });
  await page.route(`**/projects/${pid}/chat`, r => r.fulfill({ json: { messages: [msg()] } })); await page.route(`**/projects/${pid}/chat/m/apply`, r => { p = { ...p, status: 'running', job_id: 'job_x' }; return r.fulfill({ json: msg() }); });
  await page.route('**/jobs/job_x', r => { const done = ++polls > 4; if (done) p = { ...p, status: 'applied', result: { credit: 'VOICEVOX:猫使ビィ' } }; return r.fulfill({ json: { id: 'job_x', status: done ? 'done' : 'running', progress: done ? 1 : .4, result: {} } }); });
  await page.reload(); await page.locator('[data-tour="right:chat"]').click(); await expect(page.getByText('声: 猫使ビィ')).toBeVisible(); await expect(page.getByText('009.1.000 / 32音')).toBeVisible();
  await page.getByRole('button', { name: '適用', exact: true }).click(); await expect(page.getByText('歌声を作っています… 40%')).toBeVisible(); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/chat-vocal.png` });
  await expect(page.getByText('公開する時の表記: VOICEVOX:猫使ビィ')).toBeVisible(); await expect(page.getByRole('button', { name: '変更を取り消す' })).toBeVisible();
});
test('モデルを選び、使った量をモデルごとに見る', async ({ app }) => {
  // 本物の選択と使用量には触れないよう、応答を差し替える
  const { page } = app, put: any[] = []; let model = 'claude-opus-5-6', deny = false;
  const models = [['claude-haiku-5-5', 'Haiku 5.5', .1, .5, 100000], ['claude-sonnet-5-6', 'Sonnet 5.6', 2, 10, null], ['claude-opus-5-6', 'Opus 5.6', 4, 20, null]].map(([id, name, input, output, long_over]) => ({ id, name, input, output, long_over }));
  await page.route('**/ai/config', r => r.fulfill({ json: { provider: 'anthropic', model, configured: true, adapters: [], models } }));
  await page.route('**/me/ai-model', r => { put.push(r.request().postDataJSON()); if (deny) return r.fulfill({ status: 503, json: { error: { code: 'bad', message: '選べないモデルです' } } }); model = put.at(-1).model; return r.fulfill({ json: { model } }); });
  const row = (model: string, name: string, usd: number | null) => ({ model, name, requests: 3, input: 1234, output: 567, cache_read: 45000, cache_write: 6000, usd });
  await page.route('**/me/ai-usage', r => r.fulfill({ json: { month: '2026-12', this_month: [row('claude-haiku-5-5', 'Haiku 5.5', .0016)], total: [row('claude-opus-5-6', 'Opus 5.6', 1.5), row('claude-haiku-5-5', 'Haiku 5.5', .0016)] } }));
  await page.reload(); await page.locator('[data-tour="right:chat"]').click(); const s = page.getByLabel('モデル'); await expect(s).toHaveValue('claude-opus-5-6'); await expect(page.getByTestId('model-price')).toContainText('入力 $4 / 出力 $20');
  await s.selectOption('claude-haiku-5-5'); await expect(page.getByTestId('model-price')).toContainText('入力 $0.10 / 出力 $0.50'); await expect(page.getByTestId('model-price')).toContainText('10万トークン'); await expect.poll(() => put).toEqual([{ model: 'claude-haiku-5-5' }]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/model.png` });
  await page.reload(); await page.locator('[data-tour="right:chat"]').click(); await expect(s).toHaveValue('claude-haiku-5-5');
  deny = true; await s.selectOption('claude-sonnet-5-6'); await expect(page.getByText('選べないモデルです')).toBeVisible(); await expect(s).toHaveValue('claude-haiku-5-5');
  await page.getByRole('button', { name: '使用量' }).click(); const d = page.getByRole('region', { name: 'AIチャットの使用量' }); await expect(d.locator('tbody tr')).toHaveCount(1); await expect(d.locator('tbody')).toContainText('$0.0016');
  await d.getByRole('button', { name: '累計' }).click(); await expect(d.locator('tbody tr')).toHaveCount(2); await expect(d.locator('tfoot')).toContainText('$1.50'); expect(await d.locator('table').evaluate(e => e.scrollWidth - e.parentElement!.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/usage.png` });
});
