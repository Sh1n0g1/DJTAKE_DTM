import { expect, shot, test, type Tour } from './tutorial-util.ts';
/** 進行の共通部分。題材はレッスン01 */
test.setTimeout(120000);
const doing = (t: Tour) => ({
  start: async () => { await t.at('start'); await t.page.getByTestId('guide-next').click(); await t.at('load'); },
  load: async () => { await t.tour('right:instruments').click(); await t.tour('inst:search').fill('ピコピコ'); await t.page.getByTestId('inst-chip.pico').dblclick(); await t.pass('key'); },
  key: async () => { await t.page.locator('[data-key="72"]').click({ position: { x: 8, y: 50 }, delay: 120 }); await t.pass('roll'); },
  roll: async () => { await t.tour('lower:piano').click(); await t.pass('note'); },
  note: async () => { const b = (await t.tour('roll:canvas').boundingBox())!; await t.page.mouse.dblclick(b.x + 40, b.y + b.height / 2); await t.pass('loop'); },
  loop: async () => { await t.tour('tp:loop').click(); await t.pass('play'); },
  play: async () => { await t.tour('tp:play').click(); await t.pass('stop'); },
  stop: async () => { await t.tour('tp:stop').click(); await t.pass(); await expect(t.page.getByTestId('guide-done')).toBeVisible(); },
});
const order = ['start', 'load', 'key', 'roll', 'note', 'loop', 'play', 'stop'] as const;
const upTo = async (t: Tour, end: typeof order[number]) => { const d = doing(t); for (const k of order.slice(0, order.indexOf(end))) await d[k](); await t.at(end); };
const card = (t: Tour, name: string) => t.guide.getByRole('button', { name, exact: true });
const skipAll = async (t: Tour, from: typeof order[number]) => { for (const k of order.slice(order.indexOf(from))) { await t.at(k); await card(t, 'スキップ').click(); } await expect(t.page.getByTestId('guide-done')).toBeVisible({ timeout: 20000 }); };
const gone = async (t: Tour, id: string) => (await t.page.request.get('/api/v1/projects/' + id)).status() === 404;
const lessons = async (t: Tour) => { await t.tour('menu:help').click(); await t.page.getByRole('menuitem', { name: 'チュートリアル…' }).click(); await expect(t.page.getByTestId('lesson-list')).toBeVisible(); };
const lastOpen = (t: Tour) => t.page.evaluate(() => localStorage.getItem('waveforge-last'));
const command = (t: Tour, pid: string, ...commands: unknown[]) => t.api('POST', `/projects/${pid}/commands`, { commands });
const openOther = async (t: Tour, name: string) => { await t.tour('menu:file').click(); await t.page.getByRole('menuitem', { name: 'プロジェクトを開く…' }).click(); await t.page.getByRole('dialog').getByRole('button', { name, exact: true }).click(); await expect(t.page).toHaveTitle(name + ' — DJTK17-DTM'); };
/** 練習以外の曲を足す。このテストの終わりに自分で消す */
const extra = async (t: Tour, name: string, f: (id: string) => Promise<void>) => { const id = (await t.api('POST', '/projects', { name })).id; try { await f(id); } finally { await t.page.goto('about:blank'); await t.page.request.delete('/api/v1/projects/' + id); } };

