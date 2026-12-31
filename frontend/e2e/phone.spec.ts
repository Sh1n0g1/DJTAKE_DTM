import { devices, expect, test } from '@playwright/test';
const { defaultBrowserType: _, ...phone } = devices['iPhone 13'];
test.use(phone);
test('スマホでは再生専用の画面になり、編集画面にも切り替えられる', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  const api = async (m: string, p: string, data?: unknown) => { const r = await page.request.fetch('/api/v1' + p, { method: m, data }); expect(r.status(), p).toBeLessThan(400); return r.status() === 204 ? null : r.json(); }, shot = async (n: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-${n}.png` }); };
  await page.request.get('/api/v1/session'); const pid = (await api('POST', '/projects', { name: 'E2E スマホ' })).id;
  try {
    const notes = (w: string) => [...w].map((lyric, i) => ({ pitch: 72 + i % 5, start: i * 960, duration: 900, lyric }));
    await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'create_track', parameters: { type: 'instrument', id: 'V', name: 'ボーカル' } }, ...['あさひがのぼる', 'まぶしいひかり', 'きょうもうたう', 'またあしたね'].map((w, i) => ({ type: 'create_midi_clip', parameters: { id: `s${i}`, track_id: 'V', name: `Verse ${i + 1}`, start: i * 7680, length: 7680, notes: notes(w) } }))] });
    await page.addInitScript(id => { if (location.protocol.startsWith('http')) { localStorage.setItem('waveforge-last', id); localStorage.setItem('waveforge-tutorial', '{"seen":true}'); } }, pid); let hold = true; await page.route('**/listen', async r => { while (hold) await new Promise(f => setTimeout(f, 50)); await r.continue(); }); await page.goto('/');
    // 音の用意ができるまで、再生ボタンのまわりで輪が回る
    await expect(page.getByTestId('spinner')).toBeVisible(); await expect(page.getByRole('status')).toContainText('再生の準備をしています'); await expect(page.getByTestId('spinner')).toBeInViewport({ ratio: 1 }); await shot('loading'); hold = false;
    await expect(page.getByRole('heading', { name: 'PCのブラウザで開いてください' })).toBeVisible(); await expect(page.getByTestId('arrangement')).toHaveCount(0); await expect(page.getByLabel('曲を選ぶ')).toHaveValue(pid);
    const play = page.getByRole('button', { name: '再生', exact: true }), pause = page.getByRole('button', { name: '一時停止' }); await expect(play).toBeEnabled({ timeout: 40000 }); await expect(page.getByTestId('spinner')).toHaveCount(0); await expect(play).toBeInViewport({ ratio: 1 }); await shot('ready');
    // 鳴らすと、位置とバーと歌詞の行が動く
    const lit = () => page.locator('canvas').evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 200) n++; return n; }), now = page.locator('[aria-current=true]'), time = () => page.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime);
    expect(await lit()).toBe(0); await play.click(); await expect(pause).toBeVisible(); await expect.poll(time).toBeGreaterThan(.5); await expect.poll(lit).toBeGreaterThan(200); await expect(now).toContainText('あさひが'); await shot('playing');
    await page.getByRole('button', { name: /^きょうもうた/ }).click(); await expect.poll(time).toBeGreaterThan(7.5); await expect(now).toContainText('きょうもうた'); await expect(now).toBeInViewport({ ratio: 1 });
    await pause.click(); await expect(play).toBeVisible(); const t0 = await time(); await page.waitForTimeout(400); expect(await time()).toBe(t0); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // PCで編集されたら、押した時だけ作り直す。2回目からは待たない
    await api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'update_track', parameters: { track_id: 'V', volume_db: -6 } }] }); await page.getByRole('button', { name: /新しい音にする/ }).click(); await expect(now).toHaveCount(0); await expect(play).toBeEnabled({ timeout: 40000 }); await expect(page.getByRole('button', { name: /新しい音にする/ })).toHaveCount(0);
    // 案内は閉じられ、開き直しても出ない。編集画面へは行ける
    const head = page.getByRole('heading', { name: 'PCのブラウザで開いてください' }); await page.getByRole('button', { name: '案内を閉じる' }).click(); await expect(head).toHaveCount(0); await shot('closed');
    await page.reload(); await expect(play).toBeEnabled({ timeout: 3000 }); await expect(head).toHaveCount(0);
    await page.getByRole('button', { name: '編集画面を開く' }).click(); await expect(page.getByTestId('arrangement')).toBeVisible({ timeout: 20000 }); expect(await page.evaluate(() => innerWidth)).toBeGreaterThan(1200); await shot('editor');
    await page.getByRole('button', { name: '再生画面に戻る' }).click(); await expect(play).toBeEnabled({ timeout: 20000 }); expect(errors).toEqual([]);
  } finally { await page.goto('about:blank'); for (const e of (await api('GET', `/exports?project_id=${pid}`)).exports) await api('DELETE', `/exports/${e.id}`); await api('DELETE', `/projects/${pid}`); }
});
