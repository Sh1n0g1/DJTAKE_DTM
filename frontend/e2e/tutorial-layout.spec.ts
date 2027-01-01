import type { Page } from '@playwright/test';
import { LESSONS } from '../src/tutorial/lessons.ts';
import { expect, shot, test as base, type Tour } from './tutorial-util.ts';
/** 案内カードと枠の位置関係を、全レッスンの全手順で実測する。このテストが読み込んだ素材は、作ったIDだけを最後に消す。 */
const test = base.extend({
  page: async ({ page }, use) => {
    const ids = new Set<string>(), jobs: Promise<unknown>[] = []; page.on('response', r => { if (r.request().method() === 'POST' && r.ok() && /\/media\/import$|\/media\/[^/]+\/slice$|\/recordings\/[^/]+\/finish$/.test(r.url())) jobs.push(r.json().then(x => x?.id && ids.add(x.id)).catch(() => {})); });
    page.on('response', r => { if (r.ok() && /\/api\/v1\/jobs\//.test(r.url())) jobs.push(r.json().then(x => x?.kind === 'vocal-render' && x.result?.media_id && ids.add(x.result.media_id)).catch(() => {})); }); // 歌から作った素材
    await use(page); await Promise.all(jobs); for (const id of ids) await page.request.fetch('/api/v1/media/' + id, { method: 'DELETE' });
  },
});
interface Box { x: number; y: number; w: number; h: number }
interface Seen { card: Box; frame: Box | null; avoid: { id: string; b: Box }[]; view: { w: number; h: number }; target: string }
const cross = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** カードと枠が動かなくなってから測る */
async function look(t: Tour, avoid: string[]): Promise<Seen> {
  await t.page.evaluate(() => { (window as any).__still = null; });
  await t.page.waitForFunction(() => { const q = (s: string) => { const r = document.querySelector(`[data-testid="${s}"]`)?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].map(Math.round).join() : ''; }, k = q('guide') + '|' + q('guide-frame'), w = window as any, n = performance.now(); if (w.__still?.k !== k) w.__still = { k, n }; return q('guide') && n - w.__still.n > (q('guide-frame') ? 380 : 1500); }, null, { polling: 60, timeout: 15000 });
  return t.page.evaluate(ids => {
    const f = (e?: Element | null) => { const r = e?.getBoundingClientRect(); return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; }, g = document.querySelector<HTMLElement>('[data-testid=guide]')!;
    // 対象と同じく、スクロールで隠れた部分は数えない
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); let a = Math.max(0, r.left), b = Math.max(0, r.top), c = Math.min(innerWidth, r.right), d = Math.min(innerHeight, r.bottom); for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const q = p.getBoundingClientRect(); a = Math.max(a, q.left); b = Math.max(b, q.top); c = Math.min(c, q.right); d = Math.min(d, q.bottom); } if (s.position === 'fixed') break; } return c - a > 2 && d - b > 2 ? { x: a, y: b, w: c - a, h: d - b } : null; };
    return { card: f(g)!, frame: f(document.querySelector('[data-testid=guide-frame]')), target: g.dataset.target ?? '', view: { w: innerWidth, h: innerHeight }, avoid: ids.flatMap(id => { const e = [...document.querySelectorAll(`[data-tour="${id}"],[data-testid="${id}"]`)].find(x => f(x)), b = e && vis(e); return b ? [{ id, b }] : []; }) };
  }, avoid);
}
/** 製品の計算とは別に、画面をしらみつぶしに調べて、一番ましな置き方での重なりを求める */
function least(card: Box, target: Box, avoid: Box[], view: { w: number; h: number }) { const m = card.w > view.w - 16 ? 0 : 8; /* 画面の端との余白 */ let best = Infinity, spare = Infinity; for (let y = m; y <= view.h - card.h - m; y += 4) for (let x = m; x <= view.w - card.w - m; x += 4) { const r = { ...card, x, y }, c = cross(r, target), a = avoid.reduce((s, q) => s + cross(r, q), 0); if (c < best || c === best && a < spare) { best = c; spare = a; } } return { target: best, avoid: spare }; }
const inner = (f: Box): Box => ({ x: f.x + 3, y: f.y + 3, w: f.w - 6, h: f.h - 6 });
function judge(s: Seen, at: string, note: string[]) {
  const { card, view } = s, soft = expect.soft; soft(card.x >= -1 && card.y >= -1 && card.x + card.w <= view.w + 1 && card.y + card.h <= view.h + 1, `${at}: カードが画面からはみ出している ${JSON.stringify(card)}`).toBe(true); if (!s.frame) return;
  const t = inner(s.frame), c = cross(card, t), a = s.avoid.reduce((n, q) => n + cross(card, q.b), 0), b = least(card, t, s.avoid.map(q => q.b), view);
  if (b.target > 0) { note.push(`${at}: 対象(${s.target})が大きく、重なりは最小でも${Math.round(b.target)}px²。実際は${Math.round(c)}px²`); soft(c, `${at}: 重なりを最小にできていない`).toBeLessThanOrEqual(b.target + view.w); } else { soft(c, `${at}: カードが対象(${s.target})に重なっている ${JSON.stringify({ card, t })}`).toBeLessThanOrEqual(2); soft(cross(card, s.frame), `${at}: カードが枠に重なっている`).toBeLessThanOrEqual(2); }
  if (b.avoid > 0) note.push(`${at}: 操作に使う場所に、最小でも${Math.round(b.avoid)}px²重なる。実際は${Math.round(a)}px²`); soft(a, `${at}: 操作に使う場所(${s.avoid.filter(q => cross(card, q.b) > 2).map(q => q.id)})を隠している`).toBeLessThanOrEqual(b.avoid + 2);
}
/** パネルを開き、枠を測りながら最後まで進む。分岐は、自分で行う側をできるだけ通る */
async function walk(t: Tour, lesson: string, f: (at: string, avoid: string[]) => Promise<void>) {
  const { page } = t, def = LESSONS.find(l => l.id === lesson)!, seen: string[] = [], idle = () => expect(t.guide.getByRole('button', { name: 'ヒント' })).toBeVisible();
  await page.context().grantPermissions(['microphone', 'clipboard-read', 'clipboard-write']); await t.start(lesson);
  for (let i = 0; i < 20; i++) {
    if (await page.getByTestId('guide-done').isVisible()) break; const id = (await page.getByTestId('guide-step').getAttribute('data-step'))!, s = def.steps.find(x => x.id === id)!; expect(seen, '同じ手順に戻った').not.toContain(id); seen.push(id);
    const more = t.guide.getByRole('button', { name: '案内を広げる' }), fold = await more.isVisible();
    for (let k = 0; k < 4 && await page.getByTestId('guide-way').or(t.guide.getByRole('button', { name: /^(ここから開く|閉じる)$/ })).first().isVisible(); k++) { await f(`${lesson}/${id}(開き方)`, []); await t.guide.getByRole('button', { name: /^(ここから開く|閉じる|スライサーを開く|動画の画面を開く)$/ }).first().click(); await page.waitForTimeout(250); }
    await f(`${lesson}/${id}`, s.avoid ?? []); if (fold) await more.click(); await idle();
    // 自分で行わないと現れない手順のために、選ぶ側だけは操作する
    const own = ({ mic: 'マイクを使う', connect: '接続テスト', copy: '指示文をコピー' } as Record<string, string>)[id], ok = page.getByTestId('guide-status').filter({ hasText: '✓' }); if (own) await t.guide.getByRole('button', { name: own, exact: true }).click(); if (id === 'rec') await t.tour(lesson === '02' ? 'tp:record' : 'vocal-rec').click();
    if (own || s.skipSet && (id === 'ready' || id === 'rec')) await expect(ok, `${lesson}/${id}`).toBeVisible({ timeout: 15000 }); await (own || s.skipSet && await ok.isVisible() ? page.getByTestId('guide-next') : t.guide.getByRole('button', { name: 'スキップ' })).click();
    await page.waitForFunction(x => { const g = document.querySelector('[data-testid=guide-step]'); return !!document.querySelector('[data-testid=guide-done]') || !!g && g.getAttribute('data-step') !== x && !document.querySelector('[data-testid=guide-next][aria-disabled=true] ~ [role=status]'); }, id, { timeout: 25000 });
  }
  await expect(page.getByTestId('guide-done')).toBeVisible(); expect(def.steps.map(s => s.id).filter(x => !seen.includes(x)), '通らなかった手順').toEqual([]);
}
/** 押すボタンがカードの中にある手順。画面側には、押した後に開くダイアログが出るまで指す物が無い */
const INSIDE = ['03/load'];
const report = (name: string, note: string[]) => { if (note.length) console.log(`[${name}]\n  ` + note.join('\n  ')); };

