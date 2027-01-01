import type { Page } from '@playwright/test';
import { expect, shot, test as base, type Tour } from './tutorial-util.ts';

/** 録音と、歌から作った素材は、曲を消した後(tの後始末の後)に、このテストが作ったIDだけを消す */
const test = base.extend<{ made: Set<string> }>({
  made: [async ({ page }, use) => {
    const ids = new Set<string>(), jobs: Promise<unknown>[] = [];
    page.on('response', r => { if (!r.ok()) return; if (r.request().method() === 'POST' && /\/recordings\/[^/]+\/finish$/.test(r.url())) jobs.push(r.json().then(x => ids.add(x.id)).catch(() => {})); if (/\/api\/v1\/jobs\//.test(r.url())) jobs.push(r.json().then(x => x.kind === 'vocal-render' && x.result?.media_id && ids.add(x.result.media_id)).catch(() => {})); });
    await use(ids); await Promise.all(jobs); for (const id of ids) expect((await page.request.fetch('/api/v1/media/' + id, { method: 'DELETE' })).status()).toBeLessThan(300);
  }, { auto: true }],
});
test.setTimeout(240000);

/** マイクの代わり。window.__sing が真の間だけ、声に近い音を出す */
const mic = (page: Page, deny = false) => page.addInitScript(no => {
  const m = navigator.mediaDevices; if (!m) return; const w = window as any; w.micAsked = 0; w.__sing = false;
  m.getUserMedia = async () => { w.micAsked++; if (no) throw new DOMException('Permission denied', 'NotAllowedError'); const c = new AudioContext({ sampleRate: 48000 }), out = c.createMediaStreamDestination(), g = c.createGain(); g.gain.value = 0; for (const [k, v] of [[1, .2], [2, .1], [3, .05]]) { const o = c.createOscillator(), a = c.createGain(); o.frequency.value = 220 * k; a.gain.value = v; o.connect(a).connect(g); o.start(); } g.connect(out); setInterval(() => { g.gain.value = w.__sing ? 1 : 0; }, 20); await c.resume(); return out.stream; };
}, deny);
const sing = (page: Page, on: boolean) => page.evaluate(v => { (window as any).__sing = v; }, on), asked = (page: Page) => page.evaluate(() => (window as any).micAsked as number);
const B = (t: Tour, name: string) => t.guide.getByRole('button', { name, exact: true });
const status = (t: Tour) => t.page.getByTestId('guide-status');
const track = async (t: Tour) => (await t.doc()).tracks[(await t.run()).refs.track], fxs = async (t: Tour) => Object.values((await track(t)).effects as Record<string, any>).sort((a, b) => a.order - b.order);
/** 案内のとおりに、ボーカルの中のパネルのタブを自分で押して開く */
const panel = async (t: Tour, id: string) => { if (await t.page.getByTestId('vocal-editor').count() === 0) await t.tour('lower:vocal').click(); await t.tour('vocal-panel-' + id).click(); await expect(t.page.getByTestId('guide-way')).toBeHidden(); };
/** 欄の中のボタン */
const btn = async (t: Tour, box: string, name: string) => { const b = t.tour(box).getByRole('button', { name, exact: true }); await b.scrollIntoViewIfNeeded(); await b.click(); };
/** つまみの下の数字を押して、値を入れる */
const dial = async (t: Tour, box: string, name: string, v: string) => { const k = t.tour(box).getByRole('slider', { name, exact: true }).first().locator('xpath=..'); await k.scrollIntoViewIfNeeded(); await k.getByRole('button').click(); const i = k.locator('input'); await i.fill(v); await i.press('Enter'); };
const choose = (t: Tour, box: string, name: string) => t.tour(box).locator('label').filter({ has: t.page.getByText(name, { exact: true }) }).locator('select').first();
/** 先頭から再生する。達成の表示まで鳴らして、止める */
const play = async (t: Tour) => { await t.tour('tp:stop').click(); await t.page.keyboard.press('Enter'); await t.tour('tp:play').click(); };
const heard = async (t: Tour) => { await play(t); await expect(status(t)).toContainText('✓', { timeout: 30000 }); await t.tour('tp:stop').click(); };
/** 2つの音を、それぞれ必要な長さだけ聴く。片方だけでは合格にしない。聴き比べても曲は変わらない */
const compare = async (t: Tour) => {
  const d = await t.doc(); await t.notPassed(); await play(t); await expect(t.page.getByTestId('ab-A')).toContainText('dB', { timeout: 15000 }); await expect(status(t)).toContainText('○');
  await t.tour('tp:stop').click(); await t.page.getByTestId('ab-B').click(); await play(t); await expect(t.page.getByTestId('ab-B')).toContainText('dB', { timeout: 15000 }); await expect(status(t)).toContainText('✓'); await t.tour('tp:stop').click(); expect(await t.doc()).toEqual(d);
};
/** 出典は、どの手順でも、たたんでいる間も見えている */
const credit = async (t: Tour) => { const c = t.page.getByTestId('guide-credit'); await expect(c).toBeVisible(); await expect(c).toContainText('VocalSet'); await expect(c).toContainText('CC BY 4.0'); };
const finish = async (t: Tour, lesson: string, before: any, self = true) => {
  await expect(t.page.getByTestId('guide-done')).toBeVisible({ timeout: 20000 }); await credit(t); if (self) await expect(t.page.getByTestId('done-status')).toContainText('すべて自分の操作で完了'); const o = (await t.saved()).results[lesson]; await shot(t.page, lesson + '-done');
  await t.page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(t.page).toHaveTitle(/E2E/); const after = await t.api('GET', `/projects/${t.pid}`); expect(after.document).toEqual(before.document); expect(after.revision).toBe(before.revision); return o;
};
const own = (t: Tour) => t.api('GET', `/projects/${t.pid}`);
const vocalMode = async (t: Tour) => { await t.notPassed(); await t.page.locator('aside').getByRole('radio', { name: 'ボーカル', exact: true }).click(); await t.pass('mic'); };

test('チュートリアル13 マイクで、大きさを合わせて、伴奏と一緒に録って聴く', async ({ t, made }) => {
  const { page } = t; await mic(page); const before = await own(t); await t.start('13'); await t.at('mode'); await credit(t); await vocalMode(t);
  // 許可は「マイクを使う」を押すまで求めない。声の返しは切
  await panel(t, 'record'); await t.notPassed(); expect(await asked(page)).toBe(0); expect((await track(t)).monitor).toBe(false); await expect(t.tour('vocal-monitor').getByRole('radio', { name: '切' })).toHaveAttribute('aria-checked', 'true'); await shot(page, '13-mic');
  await B(t, 'マイクを使う').click(); await expect(status(t)).toContainText('使うマイク'); await t.pass('level');
  // 声を出さないと合格にしない
  await t.notPassed(); await t.tour('vocal-check').click(); await expect(status(t)).toContainText('もう一度マイクチェック', { timeout: 15000 }); await t.notPassed();
  await t.tour('vocal-check').click(); await expect(t.tour('vocal-mic')).toContainText('②', { timeout: 10000 }); await sing(page, true); await expect(status(t)).toContainText('ちょうどよい大きさ', { timeout: 15000 }); await sing(page, false); await t.pass('rec');
  await t.notPassed(); await sing(page, true); await t.tour('vocal-rec').click(); await expect(status(t)).toContainText('録音しています', { timeout: 15000 }); await t.pass('recstop'); await t.notPassed(); await page.waitForTimeout(3000); await shot(page, '13-rec'); await t.tour('vocal-rec').click(); await t.pass('listen');
  const r = await t.run(), k = (await t.doc()).clips[r.vars.clip]; expect([...made]).toContain(k.media_id); expect(k.track_id).toBe(r.refs.track); expect((await track(t)).monitor).toBe(false);
  await t.notPassed(); await heard(t); await t.pass(); const o = await finish(t, '13', before); expect(o.notes).toEqual([]);
});

test('チュートリアル13 マイクを断っても、練習用の歌で最後まで進み「録音は未実施」が残る', async ({ t, made }) => {
  const { page } = t; await mic(page, true); const before = await own(t); await t.start('13'); await vocalMode(t); await B(t, 'マイクを使う').click(); await expect(status(t)).toContainText('許可されませんでした'); await t.notPassed();
  await B(t, '練習用の歌で続ける').click(); await t.pass('take'); await t.notPassed(); await B(t, '練習用の歌を置く').click(); await t.pass('listen');
  const m = (await t.api('GET', '/tutorial/materials')).materials.voice_female, r = await t.run(), d = await t.doc(); expect(d.clips[r.vars.clip]).toMatchObject({ media_id: m.media_id, start: 0, offset: m.first_beat }); expect(d.tempo_map[0].bpm).toBe(m.bpm);
  await heard(t); await t.pass(); const o = await finish(t, '13', before, false); expect(o.status).toBe('assisted'); expect(o.notes).toEqual(['マイクでの録音は未実施です(練習用の歌で続けました)']); expect(made.size).toBe(0);
});

test('チュートリアル14 音程の線を見て、キーと速さを変え、自然な声と機械的な声を比べる', async ({ t }) => {
  const { page } = t, before = await own(t); await t.start('14'); await t.at('curve'); await credit(t); await panel(t, 'pitch'); const an = t.tour('vocal-analyze'), ed = page.getByTestId('pitch-editor'); await expect(an.or(ed).first()).toBeVisible({ timeout: 20000 }); if (await an.isVisible()) { await t.notPassed(); await an.click(); } await expect(ed).toBeVisible({ timeout: 90000 }); await shot(page, '14-curve'); await t.pass('read');
  await t.notPassed(); await ed.focus(); await page.keyboard.press('Control+ArrowRight'); await expect(page.getByTestId('pitch-note')).toContainText('1音を選択'); await t.pass('natural');
  await panel(t, 'tune'); await t.notPassed(); await btn(t, 'vocal-tune', '自然に'); await t.pass('key');
  // キーだけでは合格にしない
  await expect(status(t)).toContainText('F#'); await choose(t, 'vocal-tune', 'キー').selectOption('C'); await choose(t, 'vocal-tune', 'スケール').selectOption('minor'); await expect(status(t)).toContainText('「スケール」を メジャー'); await t.notPassed(); await choose(t, 'vocal-tune', 'スケール').selectOption('major'); await t.pass('listen'); await t.notPassed(); await heard(t); await t.pass('speed');
  // 値を変えただけでは合格にせず、聴いて初めて合格にする
  await panel(t, 'tune'); await t.notPassed(); await dial(t, 'vocal-tune', 'リチューン速度', '10'); await expect(status(t)).toContainText('再生して'); await t.notPassed(); await heard(t); await t.pass('hard');
  await btn(t, 'vocal-tune', 'ケロケロ'); await t.pass('compare'); expect((await fxs(t))[0].params).toMatchObject({ mode: 'hard', speed: 0, key: 'C' }); await compare(t); await t.pass(); await finish(t, '14', before);
});

test('チュートリアル15 高さと声の太さを別々に動かし、かわいい声・低い声・ロボットを作る', async ({ t }) => {
  const { page } = t, before = await own(t); await t.start('15'); await t.at('pitch'); await credit(t); await panel(t, 'character'); await t.notPassed(); await btn(t, 'vocal-character', '元の声'); await expect(status(t)).toContainText('ピッチ'); await dial(t, 'vocal-character', 'ピッチ', '4'); await expect(status(t)).toContainText('再生して'); await heard(t); await t.pass('formant');
  // 高さも変わっている間は合格にしない
  await panel(t, 'character'); await dial(t, 'vocal-character', 'フォルマント', '-4'); await expect(status(t)).toContainText('ピッチ'); await t.notPassed(); await btn(t, 'vocal-character', '元の声'); await dial(t, 'vocal-character', 'フォルマント', '-4'); await heard(t); await t.pass('cute');
  await t.notPassed(); await btn(t, 'vocal-character', 'かわいい'); await heard(t); await t.pass('deep'); await t.notPassed(); await btn(t, 'vocal-character', '低く太い'); await heard(t); await t.pass('robot');
  await t.notPassed(); await dial(t, 'vocal-knob-robot', 'ロボット', '80'); await heard(t); await shot(page, '15-robot'); await t.pass('compare'); expect((await fxs(t)).map(e => e.type)).toEqual(['voice', 'vocoder']); await compare(t); await t.pass(); await finish(t, '15', before);
});

test('チュートリアル16 補正・声質・歪み・ビット・コンプ・リミッターを重ね、割れずに仕上げる', async ({ t }) => {
  const { page } = t, before = await own(t); await t.start('16'); await t.at('tune'); await credit(t); await panel(t, 'tune'); await t.notPassed(); await btn(t, 'vocal-tune', 'ケロケロ'); await t.pass('formant');
  await panel(t, 'character'); await btn(t, 'vocal-character', 'かわいい'); await heard(t); await t.pass('dist'); await dial(t, 'vocal-knob-distortion', '歪み', '20'); await expect(status(t)).toContainText('もっと上げましょう'); await t.notPassed(); await dial(t, 'vocal-knob-distortion', '歪み', '50'); await heard(t); await t.pass('crush');
  await dial(t, 'vocal-distortion', 'ビット', '6'); await heard(t); await t.pass('comp'); await panel(t, 'effects'); const add = async (name: string) => { await btn(t, 'vocal-chain', '＋ エフェクト'); await page.getByRole('menuitem', { name, exact: true }).click(); };
  await t.notPassed(); await add('コンプレッサー'); await t.pass('limit'); await t.notPassed(); await add('リミッター'); await shot(page, '16-chain'); await t.pass('listen');
  const f = await fxs(t); expect(f.map(e => e.type).sort()).toEqual(['compressor', 'limiter', 'vocal_dist', 'vocal_tune', 'voice']); expect(f.at(-1).type).toBe('limiter'); await heard(t); await expect(status(t)).toContainText('割れずに'); await t.pass('compare'); await compare(t); await t.pass(); await finish(t, '16', before);
});

test('チュートリアル17 3度上とオクターブ下を足し、左右に重ねて広げる', async ({ t }) => {
  const { page } = t, before = await own(t); await t.start('17'); await t.at('third'); await credit(t); await panel(t, 'harmony'); await t.notPassed(); await t.tour('vocal-harmony-third_up').click(); await heard(t); await t.pass('octave');
  await t.notPassed(); await t.tour('vocal-harmony-octave_down').click(); await heard(t); await t.pass('double'); await t.notPassed(); await btn(t, 'vocal-harmony-tracks', '左右のダブリングをトラックで作る'); await heard(t); await t.pass('width');
  const r = await t.run(), d = await t.doc(); expect(r.vars.doubles.map((i: string) => d.tracks[i].pan)).toEqual([-1, 1]); await panel(t, 'harmony'); await t.notPassed(); await dial(t, 'vocal-harmony', '広がり', '1.5'); await heard(t); await shot(page, '17-width'); await t.pass('compare');
  expect((await fxs(t))[0].params).toMatchObject({ v1_interval: 'third_up', v2_interval: 'octave_down', width: 1.5 }); await compare(t); await t.pass(); await finish(t, '17', before);
});

test('チュートリアル18 歌を切って鍵盤に並べ、裏拍の入ったフレーズを作る', async ({ t, made }) => {
  const { page } = t; await mic(page, true); const before = await own(t); await t.start('18'); await t.at('mic'); await credit(t); await B(t, '練習用の歌で続ける').click(); await t.pass('take'); expect(await asked(page)).toBe(0); await B(t, '練習用の歌を置く').click(); await t.pass('slice');
  await panel(t, 'effects'); await t.notPassed(); await t.tour('vocal-send-slicer').scrollIntoViewIfNeeded(); await t.tour('vocal-send-slicer').click(); await expect(page.getByTestId('slicer')).toBeVisible({ timeout: 90000 }); await t.pass('chop'); await credit(t); expect(made.size).toBe(1);
  await t.notPassed(); const sl = page.getByTestId('slicer'); await sl.getByLabel('プリセット', { exact: true }).selectOption({ label: 'Vocal Syllables' }); await expect(status(t)).toContainText('個のチョップ', { timeout: 30000 }); await shot(page, '18-chop'); await t.pass('map');
  await t.notPassed(); await expect(page.getByTestId('map-mode')).toHaveValue('chromatic'); const s = sl.getByRole('textbox', { name: '開始の鍵盤' }); await s.fill('C4'); await s.press('Enter'); await page.getByTestId('make-sampler').click(); await t.pass('keys');
  const r = await t.run(), smp = (await t.doc()).samplers[(await t.doc()).tracks[r.vars.chops].sampler_id], zones = Object.values(smp.zones) as any[]; expect(zones.length).toBeGreaterThanOrEqual(3); expect(Math.min(...zones.map(z => z.key_low))).toBe(60); expect(zones.every(z => made.has(z.media_id))).toBe(true);
  for (const k of [60, 62]) await page.locator(`[data-key="${k}"]`).click({ position: { x: 8, y: 50 }, delay: 250 }); await expect(status(t)).toContainText('2種類'); await t.notPassed(); await page.locator('[data-key="64"]').click({ position: { x: 8, y: 50 }, delay: 250 }); await t.pass('clip');
  await t.tour('tp:stop').click(); await page.keyboard.press('Enter'); await t.tour('lower:piano').click(); await page.getByRole('button', { name: /再生位置に4小節のクリップを作成/ }).click(); await t.pass('notes');
  // C4の行が見えるまで上下に動かし、置けた高さを実際の曲で確かめながら置く
  await t.notPassed(); const cv = t.tour('roll:canvas'), clip = (await t.run()).vars.chopClip, notes = async () => Object.values((await t.doc()).clips[clip].notes) as any[], b = (await cv.boundingBox())!, max = Math.max(...zones.map(z => z.key_low));
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.dblclick(b.x + 12, b.y + b.height / 2); await expect.poll(async () => (await notes()).length).toBe(1); const p0 = (await notes())[0].pitch; await page.keyboard.press('Control+z'); await expect.poll(async () => (await notes()).length).toBe(0);
  // 1行は12px。真ん中の高さが、チョップの真ん中になるように動かす(ホイール2で1px)
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.wheel(0, (p0 - Math.round((60 + Math.min(max, 70)) / 2)) * 24); await page.waitForTimeout(300);
  const ppt = .06, y = (n: number) => b.y + b.height / 2 - n * 12, put = async (tick: number, n: number) => { const c = (await notes()).length; await page.mouse.dblclick(b.x + tick * ppt + 6, y(n)); await expect.poll(async () => (await notes()).length).toBe(c + 1); };
  for (const [i, n] of [[0, 0], [1, 1], [2, 0]] as const) await put(i * 960, n); await expect(status(t)).toContainText('あと1個'); await put(3 * 960, 1); await t.pass('offbeat'); await t.notPassed(); await put(480, 1); await put(1440, 0); await shot(page, '18-notes'); await t.pass('song');
  await t.notPassed(); await heard(t); await t.pass(); const o = await finish(t, '18', before, false); expect(o.notes).toEqual(['マイクでの録音は未実施です(練習用の歌で続けました)']);
});

test('チュートリアル18 マイクで録った声からも、チョップを作れる', async ({ t, made }) => {
  const { page } = t; await mic(page); await t.start('18'); await t.tour('lower:vocal').click(); await B(t, 'マイクを使う').click(); await t.pass('rec'); await t.tour('vocal-rec').click(); await expect(status(t)).toContainText('録音しています', { timeout: 15000 }); await t.pass('recstop');
  for (let i = 0; i < 5; i++) { await sing(page, true); await page.waitForTimeout(450); await sing(page, false); await page.waitForTimeout(350); } await t.tour('vocal-rec').click(); await t.pass('slice'); expect(made.size).toBe(1);
  await panel(t, 'effects'); await t.tour('vocal-send-slicer').scrollIntoViewIfNeeded(); await t.tour('vocal-send-slicer').click(); await t.pass('chop'); await page.getByTestId('slicer').getByLabel('プリセット', { exact: true }).selectOption({ label: 'Vocal Syllables' }); await t.pass('map'); expect((await t.run()).marks).toMatchObject({ rec: 'self', recstop: 'self', slice: 'self', chop: 'self' });
});

test('歌のレッスンは、スキップだけでも最後まで進み、マイクの許可を求めない', async ({ t }) => {
  const { page } = t; await mic(page); await t.open();
  for (const id of ['13', '14', '15', '16', '17', '18']) {
    await t.tour('menu:help').click(); await page.getByRole('menuitem', { name: 'チュートリアル…' }).click(); await page.getByTestId('lesson-' + id).getByRole('button', { name: '始める' }).click(); await expect(page.getByTestId('guide')).toContainText(id, { timeout: 20000 });
    for (let i = 0; i < 16 && !await page.getByTestId('guide-done').isVisible(); i++) { const at = await page.getByTestId('guide-step').getAttribute('data-step'); await B(t, 'スキップ').click(); await page.waitForFunction(x => !!document.querySelector('[data-testid=guide-done]') || document.querySelector('[data-testid=guide-step]')?.getAttribute('data-step') !== x, at, { timeout: 90000 }); }
    await expect(page.getByTestId('done-status')).toContainText('見学・スキップ・未実施'); await credit(t); await page.getByRole('button', { name: '終了して元の曲へ' }).click(); await expect(page).toHaveTitle(/E2E/);
  }
  expect(await asked(page)).toBe(0);
});
