import { expect, shot, test, type Tour } from './tutorial-util.ts';

test.setTimeout(170000); test.use({ actionTimeout: 15000 });
const status = (t: Tour) => t.page.getByTestId('guide-status');
const start = async (t: Tour) => { await t.start('12'); await t.at('play'); return (await t.run()).refs as Record<string, string>; };
/** 欄の中の、位置(tick)と値に当たる画面の場所。横の拡大率は初期値(1小節115.2px)、値の幅は画面と同じ(音量 -60〜12、パン -1〜1) */
const spot = async (t: Tour, id: string, key: 'volume' | 'pan', tick: number, value: number) => { const b = (await t.tour('auto-lane:' + id).boundingBox())!, [lo, hi] = key === 'volume' ? [-60, 12] : [-1, 1]; return { x: b.x + tick * .03 + (tick ? 0 : 2), y: b.y + 4 + (hi - value) / (hi - lo) * 48 }; };
const curve = async (t: Tour, id: string, key: string): Promise<{ tick: number; value: number }[]> => (await t.doc()).tracks[id].automation[key] ?? [];
/** 点の数が変わるまで待ってから返す。保存は、押した後に届く */
const count = (t: Tour, id: string, key: string, n: number) => expect.poll(async () => (await curve(t, id, key)).length).toBe(n);
const click = async (t: Tour, id: string, key: 'volume' | 'pan', tick: number, value: number) => { const p = await spot(t, id, key, tick, value); await t.page.mouse.click(p.x, p.y); };
const drag = async (t: Tour, id: string, key: 'volume' | 'pan', a: [number, number], b: [number, number]) => { const p = await spot(t, id, key, ...a), q = await spot(t, id, key, ...b); await t.page.mouse.move(p.x, p.y); await t.page.mouse.down(); await t.page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 4 }); await t.page.mouse.move(q.x, q.y, { steps: 4 }); await t.page.mouse.up(); };
const autoButton = (t: Tour, id: string) => t.tour('auto:' + id), target = (t: Tour, id: string) => t.tour('auto-target:' + id);
/** 先頭から、達成の表示が出るまで再生する */
const listen = async (t: Tour) => { await t.page.getByRole('button', { name: '先頭に戻る' }).click(); await t.tour('tp:play').click(); await expect(status(t)).toContainText('✓', { timeout: 20000 }); await t.tour('tp:stop').click(); };
/** 案内カードが、光っている枠に重なっていない */
const clear = async (t: Tour) => { await expect(async () => { const a = (await t.guide.boundingBox())!, b = (await t.page.getByTestId('guide-frame').boundingBox())!; expect(Math.min(a.x + a.width, b.x + b.width - 3) - Math.max(a.x, b.x + 3) > 0 && Math.min(a.y + a.height, b.y + b.height - 3) - Math.max(a.y, b.y + 3) > 0).toBe(false); }).toPass({ timeout: 5000 }); };