test('初回の3択と「自由に始める」、2回目以降は出ない、ヘルプと「？」から開ける', async ({ t }) => {
  const { page } = t; await t.open(true); const w = page.getByTestId('welcome'); await expect(w.getByRole('button')).toHaveCount(3); for (const n of [/まず音を鳴らす/, /録音した音で遊ぶ/, /自由に始める/]) await expect(w.getByRole('button', { name: n })).toBeVisible();
  await w.getByRole('button', { name: /自由に始める/ }).click(); await expect(w).toBeHidden(); expect(await lastOpen(t)).toBe(t.pid); await page.reload(); await expect(page.getByTestId('position')).toBeVisible(); await page.waitForTimeout(500); await expect(w).toBeHidden();
  await lessons(t); await expect(page.locator('[data-testid^="lesson-"]:not([data-testid=lesson-list])')).toHaveCount(18); await page.keyboard.press('Escape'); await expect(page.getByTestId('lesson-list')).toBeHidden();
  const first = async (panel: string, id: string) => { await t.tour('help:' + panel).click(); await expect(page.getByTestId('lesson-list').locator('> div').first()).toHaveAttribute('data-testid', 'lesson-' + id); await expect(page.getByTestId('lesson-' + id)).toContainText('この画面のレッスン'); await page.keyboard.press('Escape'); await expect(page.getByTestId('lesson-list')).toBeHidden(); };
  await t.tour('right:media').click(); await first('right:media', '03'); await t.tour('right:instruments').click(); await first('right:instruments', '01'); await t.tour('right:chat').click(); await first('right:chat', '10');
  for (const [p, id] of [['mixer', '09'], ['audio', '02'], ['piano', '01'], ['sampler', '05'], ['spectrum', '05'], ['history', '10']]) { await t.tour('lower:' + p).click(); await first('lower:' + p, id); }
  await first('keyboard', '01'); await t.tour('track:' + Object.keys((await t.api('GET', `/projects/${t.pid}`)).document.tracks)[0]).click({ position: { x: 60, y: 12 } }); await first('left', '02'); await shot(page, 'core-help');
});

test('初回の案内をEscで閉じても、後から始められる', async ({ t }) => {
  const { page } = t; await t.open(true); await expect(page.getByTestId('welcome')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.getByTestId('welcome')).toBeHidden(); expect((await t.saved()).seen).toBe(true);
  await lessons(t); await page.getByTestId('lesson-01').getByRole('button', { name: '始める' }).click(); await t.at('start');
});

test('手順外の操作では進まず、壊れない', async ({ t }) => {
  const { page } = t; await t.start('01'); await doing(t).start(); await t.tour('tp:play').click(); await page.waitForTimeout(700); await t.tour('tp:loop').click(); await t.tour('lower:piano').click(); await t.notPassed(); await t.at('load'); await t.tour('tp:stop').click();
  const r = await t.run(); expect(r.marks).toEqual({ start: 'self' }); await doing(t).load(); expect((await t.run()).marks).toEqual({ start: 'self', load: 'self' });
});