test.setTimeout(110000);
for (const [w, h] of [[1366, 768], [1920, 1080]] as const) test.describe(`重なり ${w}x${h}`, () => {
  test.use({ viewport: { width: w, height: h } });
  for (const l of LESSONS) test(`レッスン${l.id} 案内が対象を隠さない`, async ({ t }) => {
    const note: string[] = [], none: string[] = []; await walk(t, l.id, async (at, avoid) => {
      const a = await look(t, avoid); if (!a.frame && !INSIDE.includes(at)) none.push(at); judge(a, at, note); await shot(t.page, `layout-${w}-${at.replace(/\W+/g, '-')}`); if (at.includes('(')) return;
      // ヒントと「なぜ？」を開いてカードが伸びても隠さない
      for (const n of ['ヒント', 'なぜ？']) await t.guide.getByRole('button', { name: n }).click(); judge(await look(t, avoid), at + '(ヒントとなぜ)', note); if (l.id === '10') await shot(t.page, `layout-${w}-${at.replace(/\W+/g, '-')}-long`); for (const n of ['ヒント', 'なぜ？']) await t.guide.getByRole('button', { name: n }).click();
    }); report(`${w}x${h} レッスン${l.id}`, note); expect(none, '枠が出ない手順').toEqual([]);
  });
});
test.describe('狭い画面 900x700', () => {
  test.use({ viewport: { width: 900, height: 700 } });
  for (const l of LESSONS) test(`レッスン${l.id} 下にたたまれ、対象を隠さない`, async ({ t }) => {
    const none: string[] = [], note: string[] = []; await walk(t, l.id, async (at, avoid) => {
      const s = await look(t, avoid); await shot(t.page, `narrow-${at.replace(/\W+/g, '-')}`); expect.soft(await t.guide.getByRole('button', { name: '案内を広げる' }).isVisible(), `${at}: たたまれている`).toBe(true); expect.soft(s.card.h, `${at}: たたんだ高さ`).toBeLessThanOrEqual(110); expect.soft(s.card.w, at).toBeGreaterThan(890); if (!s.frame) { if (!INSIDE.includes(at)) none.push(at); return; }
      judge(s, at, note); if (!cross({ ...s.card, y: 700 - s.card.h }, inner(s.frame)) && !s.avoid.length) expect.soft(s.card.y + s.card.h, `${at}: 下端に置く`).toBeGreaterThan(698);
    }); report(`900x700 レッスン${l.id}`, note); expect(none, '枠が出ない手順').toEqual([]);
  });
});