test('チュートリアル12 自分の操作で完了し、違う場所の点では合格しない', async ({ t }) => {
  const { page } = t, before = await t.api('GET', `/projects/${t.pid}`), r = await start(t);
  await t.notPassed(); await t.tour('tp:play').click(); await t.pass('open'); await t.tour('tp:stop').click(); await clear(t); await shot(page, '12-open');
  // 別のトラックの欄を開いても合格しない
  await t.notPassed(); await autoButton(t, r.drums).click(); await expect(status(t)).toContainText('「ドラム」の欄が開きました'); await t.notPassed(); await autoButton(t, r.drums).click();
  await autoButton(t, r.chords).click(); await expect(target(t, r.chords)).toHaveValue('volume'); await t.pass('point'); await clear(t); await shot(page, '12-point');
  // 場所が違う点は、理由が出る。ドラッグで直せる
  await t.notPassed(); await click(t, r.chords, 'volume', 3840, -12); await count(t, r.chords, 'volume', 1); await expect(status(t)).toContainText('3小節目の頭まで'); await t.notPassed();
  await drag(t, r.chords, 'volume', [3840, -12], [7680, -12]); await expect(status(t)).toContainText('✓'); const one = await curve(t, r.chords, 'volume'); expect(one).toHaveLength(1); expect(one[0].tick).toBe(7680); expect(Math.abs(one[0].value + 12)).toBeLessThan(3); await t.pass('fade');
  await t.notPassed(); await click(t, r.chords, 'volume', 0, -58); await count(t, r.chords, 'volume', 2); await expect(status(t)).toContainText('だんだん大きくなる線です'); expect((await curve(t, r.chords, 'volume'))[0].tick).toBe(0); await shot(page, '12-fade'); await t.pass('listen');
  // 線を作っただけ、3小節目からの再生だけでは合格しない
  await t.notPassed(); await listen(t); await expect(status(t)).toContainText('3小節目で大きく鳴りました'); await shot(page, '12-listen'); await t.pass('target');
  // 欄は閉じるが、線は残る。開いただけ(音量のまま)では合格しない
  await expect(t.tour('auto-lane:' + r.chords)).toHaveCount(0); expect(await curve(t, r.chords, 'volume')).toHaveLength(2); await clear(t); await autoButton(t, r.piko).click(); await expect(status(t)).toContainText('「パン」に変えましょう'); await t.notPassed(); await target(t, r.piko).selectOption('pan'); await t.pass('sweep'); await clear(t);
  await t.notPassed(); await click(t, r.piko, 'pan', 0, -.9); await count(t, r.piko, 'pan', 1); await expect(status(t)).toContainText('次は、3小節目'); await click(t, r.piko, 'pan', 7680, .9); await count(t, r.piko, 'pan', 2); await expect(status(t)).toContainText('先頭から再生して'); await t.notPassed(); await shot(page, '12-sweep');
  await listen(t); await expect(status(t)).toContainText('左から右へ動いて鳴りました'); await t.pass('move');
  // 離れた所を押して点を増やしても合格しない
  await t.notPassed(); await click(t, r.piko, 'pan', 11520, 0); await count(t, r.piko, 'pan', 3); await expect(status(t)).toContainText('点が増えました'); await page.keyboard.press('Control+z'); await count(t, r.piko, 'pan', 2); await t.notPassed();
  await drag(t, r.piko, 'pan', [7680, .9], [3840, .9]); await expect(status(t)).toContainText('点が動きました'); expect((await curve(t, r.piko, 'pan')).map(p => p.tick)).toEqual([0, 3840]); await shot(page, '12-move'); await t.pass('remove');
  await t.notPassed(); await page.keyboard.down('Alt'); await click(t, r.piko, 'pan', 3840, .9); await page.keyboard.up('Alt'); await count(t, r.piko, 'pan', 1); await expect(status(t)).toContainText('2個から1個'); await t.pass('all');
  await t.notPassed(); await listen(t); await expect(status(t)).toContainText('クリップなし'); await shot(page, '12-all'); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); expect((await t.saved()).results['12'].notes).toEqual([]); await expect(page.getByRole('button', { name: /次のおすすめ/ })).toContainText('11 WAVで書き出す'); await shot(page, '12-done');
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page.getByTestId('guide-done')).toBeHidden(); await expect(page).toHaveTitle(/E2E/); const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision);
});

test('チュートリアル12 カードのボタンだけでも進め、再読込の後も欄を開き直す', async ({ t }) => {
  const { page } = t, r = await start(t), press = (name: string) => t.guide.getByRole('button', { name, exact: true }).click();
  await t.tour('tp:play').click(); await t.pass('open'); await t.tour('tp:stop').click(); await autoButton(t, r.chords).click(); await t.pass('point'); await press('クリックせずに点を置く'); await t.pass('fade');
  await page.reload(); await expect(page.getByTestId('guide-resume')).toBeVisible(); await page.getByRole('button', { name: '続きから再開' }).click(); await t.at('fade'); await expect(target(t, r.chords)).toHaveValue('volume'); await t.notPassed();
  await press('クリックせずに点を置く'); await t.pass('listen'); await listen(t); await t.pass('target'); await autoButton(t, r.piko).click(); await target(t, r.piko).selectOption('pan'); await t.pass('sweep'); await press('クリックせずに点を置く'); await listen(t); await t.pass('move'); await press('ドラッグせずに点を動かす'); await t.pass('remove'); await press('クリックせずに点を消す'); await t.pass('all'); await listen(t); await t.pass();
  await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了');
});

test('チュートリアル12 お手本は練習の内容を変えず、見学だけで最後まで進める', async ({ t }) => {
  const { page } = t, r = await start(t), steps = ['play', 'open', 'point', 'fade', 'listen', 'target', 'sweep', 'move', 'remove', 'all'];
  for (const id of steps) {
    await t.at(id); const a = await t.doc(); await t.guide.getByRole('button', { name: 'お手本', exact: true }).click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 40000 }); expect(await t.doc()).toEqual(a);
    await page.getByRole('button', { name: '見学として次へ' }).click();
  }
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ', { timeout: 20000 }); const o = (await t.saved()).results['12']; expect(o.status).toBe('assisted'); expect(o.notes).toHaveLength(steps.length);
  expect(await curve(t, r.chords, 'volume')).toEqual([{ tick: 0, value: -60 }, { tick: 7680, value: -12 }]); expect(await curve(t, r.piko, 'pan')).toEqual([{ tick: 0, value: -.9 }]);
});