test('途中で再読込しても音は鳴らず、続きから再開できる', async ({ t }) => {
  const { page } = t; await t.start('01'); await upTo(t, 'loop'); const r = await t.run(), d = await t.doc(); await page.reload();
  const c = page.getByTestId('guide-resume'); await expect(c).toBeVisible({ timeout: 20000 }); await shot(page, 'core-resume'); await page.waitForTimeout(600); await expect(page.getByRole('button', { name: '音声を有効にする' })).toBeVisible(); await expect(t.tour('tp:play')).toHaveAttribute('aria-pressed', 'false');
  await c.getByRole('button', { name: '続きから再開' }).click(); await t.at('loop'); const n = await t.run(); expect(n.projectId).toBe(r.projectId); expect(n.marks).toEqual(r.marks); expect(await t.doc()).toEqual(d);
  await doing(t).loop(); await doing(t).play(); await doing(t).stop(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了');
  // 完了の画面で再読込しても、途中には戻らない
  await page.reload(); await expect(page.getByTestId('guide-done')).toBeVisible({ timeout: 20000 });
});

test('再開した時に、終えた手順の内容が崩れていればその手順へ戻る', async ({ t }) => {
  const { page } = t; await t.start('01'); await upTo(t, 'play'); const r = await t.run(), d = await t.doc(); await page.goto('about:blank');
  await command(t, r.projectId, { type: 'delete_notes', parameters: { clip_id: r.refs.clip, note_ids: Object.keys(d.clips[r.refs.clip].notes) } }, { type: 'set_loop', parameters: { enabled: false } });
  await page.goto('/'); await page.getByTestId('guide-resume').getByRole('button', { name: '続きから再開' }).click(); await t.at('note'); await expect(t.guide).toContainText('前に終えた所が変わっていた'); await t.notPassed(); await shot(page, 'core-broken');
  // ループも崩したので、音を置いた後でもう一度行う
  await doing(t).note(); await t.at('loop'); await t.notPassed(); await doing(t).loop(); await t.at('play');
});

test('お手本: 途中でやめても最後まで見ても、練習の文書と画面は変わらず、複製は消える', async ({ t }) => {
  const { page } = t; await t.start('01'); await upTo(t, 'roll'); const r = await t.run(), d = await t.doc(), rev = (await t.api('GET', `/projects/${r.projectId}`)).revision, same = async () => { const x = await t.api('GET', `/projects/${r.projectId}`); expect(x.document).toEqual(d); expect(x.revision).toBe(rev); expect((await t.saved()).demo).toBeNull(); };
  await card(t, 'お手本').click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 20000 }); await expect(page.getByTestId('guide-demo')).toBeVisible(); const a = (await t.saved()).demo; expect(a).toBeTruthy(); expect(a).not.toBe(r.projectId); await shot(page, 'core-demo');
  await page.getByRole('button', { name: '元に戻って自分でやる' }).click(); await t.at('roll'); await expect(page.getByTestId('guide-demo')).toBeHidden(); await same(); expect(await gone(t, a)).toBe(true); expect(await lastOpen(t)).toBe(r.projectId);
  // 実演でピアノロールが開いても、自分で開いたことにはしない
  await t.notPassed(); await doing(t).roll(); const d2 = await t.doc();
  await card(t, 'お手本').click(); await page.getByRole('button', { name: 'お手本をやめる' }).click(); await t.at('note'); await expect(page.getByTestId('guide-demo')).toBeHidden({ timeout: 20000 }); expect(await t.doc()).toEqual(d2); await expect.poll(async () => (await t.saved()).demo).toBeNull(); await t.notPassed(); expect(await t.doc()).toEqual(d2); expect((await t.run()).projectId).toBe(r.projectId);
});

test('お手本: 再生の途中でやめると音が止まり、Escでも複製が残らない', async ({ t }) => {
  const { page } = t; await t.start('01'); await upTo(t, 'play'); const d = await t.doc(); await card(t, 'お手本').click(); await expect(t.tour('tp:play')).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 }); await page.getByRole('button', { name: 'お手本をやめる' }).click(); await expect(page.getByTestId('guide-demo')).toBeHidden({ timeout: 20000 }); await expect(t.tour('tp:play')).toHaveAttribute('aria-pressed', 'false'); await page.waitForTimeout(800); await expect(t.tour('tp:play')).toHaveAttribute('aria-pressed', 'false'); await t.notPassed(); expect(await t.doc()).toEqual(d);
  await card(t, 'お手本').click(); await expect(page.getByTestId('guide-demo')).toBeVisible({ timeout: 15000 }); const i = (await t.saved()).demo; await page.keyboard.press('Escape'); await expect(page).toHaveTitle(/^E2E/, { timeout: 20000 }); await expect(t.guide).toBeHidden(); expect(await gone(t, i)).toBe(true); expect((await t.saved()).demo).toBeNull(); await page.waitForTimeout(500); await expect(t.tour('tp:play')).toHaveAttribute('aria-pressed', 'false');
});

test('お手本の最中に再読込すると、複製は消え、練習の続きから始まる', async ({ t }) => {
  const { page } = t; await t.start('01'); await upTo(t, 'roll'); const r = await t.run(), d = await t.doc(); await card(t, 'お手本').click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 20000 }); const i = (await t.saved()).demo; expect(await gone(t, i)).toBe(false);
  await page.reload(); await expect(page.getByTestId('guide-resume')).toBeVisible({ timeout: 20000 }); expect(await gone(t, i)).toBe(true); expect((await t.saved()).demo).toBeNull(); await page.getByRole('button', { name: '続きから再開' }).click(); await t.at('roll'); await t.notPassed(); expect((await t.run()).projectId).toBe(r.projectId); expect(await t.doc()).toEqual(d);
});

