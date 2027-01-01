import { expect, test, type Page } from '@playwright/test';
const shot = async (p: Page, n: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/landing-${n}.png` }); };
/** 中の要素がスクロールするので、画面を継ぎ足す代わりに、窓を中身の高さまで広げて撮る */
async function whole(page: Page, w: number, n: string) { if (!process.env.SHOTS) return; const h = await page.locator('.lp').evaluate(e => e.scrollHeight); await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(1500); await shot(page, n + '-all'); }
const login = (p: Page) => p.getByRole('link', { name: 'Googleでログイン' }).first();

test('ログイン前のページ: 数が定義と合い、動画は押した時だけ読み込む', async ({ page }) => {
  const errors: string[] = [], out: string[] = []; page.on('console', m => m.type() === 'error' && errors.push(m.text())); page.on('pageerror', e => errors.push(String(e)));
  page.on('request', r => { if (!r.url().startsWith('http://localhost:8080') && /^http/.test(r.url())) out.push(r.url()); });
  let referer = ''; await page.route('https://www.youtube-nocookie.com/**', r => { referer = r.request().headers().referer ?? ''; return r.fulfill({ contentType: 'text/html', body: '<p>player</p>' }); });
  await page.goto('/'); await expect(page).toHaveTitle(/^DJTK17-DTM \| /); await expect(page.getByRole('heading', { level: 1 })).toHaveText('音楽を、もっと自由に。'); await expect(login(page)).toBeInViewport({ ratio: 1 }); await expect(page.getByRole('link', { name: 'デモを見る' })).toBeInViewport({ ratio: 1 });
  expect(await page.locator('meta[name=description]').getAttribute('content')).toContain('64種類'); for (const f of ['/ogp.jpg', '/icon.svg', '/logo.png']) expect((await page.request.get(f)).headers()['content-type']).toContain('image');
  for (const x of ['64種類の音源', '35種類のエフェクト', '18本のチュートリアル']) await expect(page.locator('.lp-bento')).toContainText(x);
  expect(await page.locator('main > section').evaluateAll(es => es.map(e => e.getAttribute('aria-labelledby') ?? e.id))).toEqual(['top', 'demo', 'features', 'faq', 'start']); await expect(page.locator('.lp-files')).toContainText('.mp4');
  // キーボード: スペースでスクロールでき、Enterでリンクを押せる
  const top = () => page.locator('.lp').evaluate(e => e.scrollTop); await page.locator('h1').click(); await page.keyboard.press('Space'); await expect.poll(top).toBeGreaterThan(100);
  await page.getByRole('navigation', { name: 'ページ内の移動' }).getByRole('link', { name: 'FAQ' }).click(); const q = page.getByText('音楽制作の経験がなくても使えますか？'); await expect(q).toBeInViewport(); await q.focus().catch(() => {}); await q.click(); await expect(page.getByText('基本操作を学べるチュートリアル')).toBeVisible();
  await page.getByText('AI機能を利用するには何が必要ですか？').click(); await expect(page.getByText(/Claude CodeなどのMCP対応ツール/)).toBeVisible();
  expect(out).toEqual([]);
  // 見えていない絵は止まっている
  const running = () => page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && (a.effect as KeyframeEffect).target?.closest('.lp-hero')).length); await expect.poll(running).toBe(0); await page.getByRole('link', { name: 'DJTK17-DTM' }).click(); await expect.poll(running).toBeGreaterThan(10);
  await page.getByRole('link', { name: 'デモを見る' }).click(); for (const n of ['First Dubstep', 'Cat Candy']) await expect.poll(() => page.getByRole('button', { name: new RegExp('デモを再生.*' + n) }).locator('img').evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1280);
  await expect(page.getByText('VOICEVOX:猫使ビィ')).toBeVisible(); await page.getByRole('button', { name: /デモを再生.*First Dubstep/ }).click(); await expect(page.frameLocator('iframe').getByText('player')).toBeVisible(); expect(referer).toBe('http://localhost:8080/'); await expect(page.locator('iframe')).toHaveAttribute('src', /Ftp9lbP6uCQ.*start=213/);
  // もう1曲を再生すると、前の曲は止まる
  await page.getByRole('button', { name: /デモを再生.*Cat Candy/ }).click(); await expect(page.locator('iframe')).toHaveCount(1); await expect(page.locator('iframe')).toHaveAttribute('src', /xjTffEO1aK0/); await expect(page.getByRole('button', { name: /デモを再生.*First Dubstep/ })).toBeVisible();
  let went = false; await page.route('**/api/v1/auth/login', r => { went = true; return r.fulfill({ body: 'ok' }); }); await login(page).focus(); await page.keyboard.press('Enter'); await expect.poll(() => went).toBe(true);
  expect(errors).toEqual([]);
});
test('動きを減らす設定では、動かさず、最初から全部見せる', async ({ browser }) => {
  const c = await browser.newContext({ reducedMotion: 'reduce' }), page = await c.newPage(); await page.goto('/'); await expect(page.locator('h1')).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length)).toBe(0); expect(await page.locator('[data-rv]').evaluateAll(es => es.every(e => getComputedStyle(e).opacity === '1'))).toBe(true); await c.close();
});
test('待機リスト: 間違いを知らせ、登録できる', async ({ page }) => {
  await page.goto('/'); const links = page.getByRole('link', { name: '待機リストに登録' }); await expect(links).toHaveCount(4); await links.nth(1).click(); await expect(page.getByLabel('メールアドレス')).toBeFocused(); const m = page.getByLabel('メールアドレス'), go = page.getByRole('button', { name: '待機リストに登録' }); await expect(m).toBeInViewport();
  await m.fill('a@b'); await go.click(); await expect(page.getByRole('alert')).toHaveText('メールアドレスの形を確認してください'); await shot(page, 'wait-error'); await m.fill('fan@example.com'); await go.click(); await expect(page.getByRole('status')).toContainText('待機リストに登録しました'); await shot(page, 'wait-done');
});
for (const [w, h] of [[1920, 1080], [1366, 768], [768, 1024], [390, 844]]) for (const lang of ['ja', 'en']) test(`幅${w}px(${lang})で横にはみ出さない`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h }); await page.addInitScript(l => localStorage.setItem('waveforge-ui', JSON.stringify({ state: { lang: l }, version: 0 })), lang); await page.goto('/');
  await expect(page.getByRole('heading', { name: lang === 'en' ? /for yourself/ : /聴いてみよう/ })).toBeAttached(); expect(/[ぁ-ん]/.test(await page.locator('main').innerText())).toBe(lang === 'ja'); await expect(page.locator('.lp-hero .lp-btn.main')).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(600); await shot(page, `${w}-${lang}`);
  // overflow-x を隠しているので、はみ出しは要素の位置で調べる。画面写真と飾りは、わざと端で切っている
  expect(await page.locator('main').evaluate(m => [...m.querySelectorAll('h1,h2,h3,p,a,button,input,dt,dd,summary,li')].filter(e => { const r = e.getBoundingClientRect(); return !e.closest('.hp') && !e.classList.contains('hp') && r.width && (r.right > innerWidth + 1 || r.left < -1); }).map(e => e.textContent))).toEqual([]);
  if (w !== 768) await whole(page, w, `${w}-${lang}`);
});
