import type { Page } from '@playwright/test';
import { expect, shot, test as base, type Tour } from './tutorial-util.ts';

/** 録音した素材は、曲を消した後(tの後始末の後)に、このテストが作ったIDだけを消す */
const test = base.extend<{ takes: string[] }>({
  takes: [async ({ page }, use) => {
    const ids: string[] = []; page.on('response', async r => { if (r.request().method() === 'POST' && /\/recordings\/[^/]+\/finish$/.test(r.url()) && r.ok()) try { ids.push((await r.json()).id); } catch { /* 画面が閉じた後の応答 */ } });
    await use(ids); for (const id of ids) expect((await page.request.fetch('/api/v1/media/' + id, { method: 'DELETE' })).status()).toBeLessThan(300);
  }, { auto: true }],
});
test.setTimeout(120000);
/** getUserMediaの呼び出しを数える。denyなら許可しなかった時と同じ失敗にする */
const mic = (page: Page, deny = false) => page.addInitScript(d => { const m = navigator.mediaDevices; if (!m) return; const f = m.getUserMedia.bind(m); (window as any).micAsked = 0; m.getUserMedia = c => { (window as any).micAsked++; return d ? Promise.reject(new DOMException('Permission denied', 'NotAllowedError')) : f(c); }; }, deny);
const asked = (page: Page) => page.evaluate(() => (window as any).micAsked as number);
const B = (t: Tour, name: string) => t.guide.getByRole('button', { name, exact: true });
const clipOf = async (t: Tour) => (await t.doc()).clips[(await t.run()).vars.clip];
/** 波形の a〜b(割合)をドラッグで選んで「トリム」を押す */
const trim = async (t: Tour, a: number, b: number) => { const w = (await t.tour('audio:wave').boundingBox())!, y = w.y + w.height * .6; await t.page.mouse.move(w.x + w.width * a, y); await t.page.mouse.down(); await t.page.mouse.move(w.x + w.width * (a + b) / 2, y, { steps: 4 }); await t.page.mouse.move(w.x + w.width * b, y, { steps: 4 }); await t.page.mouse.up(); await t.tour('audio:trim').click(); };
const fade = async (t: Tour, k: string, ms: string) => { const n = t.tour('audio:' + k).locator('input'); await n.click(); await n.fill(ms); await n.press('Enter'); };
/** 案内カードが、操作する場所に重なっていない */
const clear = async (t: Tour, ...ids: string[]) => { const g = (await t.guide.boundingBox())!; for (const i of ids) { const b = (await t.tour(i).first().boundingBox())!; expect(g.x + g.width <= b.x || b.x + b.width <= g.x || g.y + g.height <= b.y || b.y + b.height <= g.y, `案内が ${i} に重なっている`).toBe(true); } };
const untouched = async (t: Tour, before: any) => { const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision); };