test('お手本を見終えたまま別のレッスンを始めても、複製は残らない', async ({ t }) => {
  const { page } = t; await t.start('01'); await upTo(t, 'roll'); const r = await t.run(), d = await t.doc(); await card(t, 'お手本').click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 20000 }); const i = (await t.saved()).demo;
  await lessons(t); await page.getByTestId('lesson-11').getByRole('button', { name: '始める' }).click(); await expect(t.guide).toContainText('11 WAVで書き出す', { timeout: 20000 }); await expect(page.getByTestId('guide-demo')).toBeHidden(); await expect.poll(() => gone(t, i)).toBe(true); const s = await t.saved(); expect(s.demo).toBeNull(); expect(s.runs['11'].origin).toBe(t.pid); expect((await t.api('GET', `/projects/${r.projectId}`)).document).toEqual(d);
});

test('「戻る」「この手順の始めに戻す」「やり直す」', async ({ t }) => {
  const { page } = t; await t.start('01'); await upTo(t, 'loop'); const r = await t.run(); await card(t, '戻る').click(); await t.at('note'); await expect(page.getByTestId('guide-status')).toContainText('前に終えた手順'); await page.getByTestId('guide-next').click(); await t.at('loop'); await card(t, '戻る').click(); await t.at('note');
  await card(t, 'やり直す…').click(); await card(t, 'この手順の始めに戻す').click(); await expect(page.getByText('この手順の始めの状態に戻しました')).toBeVisible(); await t.at('note'); expect(Object.keys((await t.doc()).clips[r.refs.clip].notes)).toHaveLength(0); await t.notPassed(); expect((await t.run()).marks.note).toBeUndefined();
  await doing(t).note(); await card(t, 'やり直す…').click(); await card(t, 'このレッスンをやり直す').click(); await t.at('start'); const n = await t.run(); expect(n.projectId).not.toBe(r.projectId); expect(n.marks).toEqual({}); await expect.poll(() => gone(t, r.projectId)).toBe(true); expect(n.origin).toBe(t.pid);
});

test('対象のトラックを消しても、直前の状態に戻せる', async ({ t }) => {
  const { page } = t; await t.start('01'); await upTo(t, 'note'); const r = await t.run(), d = await t.doc(); await t.tour(`track:${r.refs.track}`).click({ button: 'right', position: { x: 60, y: 12 } }); await page.getByRole('menuitem', { name: /トラックを削除/ }).click();
  await expect.poll(async () => !!(await t.doc()).tracks[r.refs.track]).toBe(false); await expect(page.getByTestId('guide-status')).toContainText('見つかりません'); await expect(page.getByTestId('guide-next')).toHaveAttribute('aria-disabled', 'true'); await shot(page, 'core-lost');
  await card(t, '直前の状態に戻す').click(); await expect(card(t, '直前の状態に戻す')).toBeHidden(); expect(await t.doc()).toEqual(d); await t.at('note'); await doing(t).note();
  // 消えたことに気づけない手順(ループ)で消し、次へ進んだ後でも戻せる
  await command(t, r.projectId, { type: 'delete_track', parameters: { track_id: r.refs.track } }); await expect(t.tour(`track:${r.refs.track}`)).toBeHidden(); await t.tour('tp:loop').click(); await t.pass('play'); await expect(card(t, '直前の状態に戻す')).toBeVisible(); await card(t, '直前の状態に戻す').click(); await t.at('loop'); const x = await t.doc(); expect(x.tracks[r.refs.track]).toBeTruthy(); expect(Object.keys(x.clips[r.refs.clip].notes)).toHaveLength(1); await doing(t).loop(); await doing(t).play();
});

