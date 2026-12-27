import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(120000);
/** 本物のAIは使わず、MCPサーバーと同じ X-Actor: ai で編集を送る */
const cmds = (track: string, decay: number, volume: number) => [{ type: 'set_instrument_params', parameters: { track_id: track, params: { decay_ms: decay } } }, { type: 'set_track_volume', parameters: { track_id: track, volume_db: volume } }];
async function send(t: Tour, commands: unknown[], actor = 'ai') { const r = await t.page.request.post(`/api/v1/projects/${(await t.run()).projectId}/commands`, { headers: { 'X-Actor': actor }, data: { commands, label: 'テスト' } }); expect(r.status(), await r.text()).toBeLessThan(300); return r.json(); }
const undoAs = async (t: Tour, actor = 'ai') => { const r = await t.page.request.post(`/api/v1/projects/${(await t.run()).projectId}/undo`, { headers: { 'X-Actor': actor } }); expect(r.ok()).toBe(true); };
const values = async (t: Tour) => { const k = (await t.doc()).tracks[(await t.run()).refs.piko]; return { decay: k.instrument.params.decay_ms, volume: k.volume_db }; };
const PROMPT = (id: string) => `練習プロジェクト「${id}」だけを対象にしてください。現在の状態を確認し、変更前のスナップショットを作ってください。Piko Pikoの音の長さを少し短くし、そのトラックの音量を今より2 dB下げてください。操作は一括で取り消せるようにまとめ、変更前後の値を教えてください。`;

test('チュートリアル10 接続テスト・指示文・AIの編集・差分・1回のUndo', async ({ t }) => {
  const { page } = t, status = page.getByTestId('guide-status'); await page.context().grantPermissions(['clipboard-read', 'clipboard-write']); const clip = () => page.evaluate(() => navigator.clipboard.readText());
  const texts: string[] = []; page.on('response', async r => { if (/tutorial\/mcp-test/.test(r.url())) try { texts.push(await r.text()); } catch { /* 閉じた後 */ } });
  const before = await t.api('GET', `/projects/${t.pid}`); await t.start('10'); await t.at('connect'); await t.notPassed();
  // 接続設定は .mcp.json と同じ
  const shown = await page.getByTestId('guide-mcp').locator('pre').allTextContents(); expect(JSON.parse(shown[0])).toEqual({ mcpServers: { waveforge: { command: 'docker', args: ['compose', 'exec', '-T', 'mcp', 'python', 'server.py', '--stdio'] } } }); expect(shown[1]).toBe('claude mcp add waveforge -- docker compose exec -T mcp python server.py --stdio');
  await page.getByRole('button', { name: '登録コマンドをコピー' }).click(); await expect.poll(clip).toBe(shown[1]);
  // つながらない時は理由を出し、進めない(サーバーが理由を返す時と、要求そのものが失敗する時)
  const test = page.getByRole('button', { name: '接続テスト', exact: true }), url = '**/api/v1/tutorial/mcp-test';
  await page.route(url, r => r.fulfill({ json: { ok: false, server: null, tools: 0, message: 'MCPサーバーに接続できません (ConnectError: refused)' } })); await test.click(); await expect(status).toContainText('MCPサーバーに接続できません (ConnectError: refused)'); await t.notPassed(); await shot(page, '10-connect-error');
  await page.unroute(url); await page.route(url, r => r.fulfill({ status: 503, json: { error: { code: 'down', message: '準備中です' } } })); await test.click(); await expect(status).toContainText('接続テストを実行できません: 準備中です'); await t.notPassed(); await page.unroute(url);
  // 実際のMCPサーバーへ
  const real = page.waitForResponse(/tutorial\/mcp-test/); await test.click(); const x = await (await real).json(); expect(x).toMatchObject({ ok: true, server: 'waveforge' }); expect(x.tools).toBeGreaterThan(50); await expect(status).toContainText(`✓ MCPサーバーが応答しました(${x.tools}個のツール)`); await shot(page, '10-connect'); await t.pass('copy');
  const r = await t.run(), id = r.projectId; await expect(page.getByTestId('guide-prompt')).toHaveText(PROMPT(id)); await t.notPassed();
  await page.getByRole('button', { name: '練習プロジェクトIDをコピー' }).click(); await expect.poll(clip).toBe(id); await t.notPassed(); await page.getByRole('button', { name: '指示文をコピー' }).click(); await expect.poll(clip).toBe(PROMPT(id)); await shot(page, '10-copy'); await t.pass('edit'); await t.notPassed();
  const v0 = await values(t), tr = r.refs.piko, short = Math.round(v0.decay * .7);
  // 人の操作
  await send(t, cmds(tr, short, v0.volume - 2), 'human'); await expect(status).toContainText('AIの編集ではありません'); await t.notPassed(); await undoAs(t, 'human');
  // 別のトラック
  const other = (await send(t, [{ type: 'create_track', parameters: { type: 'instrument', name: '別' } }, { type: 'load_instrument', parameters: { track_id: '$0.track_id', instrument_id: 'chip.pico' } }], 'human')).results[0].track_id; await send(t, cmds(other, short, -2)); await expect(status).toContainText('Piko Pikoの「音の長さ」と音量は変わっていません'); await t.notPassed(); await undoAs(t); await undoAs(t);
  // 2回に分かれた編集
  await send(t, cmds(tr, short, 0).slice(0, 1)); await expect(status).toContainText('「音の長さ」だけで'); await t.notPassed(); await send(t, cmds(tr, 0, v0.volume - 2).slice(1)); await expect(status).toContainText('2回に分かれて'); await t.notPassed(); await undoAs(t); await undoAs(t);
  // 値が違う編集(下げ過ぎ、長くした)
  await send(t, cmds(tr, short, v0.volume - 3)); await expect(status).toContainText('指示と値が違います'); await t.notPassed(); await undoAs(t); await send(t, cmds(tr, v0.decay + 50, v0.volume - 2)); await expect(status).toContainText('指示と値が違います'); await t.notPassed(); await undoAs(t);
  expect(await values(t)).toEqual(v0);
  const tx = await send(t, cmds(tr, short, v0.volume - 2)); await expect(status).toContainText(`✓ AIの編集を見つけました: 音の長さ ${v0.decay} → ${short} ms、音量 ${v0.volume} → ${v0.volume - 2} dB`); expect((await t.run()).vars.tx).toBe(tx.transaction_id); await shot(page, '10-edit'); await t.pass('diff'); await t.notPassed();
  await page.getByTestId('guide-way').getByRole('button').click(); const row = t.tour('tx:' + tx.transaction_id); await expect(row).toContainText('AI'); await t.notPassed();
  await row.click(); const cell = page.locator('td.text-play'); await expect(cell.filter({ hasText: String(short) })).toBeVisible(); await expect(cell.filter({ hasText: String(v0.volume - 2) })).toBeVisible(); await expect(page.locator('td.text-rec').filter({ hasText: String(v0.decay) })).toBeVisible(); await shot(page, '10-diff'); await t.pass('undo'); await t.notPassed();
  // 直前に案内のボタンを押したままでも、Ctrl+Zが1回で効く
  await page.keyboard.press('Control+z'); await expect(status).toContainText('1回で、編集前の値に戻りました'); expect(await values(t)).toEqual(v0); await shot(page, '10-undo'); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); await expect(page.getByTestId('guide-done')).not.toContainText('未実施'); await shot(page, '10-done');
  // 画面・保存内容・接続テストの応答に、認証の情報が出ていない
  expect((await page.locator('body').innerText()) + JSON.stringify(await page.evaluate(() => ({ ...localStorage }))) + texts.join()).not.toMatch(/bearer|api_token|WAVEFORGE_API_TOKEN/i);
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル10 操作のデモは、AI接続済みの実習と区別して記録する', async ({ t }) => {
  const { page } = t; await t.start('10'); await page.getByRole('button', { name: 'AIなしで操作のデモを使う' }).click(); await expect(page.getByTestId('guide-status')).toContainText('分けて記録'); await t.pass('demo'); await t.notPassed(); const v0 = await values(t);
  await page.getByRole('button', { name: '操作のデモを実行' }).click(); await expect(page.getByTestId('guide-status')).toContainText('操作のデモの編集を見つけました'); await shot(page, '10-demo'); const v1 = await values(t); expect(v1.volume).toBeCloseTo(v0.volume - 2, 5); expect(v1.decay).toBeLessThan(v0.decay);
  // デモの編集があっても、接続してやり直した実習の合格にはならない
  await page.getByRole('button', { name: '戻る', exact: true }).click(); await t.at('connect'); await page.getByRole('button', { name: '接続テスト', exact: true }).click(); await expect(page.getByTestId('guide-status')).toContainText('MCPサーバーが応答しました'); await t.pass('copy'); await page.getByRole('button', { name: 'スキップ', exact: true }).click(); await t.at('demo');
  await t.pass('diff'); await t.tour('tx:' + (await t.run()).vars.tx).click(); await t.pass('undo'); await t.tour('menu:edit').click(); await page.getByRole('menuitem', { name: /元に戻す/ }).click(); await expect(page.getByTestId('guide-status')).toContainText('1回で'); expect(await values(t)).toEqual(v0); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ・未実施を含みます'); await expect(page.getByTestId('guide-done')).toContainText('AI接続済みの実習は未実施です'); expect((await t.saved()).results['10']).toMatchObject({ status: 'assisted' }); await shot(page, '10-done-demo');
});

