import { type Page } from '@playwright/test';
import { expect, importWav, test, wav } from './util.ts';
/** 声帯のパルスに3つの共鳴を付けた、合成の声。1秒ごとに C4 D4 E4 F4(最後だけ35cent高い)、5.5Hzのビブラートつき */
function voice() {
  const mel = [60, 62, 64, 65.35], F = [[700, 90], [1200, 110], [2600, 160]].map(([f, b]) => { const r = Math.exp(-Math.PI * b / 48000); return { a: 2 * r * Math.cos(2 * Math.PI * f / 48000), b: -r * r, y1: 0, y2: 0 }; }); let ph = 0;
  return wav(4, t => { const u = t % 1, on = u > .1 && u < .9, m = mel[Math.min(3, Math.floor(t))] + .35 * Math.sin(2 * Math.PI * 5.5 * t); ph += 440 * 2 ** ((m - 69) / 12) / 48000; let v = 0, s = 0; if (ph >= 1) { ph -= 1; if (on) v = 1; } for (const q of F) { const y = v + q.a * q.y1 + q.b * q.y2; q.y2 = q.y1; q.y1 = y; s += y; } return s * .05; });
}
async function openPitch(page: Page) {
  await page.getByTestId('arrangement').click({ position: { x: 40, y: 40 } }); await page.locator('[data-tour="lower:vocal"]').click();
  await page.getByRole('button', { name: 'ボーカルモードにする' }).click(); await page.getByRole('radio', { name: 'くわしい' }).click(); await page.locator('[data-tour="vocal-panel-pitch"]').click(); await expect(page.locator('[data-tour="vocal-pitch"]')).toBeVisible();
}
test('歌の音程を解析し、動かして、分けて、元に戻す', async ({ app }) => {
  test.setTimeout(120000); const { page, api, pid, doc } = app; await importWav(page, 'e2e-voice.wav', voice());
  const clip = async () => Object.values((await doc()).clips as Record<string, any>).find(c => c.type === 'audio')!, notes = async () => Object.values((await clip()).vocal?.notes ?? {}) as any[], hist = async () => (await api('GET', `/projects/${pid}`)).revision;
  await openPitch(page); await page.locator('[data-tour="vocal-analyze"]').click(); const ed = page.getByTestId('pitch-editor'); await expect(ed).toBeVisible({ timeout: 60000 }); expect(await notes()).toHaveLength(0);
  const an = (await api('GET', `/clips/${Object.keys((await doc()).clips)[0]}/vocal/pitch`)).analysis; expect(an.notes.map((n: any) => Math.round(n.source))).toEqual([60, 62, 64, 65]); expect(an.notes[0].vibrato.rate_hz).toBeCloseTo(5.5, 0);
  // 矢印の連打は1回の操作。触った音符だけが保存される
  await ed.focus(); await page.keyboard.press('Control+ArrowRight'); await expect(page.getByTestId('pitch-note')).toContainText('1音を選択'); const r0 = await hist(); for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowUp'); await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(async () => (await notes())[0]?.shift).toBeCloseTo(2.01, 5); expect(await notes()).toHaveLength(1); expect(await hist()).toBe(r0 + 1);
  await page.keyboard.press('Control+z'); await expect.poll(async () => (await notes()).length).toBe(0); await page.keyboard.press('Control+y'); await expect.poll(async () => (await notes()).length).toBe(1);
  // 数値
  await page.getByLabel('ビブラート', { exact: true }).fill('0'); await page.keyboard.press('Enter'); await expect.poll(async () => (await notes())[0].vibrato).toBe(0);
  // ドラッグ。離した時に1回だけ保存し、半音に吸い付く
  const cv = page.getByTestId('pitch-canvas'), b = (await cv.boundingBox())!, r1 = await hist(); await ed.focus(); await page.keyboard.press('Control+ArrowRight'); await page.keyboard.press('Control+ArrowRight');
  // 音符の高さは、描画と同じ「全体」の合わせ方から求める代わりに、縦に探す
  let hit = -1; const n2 = an.notes[2], x = b.x + b.width * ((n2.start + n2.end) / 2 / 192000) * .985; for (let y = 24; y < b.height - 16; y += 3) { await page.mouse.move(x, b.y + y); if (await cv.evaluate(e => e.style.cursor) === 'grab') { hit = y + 2; break; } } expect(hit).toBeGreaterThan(0);
  await page.mouse.move(x, b.y + hit); await page.mouse.down(); await page.mouse.move(x, b.y + hit - 20, { steps: 5 }); expect(await hist()).toBe(r1); await page.mouse.up();
  await expect.poll(async () => (await notes()).length).toBe(2); expect(await hist()).toBe(r1 + 1); const moved = (await notes()).find(n => n.start === n2.start); expect(moved.shift).toBeGreaterThan(0); expect(Math.abs(moved.source + moved.shift - Math.round(moved.source + moved.shift))).toBeLessThan(.011);
  // 分割と結合
  await ed.focus(); await page.keyboard.press('x'); await expect.poll(async () => (await notes()).length).toBe(3); await expect(page.getByTestId('pitch-note')).toContainText('2音を選択'); await page.keyboard.press('j'); await expect.poll(async () => (await notes()).length).toBe(2);
  // A/B
  await page.locator('[data-tour="vocal-ab"]').click(); await expect.poll(async () => (await clip()).vocal.bypass).toBe(true); await expect(page.locator('[data-tour="vocal-ab"]')).toContainText('編集前'); await page.locator('[data-tour="vocal-ab"]').click(); await expect.poll(async () => !!(await clip()).vocal.bypass).toBe(false);
  // 音符ごとに元に戻す
  await ed.focus(); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await expect.poll(async () => (await notes()).length).toBe(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/vocal-pitch.png` });
});
test('選んだ音符だけを自動補正し、ループで聴く', async ({ app }) => {
  test.setTimeout(120000); const { page, doc } = app; await importWav(page, 'e2e-voice.wav', voice()); const notes = async () => Object.values((Object.values((await doc()).clips as Record<string, any>)[0] as any).vocal?.notes ?? {}) as any[];
  await openPitch(page); await page.locator('[data-tour="vocal-analyze"]').click(); const ed = page.getByTestId('pitch-editor'); await expect(ed).toBeVisible({ timeout: 60000 });
  await ed.focus(); await page.keyboard.press('Control+ArrowLeft'); await page.locator('[data-tour="vocal-autotune"]').click(); await page.locator('[data-tour="vocal-autotune-run"]').click();
  await expect.poll(async () => (await notes()).length).toBe(1); const n = (await notes())[0]; expect(n.start).toBeGreaterThan(140000); expect(n.source + n.shift).toBeCloseTo(65, 1);
  const old = (await doc()).loop; await page.locator('[data-tour="vocal-loop"]').click(); await expect.poll(async () => (await doc()).loop.enabled).toBe(true); expect((await doc()).loop.start).toBeGreaterThan(0); await page.locator('[data-tour="vocal-loop"]').click(); await expect.poll(async () => (await doc()).loop).toEqual(old);
});