test('自力・見学・スキップの区別が結果に残り、戻って進み直しても自力に変わらない', async ({ t }) => {
  const { page } = t; await t.start('01'); await doing(t).start(); await card(t, 'スキップ').click(); await t.at('key'); expect((await t.doc()).tracks[(await t.run()).refs.track].instrument.instrument_id).toBe('chip.pico');
  await card(t, '戻る').click(); await t.at('load'); await expect(page.getByTestId('guide-status')).toContainText('✓'); await page.getByTestId('guide-next').click(); await t.at('key'); expect((await t.run()).marks.load).toBe('skip');
  await doing(t).key(); await card(t, 'お手本').click(); await page.getByRole('button', { name: '見学として次へ' }).click({ timeout: 20000 }); await t.at('note'); await doing(t).note(); await doing(t).loop(); await doing(t).play(); await doing(t).stop();
  expect((await t.run()).marks).toEqual({ start: 'self', load: 'skip', key: 'self', roll: 'demo', note: 'self', loop: 'self', play: 'self', stop: 'self' });
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ・未実施を含みます'); const c = page.getByTestId('guide-done'); await expect(c).toContainText('スキップしました'); await expect(c).toContainText('見学しました'); await shot(page, 'core-assisted'); await lessons(t); await expect(page.getByTestId('lesson-01')).toContainText('見学・スキップなどを含む');
});

test('Escで中断すると元の曲と画面の配置へ戻り、一覧から再開できる', async ({ t }) => {
  const { page } = t; await t.open(); const before = await t.api('GET', `/projects/${t.pid}`); await t.tour('lower:history').click(); await t.tour('right:chat').click(); await t.tour('menu:studio').click(); await page.getByRole('menuitem', { name: '仮想鍵盤' }).click(); await expect(page.getByTestId('keyboard')).toBeHidden();
  await lessons(t); await page.getByTestId('lesson-01').getByRole('button', { name: '始める' }).click(); await t.at('start'); await expect(page.getByTestId('keyboard')).toBeVisible(); await upTo(t, 'key'); const r = await t.run();
  // メニュー、ダイアログ、右クリックのメニューが開いている間は、それだけを閉じる
  await t.tour('menu:file').click(); await page.keyboard.press('Escape'); await expect(page.getByRole('menu')).toBeHidden(); await t.at('key');
  await t.tour('menu:file').click(); await page.keyboard.press('Tab'); await page.keyboard.press('Escape'); await expect(page.getByRole('menu')).toBeHidden(); await t.at('key');
  await t.tour('menu:help').click(); await page.getByRole('menuitem', { name: 'キーボードショートカット…' }).click(); await expect(page.getByRole('dialog')).toBeVisible(); await expect(page.getByTestId('guide-way')).toContainText('手前の画面'); await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toBeHidden(); await t.at('key');
  await t.tour(`track:${r.refs.track}`).click({ button: 'right', position: { x: 60, y: 12 } }); await expect(page.getByRole('menu')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.getByRole('menu')).toBeHidden(); await t.at('key');
  await page.keyboard.press('Escape'); await expect(page).toHaveTitle(/^E2E/); await expect(t.guide).toBeHidden(); await expect(page.getByTestId('keyboard')).toBeHidden(); await expect(t.tour('lower:history')).toHaveAttribute('aria-selected', 'true'); await expect(t.tour('right:chat')).toHaveAttribute('aria-selected', 'true');
  const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
  await lessons(t); await expect(page.getByTestId('lesson-01')).toContainText('途中まで'); await page.getByTestId('lesson-01').getByRole('button', { name: '再開' }).click(); await t.at('key'); expect((await t.run()).projectId).toBe(r.projectId);
});

