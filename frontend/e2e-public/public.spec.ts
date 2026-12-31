import { expect, test, type Browser, type Page } from '@playwright/test';
const PW = 'correct-horse-battery', shot = async (p: Page, n: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/public-${n}.png` }); };
/** Googleの画面の代わりに、すぐ戻ってくる */
async function person(b: Browser, sub: string, email: string, name: string) {
  const c = await b.newContext(), page = await c.newPage(), errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => /Content Security Policy/.test(m.text()) && errors.push(m.text()));
  // 転送先はrouteで受けられないので、ログインの返事を受けて、行き先だけをGoogleから戻り先に差し替える
  await page.route('**/api/v1/auth/login', async r => { const a = await r.fetch({ maxRedirects: 0 }), u = new URL(a.headers().location); expect(u.host).toBe('accounts.google.com'); const q = u.searchParams, code = Buffer.from(JSON.stringify({ sub, email, name, nonce: q.get('nonce') })).toString('base64url'); return r.fulfill({ response: a, headers: { ...a.headers(), location: `${q.get('redirect_uri')}?code=${code}&state=${q.get('state')}` } }); });
  await page.addInitScript(() => { if (!localStorage.getItem('waveforge-tutorial')) localStorage.setItem('waveforge-tutorial', '{"seen":true}'); });
  return { page, c, errors, api: async (m: string, p: string, d?: unknown) => { const r = await c.request.fetch('/api/v1' + p, { method: m, data: d, headers: { Origin: 'http://localhost:8080' } }); return { status: r.status(), body: await r.text() }; } };
}
async function register(x: { page: Page }) {
  await x.page.goto('/'); await x.page.getByRole('link', { name: 'Googleでログイン' }).first().click(); await x.page.getByLabel('登録パスワード').fill(PW); await x.page.getByLabel(/同意します/).check(); await x.page.getByRole('button', { name: '登録する' }).click();
  await expect(x.page.getByRole('menuitem', { name: 'ファイル' })).toBeVisible({ timeout: 20000 });
}
const account = async (p: Page) => { await p.getByRole('menuitem', { name: 'AI', exact: true }).click(); await p.getByText('アカウントとAPIキー…').click(); return p.getByRole('dialog', { name: 'アカウントとAPIキー' }); };

test('登録から退会まで。人ごとにデータが分かれる', async ({ browser }) => {
  const boss = await person(browser, 's1', 'boss@example.com', '管理 太郎'), ann = await person(browser, 's2', 'ann@example.com', 'アン');
  await ann.page.goto('/'); await expect(ann.page.getByRole('link', { name: 'Googleでログイン' }).first()).toBeVisible(); await shot(ann.page, 'login'); expect((await ann.api('GET', '/projects')).status).toBe(401);
  await ann.page.getByRole('link', { name: 'Googleでログイン' }).first().click(); await expect(ann.page.getByText('Googleアカウント: ann@example.com')).toBeVisible();
  const go = ann.page.getByRole('button', { name: '登録する' }); await ann.page.getByLabel('登録パスワード').fill('ちがうパスワード'); await expect(go).toBeDisabled(); await ann.page.getByLabel(/同意します/).check(); await go.click();
  await expect(ann.page.getByRole('alert')).toHaveText('登録パスワードが違います'); await ann.page.getByRole('button', { name: '待機リストに登録' }).click(); await expect(ann.page.getByRole('status')).toContainText('待機リストに登録しました'); await shot(ann.page, 'signup');
  await ann.page.getByLabel('登録パスワード').fill(PW); await go.click(); await expect(ann.page.getByRole('menuitem', { name: 'ファイル' })).toBeVisible({ timeout: 20000 }); await expect(ann.page.getByTitle('アカウントとAPIキー')).toHaveText('アン');
  await register(boss);

  // 編集の同期(WebSocket)は本人の曲で動き、他人には見えない
  const pid = await ann.page.evaluate(() => localStorage.getItem('waveforge-last')); expect((await boss.api('GET', `/projects/${pid}`)).status).toBe(404);
  await ann.api('POST', `/projects/${pid}/commands`, { commands: [{ type: 'create_track', parameters: { type: 'audio', name: '外から足したトラック' } }] }); await expect(ann.page.getByText('外から足したトラック').first()).toBeVisible();
  await ann.page.getByRole('menuitem', { name: 'ファイル' }).click(); await ann.page.getByText('書き出し…', { exact: true }).click(); await expect(ann.page.getByLabel('著作権者')).toHaveValue('アン'); await ann.page.keyboard.press('Escape');

  // トークン: 1回だけ表示し、MCPで自分の曲だけが見える。取り消すと使えない
  let d = await account(ann.page); await d.getByLabel('トークンの名前').fill('自宅'); await d.getByRole('button', { name: 'トークンを作る' }).click(); const cmd = (await d.getByTestId('new-token').locator('pre').textContent())!, token = /djtk_[\w-]+/.exec(cmd)![0]; expect(cmd).toContain('http://localhost:8080/mcp'); await shot(ann.page, 'account');
  const mcp = async (method: string, params: unknown) => { const r = await ann.c.request.post('/mcp', { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' }, data: { jsonrpc: '2.0', id: 1, method, params } }); return { status: r.status(), text: await r.text() }; };
  const mine = await mcp('tools/call', { name: 'list_projects', arguments: {} }); expect(mine.status).toBe(200); expect(mine.text).toContain(pid!); const bossPid = await boss.page.evaluate(() => localStorage.getItem('waveforge-last')); expect(mine.text).not.toContain(bossPid!);
  expect((await mcp('tools/call', { name: 'get_project_summary', arguments: { project_id: bossPid } })).text).toContain('not_found');
  const t = JSON.parse((await ann.api('POST', '/tutorial/mcp-test', {})).body); expect(t.ok, JSON.stringify(t)).toBe(true);
  await d.getByRole('button', { name: '取り消す' }).click(); await expect(d.getByText('取り消しました').or(ann.page.getByText('取り消しました')).first()).toBeVisible(); expect((await mcp('tools/list', {})).status).toBe(401);
  await ann.page.keyboard.press('Escape'); await ann.page.getByRole('tab', { name: 'AIチャット' }).click(); await expect(ann.page.getByLabel('モデル')).toHaveValue('claude-haiku-5-5'); await expect(ann.page.getByLabel('モデル').locator('option:disabled')).toHaveCount(2); await expect(ann.page.getByTestId('model-shared')).toContainText('APIキーなしで使えます'); if (process.env.SHOTS) await ann.page.screenshot({ path: `${process.env.SHOTS}/shared.png` });
  await ann.page.getByRole('button', { name: '他のモデルを使う' }).click(); await expect(ann.page.getByTestId('ai-shared')).toContainText('$50.00'); if (process.env.SHOTS) await ann.page.screenshot({ path: `${process.env.SHOTS}/shared-account.png` }); await ann.page.keyboard.press('Escape');

  // 規約
  await ann.page.goto('/terms'); await expect(ann.page.getByRole('heading', { name: 'DJTK17-DTM 利用規約' })).toBeVisible(); await shot(ann.page, 'terms'); await ann.page.goto('/privacy'); await expect(ann.page.getByText('Anthropic PBC')).toBeVisible(); await ann.page.goto('/');

  // 停止すると、開いている画面もログイン画面に変わる
  d = await account(boss.page); await expect(d.getByText('ann@example.com')).toBeVisible(); expect((await boss.c.request.post('/api/v1/auth/waitlist', { data: { email: 'soon@example.com' }, headers: { Origin: 'http://localhost:8080' } })).status()).toBe(202); await boss.page.keyboard.press('Escape'); d = await account(boss.page); await expect(d.getByText('soon@example.com')).toBeVisible(); await d.getByText('soon@example.com').scrollIntoViewIfNeeded(); boss.page.once('dialog', x => void x.accept()); await shot(boss.page, 'admin'); await d.getByText('soon@example.com').locator('..').getByRole('button', { name: '消す', exact: true }).click(); await expect(d.getByText('soon@example.com')).toHaveCount(0); await d.getByRole('button', { name: '停止する' }).click(); await expect(ann.page.getByRole('link', { name: 'Googleでログイン' }).first()).toBeVisible({ timeout: 15000 });
  await ann.page.getByRole('link', { name: 'Googleでログイン' }).first().click(); await expect(ann.page.getByRole('alert')).toContainText('停止されています'); await d.getByRole('button', { name: '再開する' }).click(); await expect(d.getByRole('button', { name: '停止する' })).toBeVisible();
  await ann.page.getByRole('link', { name: 'Googleでログイン' }).first().click(); await expect(ann.page.getByText('外から足したトラック').first()).toBeVisible({ timeout: 20000 });

  // 同じブラウザで別の人に替わっても、前の人の曲は開かない
  d = await account(ann.page); await d.getByRole('button', { name: 'ログアウト', exact: true }).click(); await expect(ann.page.getByRole('link', { name: 'Googleでログイン' }).first()).toBeVisible(); expect((await ann.api('GET', '/projects')).status).toBe(401);
  await ann.page.getByRole('link', { name: 'Googleでログイン' }).first().click(); await expect(ann.page.getByRole('menuitem', { name: 'ファイル' })).toBeVisible({ timeout: 20000 });
  d = await account(ann.page); await d.getByRole('button', { name: '退会する…' }).click(); await expect(d.getByRole('button', { name: 'すべて消して退会' })).toBeDisabled(); await d.getByLabel('メールアドレス').fill('ann@example.com'); await d.getByRole('button', { name: 'すべて消して退会' }).click();
  await expect(ann.page.getByRole('link', { name: 'Googleでログイン' }).first()).toBeVisible(); expect(JSON.parse((await boss.api('GET', '/admin/users')).body).users.map((u: any) => u.email)).toEqual(['boss@example.com']);
  expect([...ann.errors, ...boss.errors]).toEqual([]);
});