/** その場所を押した時に、実際に受け取る要素が、selの中か */
const hits = (page: Page, x: number, y: number, sel: string) => page.evaluate(([x, y, s]) => !!document.elementFromPoint(x as number, y as number)?.closest(s as string), [x, y, sel] as const);
test('鍵盤と右クリックメニューの操作を、枠と矢印が妨げない', async ({ t }) => {
  const { page } = t; await t.start('01'); await page.getByTestId('guide-next').click(); await t.at('load'); const r = await t.run();
  // 枠の内側で右クリックし、メニューの全項目がカードより手前にある
  await t.tour('right:instruments').click(); await t.tour('inst:search').fill('ピコピコ'); const item = page.getByTestId('inst-chip.pico'); await look(t, []); const b = (await item.boundingBox())!; expect(await hits(page, b.x + b.width / 2, b.y + b.height / 2, '[data-testid="inst-chip.pico"]')).toBe(true);
  await item.click({ button: 'right' }); const menu = page.getByRole('menu'); await expect(menu).toBeVisible(); await page.waitForTimeout(300); await shot(page, 'layout-menu'); for (const m of await menu.getByRole('menuitem').all()) { const q = (await m.boundingBox())!; for (const k of [.1, .5, .9]) expect(await hits(page, q.x + q.width * k, q.y + q.height / 2, '[role=menu]'), await m.innerText()).toBe(true); } await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); await t.at('load');
  await t.tour(`track:${r.refs.track}`).click({ position: { x: 60, y: 12 } }); await item.dblclick(); await t.pass('key');
  // 鍵盤の枠の上から、低い鍵も高い鍵も押せる
  const f = await look(t, []); expect(f.frame).not.toBeNull(); const keys = await page.locator('[data-key]').all(), kb = (await page.getByTestId('keyboard').boundingBox())!; let n = 0;
  for (const k of keys) { const q = await k.boundingBox(); if (!q || q.x < kb.x || q.x + q.width > kb.x + kb.width) continue; n++; expect(await hits(page, q.x + q.width / 2, q.y + q.height - 4, '[data-key]')).toBe(true); } expect(n).toBeGreaterThan(12); await page.locator('[data-key="72"]').click({ position: { x: 8, y: 50 }, delay: 120 }); await expect(page.getByTestId('guide-status')).toContainText('✓');
  for (const s of ['[data-testid=guide-frame]', 'svg[aria-hidden]:has(#tour-arrow)']) for (const e of await page.locator(s).all()) expect(await e.evaluate(x => getComputedStyle(x).pointerEvents)).toBe('none');
});