test('別の曲へ移ると「練習に戻る」が出て、続きへ戻れる', async ({ t }) => {
  const { page } = t, name = 'E2E 移動先 ' + t.pid.slice(-6); await extra(t, name, async id => {
    await t.start('01'); await upTo(t, 'key'); const r = await t.run(); await openOther(t, name); const c = page.getByTestId('guide-away'); await expect(c).toBeVisible(); await expect(t.guide).toBeHidden(); await shot(page, 'core-away');
    // 自分の曲での操作とEscは、練習に影響しない
    await page.getByTestId('position').click(); await page.keyboard.press('Escape'); await expect(c).toBeVisible(); await t.tour('tp:loop').click(); await expect.poll(async () => (await t.api('GET', `/projects/${id}`)).document.loop.enabled).toBe(true);
    await page.reload(); await expect(page).toHaveTitle(name + ' — DJTK17-DTM', { timeout: 20000 }); await expect(c).toBeVisible(); await c.getByRole('button', { name: '練習に戻る' }).click(); await t.at('key'); expect((await t.run()).projectId).toBe(r.projectId); await doing(t).key();
    await openOther(t, name); await page.getByRole('button', { name: '練習を閉じる' }).click(); await expect(c).toBeHidden(); await expect(page).toHaveTitle(name + ' — DJTK17-DTM'); expect((await t.saved()).active).toBeNull();
  });
});

test('完了後: 自分の曲として複製し、次のおすすめへ進める', async ({ t }) => {
  const { page } = t; await t.start('01'); await skipAll(t, 'start'); const r = await t.run(), d = await t.doc(); await expect(page.getByTestId('guide-done')).toContainText('このレッスンの内容');
  const [res] = await Promise.all([page.waitForResponse(x => x.url().endsWith('/duplicate')), page.getByRole('button', { name: '自分の曲として複製' }).click()]); const own = (await res.json()).id; await expect(page).toHaveTitle('はじめてのピコピコ音 — DJTK17-DTM'); await expect(page.getByTestId('guide-done')).toBeHidden();
  const x = await t.api('GET', `/projects/${own}`); expect(x.practice).toBeNull(); expect(Object.values(x.document.clips).map((c: any) => Object.keys(c.notes).length)).toEqual(Object.values(d.clips).map((c: any) => Object.keys(c.notes).length)); expect((await t.api('GET', '/projects')).projects.find((p: any) => p.id === own).practice).toBeFalsy(); expect(await gone(t, r.projectId)).toBe(false);
  await lessons(t); await page.getByTestId('lesson-01').getByRole('button', { name: '見直す' }).click(); await t.at('start'); expect((await t.run()).projectId).toBe(r.projectId); await page.getByTestId('guide-next').click(); for (const k of order.slice(1)) { await t.at(k); await page.getByTestId('guide-next').click(); }
  await page.getByRole('button', { name: /次のおすすめ/ }).click(); await t.at('open'); expect((await t.run()).lesson).toBe('04'); await expect(t.guide).toContainText('04');
});

test('元の曲が消えていても、中断できる', async ({ t }) => {
  const { page } = t; await t.start('01'); await doing(t).start(); await t.api('DELETE', `/projects/${t.pid}`); const n = (await t.api('GET', '/projects')).projects.filter((p: any) => !p.practice).length; await page.keyboard.press('Escape'); await expect(t.guide).toBeHidden({ timeout: 20000 });
  await expect(page.getByText('元の曲が見つからない')).toBeVisible(); await expect(page).not.toHaveTitle(/^練習/); const now = await lastOpen(t); expect(now).not.toBe(t.pid); const x = await t.api('GET', `/projects/${now}`); expect(x.practice).toBeNull(); if (!n) await t.api('DELETE', `/projects/${now}`);
});