test('チュートリアル10 デモの後にAIの手順へ戻っても、デモの編集では合格しない', async ({ t }) => {
  const { page } = t; await t.start('10'); await page.getByRole('button', { name: 'AIなしで操作のデモを使う' }).click(); await t.pass('demo'); await page.getByRole('button', { name: '操作のデモを実行' }).click(); await expect(page.getByTestId('guide-status')).toContainText('✓');
  await page.getByRole('button', { name: '戻る', exact: true }).click(); await t.at('connect'); await page.getByRole('button', { name: '接続テスト', exact: true }).click(); await expect(page.getByTestId('guide-status')).toContainText('MCPサーバーが応答しました'); await t.pass('copy'); await page.context().grantPermissions(['clipboard-read', 'clipboard-write']); await page.getByRole('button', { name: '指示文をコピー' }).click(); await t.pass('edit');
  await expect(page.getByTestId('guide-status')).toContainText('AIの編集ではありません'); await t.notPassed();
});

test('チュートリアル10 スキップだけで最後まで進み、自分で完了にはならない', async ({ t }) => {
  const { page } = t, skip = page.getByRole('button', { name: 'スキップ', exact: true }); await t.start('10'); const v0 = await values(t);
  for (const s of ['connect', 'demo', 'diff', 'undo']) { await t.at(s); await skip.click(); } await expect(page.getByTestId('done-status')).toContainText('見学・スキップ・未実施を含みます'); await expect(page.getByTestId('guide-done')).toContainText('AI接続済みの実習は未実施です'); expect(await values(t)).toEqual(v0);
});