test('チュートリアル02 疑似マイクで録音し、切って、フェードを付けて再生する', async ({ t, takes }) => {
  const { page } = t; await mic(page); const before = await t.api('GET', `/projects/${t.pid}`); await t.start('02'); await t.at('mic'); const r = await t.run(), tr = r.refs.track;
  // 許可は「マイクを使う」を押すまで求めない。モニターはオフ
  await expect(B(t, 'マイクを使う')).toBeVisible(); await t.notPassed(); expect(await asked(page)).toBe(0); expect((await t.doc()).tracks[tr].monitor).toBe(false); await expect(page.getByRole('button', { name: 'モニター', exact: true }).first()).toHaveAttribute('aria-pressed', 'false'); await shot(page, '02-mic');
  await B(t, 'マイクを使う').click(); await expect(page.getByTestId('guide-status')).toContainText('使うマイク: Fake'); expect(await asked(page)).toBe(1); await clear(t, 'insp:input'); await t.pass('arm');
  // 別のトラックの録音待機では合格にしない
  const o = (await t.api('POST', `/projects/${r.projectId}/commands`, { commands: [{ type: 'create_track', parameters: { type: 'audio', name: '別の録音' } }] })).results[0].track_id, R = t.tour(`track:${o}`).getByRole('button', { name: '録音待機' });
  await R.click(); await expect(page.getByTestId('guide-status')).toContainText('「別の録音」が録音待機'); await t.notPassed(); await R.click(); await expect.poll(async () => (await t.doc()).tracks[o].record_arm).toBe(false); await t.tour(`track:${tr}`).click({ position: { x: 60, y: 12 } });
  await shot(page, '02-arm'); await clear(t, 'insp:arm', `track:${tr}`); await t.tour('insp:arm').getByRole('button', { name: '録音待機' }).click(); await t.pass('rec');
  await t.notPassed(); await shot(page, '02-rec'); await t.tour('tp:record').click(); await expect(page.getByTestId('guide-status')).toContainText('録音しています', { timeout: 10000 }); await t.pass('recstop'); await t.notPassed();
  await page.waitForTimeout(2500); await shot(page, '02-recstop'); await t.tour('tp:record').click(); await t.pass('editor');
  expect(takes).toHaveLength(1); const k0 = await clipOf(t), m0 = await t.api('GET', `/media/${takes[0]}`); expect(k0.media_id).toBe(takes[0]); expect(k0.track_id).toBe(tr); expect(m0.kind).toBe('recording'); expect(m0.frames).toBeGreaterThan(48000 * 2); expect((await t.doc()).tracks[tr].monitor).toBe(false);
  await t.notPassed(); await t.tour('lower:audio').click(); await t.pass('trim');
  // 片側だけでは合格にしない
  await shot(page, '02-trim'); await clear(t, 'audio:wave', 'audio:trim'); await trim(t, .2, .9999); await expect(page.getByTestId('guide-status')).toContainText('後ろ側も'); await t.notPassed(); await trim(t, .0001, .75); await expect(page.getByTestId('guide-status')).toContainText('元の素材は残っています'); await t.pass('fadein');
  await t.notPassed(); await shot(page, '02-fadein'); await clear(t, 'audio:fade_in', 'audio:wave'); await fade(t, 'fade_in', '20'); await t.pass('fadeout'); await t.notPassed(); await fade(t, 'fade_out', '80'); await shot(page, '02-fadeout'); await t.pass('listen');
  const k = await clipOf(t); expect([k.fade_in, k.fade_out]).toEqual([960, 3840]); expect(k.media_id).toBe(k0.media_id); expect(k.offset).toBeGreaterThan(k0.offset); expect(k.offset + k.length).toBeLessThan(k0.offset + k0.length); expect((await t.api('GET', `/media/${takes[0]}`)).frames).toBe(m0.frames);
  // 途中で止めると合格にしない
  await page.keyboard.press('Enter'); await t.tour('tp:play').click(); await expect(page.getByTestId('guide-status')).toContainText('% 再生'); await t.tour('tp:stop').click(); await t.notPassed(); await shot(page, '02-listen');
  await page.keyboard.press('Enter'); await t.tour('tp:play').click(); await t.pass(); await expect(page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); expect((await t.saved()).results['02'].notes).toEqual([]); await shot(page, '02-done');
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page).toHaveTitle(/E2E/); await untouched(t, before);
});

test('チュートリアル02 案内より先に録音を止めても、録音し直さずに進める', async ({ t, takes }) => {
  const { page } = t; await mic(page); await t.start('02'); await B(t, 'マイクを使う').click(); await t.pass('arm'); await t.tour('insp:arm').getByRole('button', { name: '録音待機' }).click(); await t.pass('rec');
  // 素材を並べただけでは、録音したことにしない
  const r = await t.run(), take = (await t.api('GET', '/tutorial/materials')).materials.take; await t.api('POST', `/projects/${r.projectId}/commands`, { commands: [{ type: 'create_audio_clip', parameters: { track_id: r.refs.track, media_id: take.media_id, start: 30720 } }] }); await t.notPassed();
  await t.tour('tp:record').click(); await expect(page.getByTestId('guide-status')).toContainText('録音しています', { timeout: 10000 }); await page.waitForTimeout(1200); await page.keyboard.press('Space'); await expect(page.getByTestId('guide-status')).toContainText('録音できました'); await t.pass('recstop'); await t.pass('editor'); expect((await clipOf(t)).media_id).toBe(takes[0]);
});