test('閉じているパネルは、開き方から案内する', async ({ t }) => {
  const { page } = t; await t.start('01'); const way = page.getByTestId('guide-way'), toggle = async (n: string) => { await t.tour('menu:studio').click(); await page.getByRole('menuitem', { name: n }).click(); /* 開いている時は名前に✓が付く */ };
  await toggle('メディア / 音源 / AI'); await toggle('下部パネル'); await toggle('仮想鍵盤'); await doing(t).start(); await expect(way).toContainText('右のパネルが閉じています'); await expect(page.getByTestId('guide-frame')).toBeVisible(); await shot(page, 'core-way-right'); await way.getByRole('button', { name: 'ここから開く' }).click(); await expect(way).toBeHidden(); await t.tour('inst:search').fill('ピコピコ'); await page.getByTestId('inst-chip.pico').dblclick(); await t.pass('key');
  await expect(way).toContainText('下の鍵盤が閉じています'); await t.notPassed(); await toggle('仮想鍵盤'); await expect(way).toBeHidden(); await doing(t).key(); await expect(page.getByTestId('guide-status')).toContainText('○');
  // 音源を読み込むと下のパネルは開くので、閉じ直す。パネルを開いただけでは、タブを開いたことにしない
  await toggle('下部パネル'); await expect(way).toContainText('下のパネルが閉じています'); await shot(page, 'core-way-lower'); await way.getByRole('button', { name: 'ここから開く' }).click(); await expect(way).toBeHidden(); await t.at('roll'); await t.notPassed(); await t.tour('lower:piano').click(); await t.pass('note'); await toggle('下部パネル'); await expect(way).toContainText('下のパネルが閉じています'); await way.getByRole('button', { name: 'ここから開く' }).click(); await doing(t).note();
});