test('チュートリアル02 マイクを断っても、練習素材で最後まで進み「録音は未実施」が残る', async ({ t, takes }) => {
  const { page } = t; await mic(page, true); await t.start('02'); expect(await asked(page)).toBe(0); await B(t, 'マイクを使う').click(); await expect(page.getByTestId('guide-status')).toContainText('許可されませんでした'); expect(await asked(page)).toBe(1); await t.notPassed(); await shot(page, '02-denied');
  await B(t, '練習素材で続ける').click(); await t.pass('take'); const r = await t.run(), M = (await t.api('GET', '/tutorial/materials')).materials;
  // 別の素材を置いても合格にしない
  await t.api('POST', `/projects/${r.projectId}/commands`, { commands: [{ type: 'create_audio_clip', parameters: { track_id: r.refs.track, media_id: M.tone.media_id, start: 0 } }] }); await expect(page.getByTestId('guide-status')).toContainText('別の素材'); await t.notPassed(); await shot(page, '02-take');
  await B(t, '練習素材を置く').click(); await t.pass('editor'); const k0 = await clipOf(t); expect(k0.media_id).toBe(M.take.media_id); expect(Object.values((await t.doc()).clips).filter((x: any) => x.track_id === r.refs.track)).toHaveLength(1);
  await t.pass('trim'); await shot(page, '02-trim-take');
  // お手本は複製で行い、練習プロジェクトは変わらない
  for (const s of ['trim', 'fadein', 'fadeout'] as const) {
    const d = await t.doc(); await B(t, 'お手本').click(); await expect(page.getByTestId('guide-demo')).toContainText('実演が終わりました', { timeout: 20000 }); if (s === 'trim') await shot(page, '02-demo'); await page.getByRole('button', { name: '元に戻って自分でやる' }).click(); await t.at(s); expect(await t.doc()).toEqual(d); await t.notPassed();
    if (s === 'trim') { await trim(t, .14, .88); await t.pass('fadein'); } else if (s === 'fadein') { await fade(t, 'fade_in', '20'); await t.pass('fadeout'); } else { await fade(t, 'fade_out', '80'); await t.pass('listen'); }
  }
  await t.tour('tp:play').click(); await t.pass(); await expect(page.getByTestId('guide-done')).toContainText('マイクでの録音は未実施です'); await expect(page.getByTestId('done-status')).not.toContainText('すべて自分の操作で完了'); const o = (await t.saved()).results['02']; expect(o.status).toBe('assisted'); expect(o.notes).toEqual(['マイクでの録音は未実施です(練習素材で編集しました)']); await shot(page, '02-done-denied');
  expect((await clipOf(t)).media_id).toBe(k0.media_id); expect((await t.api('GET', `/media/${k0.media_id}`)).frames).toBe(M.take.frames); expect(await asked(page)).toBe(1); expect(takes).toHaveLength(0);
});

test('チュートリアル02 録音の途中でスキップすると、練習素材の手順へ移り、スキップだけで最後まで行ける', async ({ t, takes }) => {
  const { page } = t; await mic(page); const before = await t.api('GET', `/projects/${t.pid}`); await t.start('02'); await B(t, 'マイクを使う').click(); await t.pass('arm'); await B(t, 'スキップ').click(); await t.at('rec'); expect((await t.doc()).tracks[(await t.run()).refs.track].record_arm).toBe(true);
  await t.tour('tp:record').click(); await t.pass('recstop'); await page.waitForTimeout(800); await B(t, 'スキップ').click(); await t.at('take'); await t.notPassed(); expect(takes).toHaveLength(1);
  const take = (await t.api('GET', '/tutorial/materials')).materials.take.media_id; for (const s of ['editor', 'trim', 'fadein', 'fadeout', 'listen']) { await B(t, 'スキップ').click(); await t.at(s); } const cs = Object.values((await t.doc()).clips) as any[]; expect(cs.map(c => c.media_id)).toEqual([take]); expect([cs[0].fade_in, cs[0].fade_out]).toEqual([960, 3840]); expect(cs[0].start).toBe(1920); /* 切っても音の位置は動かない */
  await B(t, 'スキップ').click(); await expect(page.getByTestId('done-status')).toContainText('見学・スキップ・未実施'); expect((await t.saved()).results['02'].notes).toContain('マイクでの録音は未実施です(練習素材で編集しました)');
  await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page).toHaveTitle(/E2E/); await untouched(t, before);
});

test('チュートリアル02 最初からスキップだけなら、マイクの許可を一度も求めない', async ({ t, takes }) => {
  const { page } = t; await mic(page); await t.start('02'); for (const s of ['take', 'editor', 'trim', 'fadein', 'fadeout', 'listen']) { await B(t, 'スキップ').click(); await t.at(s); } await B(t, 'スキップ').click();
  await expect(page.getByTestId('done-status')).toContainText('見学・スキップ・未実施'); expect((await t.saved()).results['02'].notes).toContain('マイクでの録音は未実施です(練習素材で編集しました)'); expect(await asked(page)).toBe(0); expect(takes).toHaveLength(0);
});