test('ショートカットや別のメニューで行っても達成になる', async ({ t }) => {
  const { page } = t; await t.start('01'); await doing(t).start(); const r = await t.run(); await t.tour('right:instruments').click(); await t.tour('inst:search').fill('ピコピコ'); await page.getByTestId('inst-chip.pico').click({ button: 'right' }); await page.getByRole('menuitem', { name: '選択トラックに読み込む' }).click(); await t.pass('key'); await doing(t).key();
  await t.tour('menu:midi').click(); await page.getByRole('menuitem', { name: 'ピアノロール' }).click(); await t.pass('note'); await command(t, r.projectId, { type: 'add_notes', parameters: { clip_id: r.refs.clip, notes: [{ pitch: 76, start: 480, duration: 240, velocity: 100 }] } }); await t.pass('loop');
  await command(t, r.projectId, { type: 'set_loop', parameters: { enabled: true } }); await t.pass('play'); await page.keyboard.press('Space'); await t.pass('stop'); await page.keyboard.press('Space'); await t.pass(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了');
});

test('キーボードだけで、最初から最後まで進められる', async ({ t }) => {
  const { page } = t, k = page.keyboard, next = async (to?: string) => { await expect(page.getByTestId('guide-status')).toContainText('✓', { timeout: 25000 }); await k.press('F6'); await expect(page.getByTestId('guide-next')).toBeFocused(); await k.press('Enter'); if (to) await t.at(to); };
  await t.open(true); await expect(page.getByRole('button', { name: /まず音を鳴らす/ })).toBeFocused(); await k.press('Enter'); await t.at('start'); await k.press('F6'); await expect(page.getByTestId('guide-next')).toBeFocused(); await k.press('Enter'); await t.at('load');
  await k.press('F6'); await expect(t.tour('right:instruments')).toBeFocused(); await k.press('Enter'); await expect(page.getByTestId('guide-way')).toBeHidden(); await expect(page.getByTestId('inst-chip.pico')).toBeVisible(); await expect(t.guide).toHaveAttribute('data-target', 'inst-chip.pico'); await k.press('F6'); await k.press('F6'); await expect(page.getByTestId('inst-chip.pico')).toBeFocused(); await k.press('Enter'); await next('key');
  await k.press('F6'); await expect(t.tour('kb:typing')).toBeFocused(); await k.press('Enter'); await expect(t.tour('kb:typing')).toHaveAttribute('aria-pressed', 'true'); await k.press('z', { delay: 150 }); await next('roll');
  await k.press('F6'); await expect(t.tour('lower:piano')).toBeFocused(); await k.press('Enter'); await next('note'); await k.press('F6'); await expect(page.getByTestId('piano-roll')).toBeFocused();
  // 「演奏」がオンの間のNは演奏なので、ノートは増えない。Insertか、オフにしてNで置く
  await k.press('n'); await t.notPassed(); await k.press('F6'); await k.press('F6'); await page.evaluate(() => document.querySelector<HTMLElement>('[data-tour="kb:typing"]')!.focus()); await k.press('Enter'); await expect(t.tour('kb:typing')).toHaveAttribute('aria-pressed', 'false'); await k.press('F6'); await k.press('F6'); await expect(page.getByTestId('piano-roll')).toBeFocused(); await k.press('n'); await next('loop');
  await k.press('F6'); await expect(t.tour('tp:loop')).toBeFocused(); await k.press('Enter'); await next('play'); await k.press('F6'); await expect(t.tour('tp:play')).toBeFocused(); await k.press('Enter'); await next('stop'); await k.press('F6'); await expect(t.tour('tp:stop')).toBeFocused(); await k.press('Enter'); await next(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了');
  await k.press('F6'); await expect(page.getByRole('button', { name: /次のおすすめ/ })).toBeFocused(); await k.press('Escape'); await expect(page).toHaveTitle(/^E2E/);
});

test('進捗のリセットは、この練習だけを消す', async ({ t }) => {
  const { page } = t, dels: string[] = [], other = (await t.api('POST', '/tutorial/projects', { lesson: '01', version: 1 })).id;
  try {
    await t.start('01'); await doing(t).start(); const r = await t.run(), own = await t.api('GET', `/projects/${t.pid}`); page.on('request', q => { if (q.method() === 'DELETE') dels.push(new URL(q.url()).pathname); }); await lessons(t); await page.getByRole('button', { name: '進捗のリセット…' }).click(); await expect(page.getByRole('dialog')).toContainText('自分の曲と素材は残ります'); await page.getByRole('button', { name: '消す', exact: true }).click();
    await expect(page.getByText('練習の記録と練習プロジェクトを消しました')).toBeVisible({ timeout: 20000 }); await expect(page).toHaveTitle(/^E2E/); expect(await gone(t, r.projectId)).toBe(true); expect(await gone(t, other)).toBe(false); expect(await t.api('GET', `/projects/${t.pid}`)).toEqual(own); expect(dels).toEqual([`/api/v1/projects/${r.projectId}`]);
    const s = await t.saved(); expect(s).toMatchObject({ seen: true, active: null, runs: {}, results: {}, demo: null }); await lessons(t); await expect(page.getByTestId('lesson-01')).toContainText('まだ'); await page.keyboard.press('Escape'); await page.reload(); await expect(page.getByTestId('position')).toBeVisible(); await expect(page.getByTestId('welcome')).toBeHidden();
  } finally { await page.request.delete('/api/v1/projects/' + other); }
});

test('英語表示では、案内の枠組みも英語になる', async ({ t }) => {
  const { page } = t; await t.open(); await t.tour('menu:help').click(); await page.getByRole('menuitem', { name: 'English' }).click(); await t.tour('menu:help').click(); await page.getByRole('menuitem', { name: 'Tutorials…' }).click(); await expect(page.getByRole('dialog', { name: 'Tutorial' })).toContainText('Lesson text is in Japanese'); await page.getByTestId('lesson-01').getByRole('button', { name: 'Start' }).click(); await t.at('start'); await page.getByTestId('guide-next').click(); await t.at('load');
  for (const n of ['Back', 'Hint', 'Why?', 'Show me', 'Next', 'Skip', 'Pause', 'No sound', 'Redo…']) await expect(t.guide.getByRole('button', { name: n, exact: true }).first()).toBeVisible(); await expect(page.getByTestId('guide-way')).toContainText('tab in the right panel'); await expect(page.getByTestId('guide-status')).toContainText('Waiting for you'); await shot(page, 'core-en');
  await page.keyboard.press('Escape'); await expect(page.getByText('Paused. Resume from Help')).toBeVisible();
});
