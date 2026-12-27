import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Markdown } from './Markdown.tsx';

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));
test('見出し・箇条書き・表・コード・改行', () => {
  const h = html('## 観察\n一行目\n二行目\n\n- a\n- b\n\n1. x\n\n|音|役|\n|-|-|\n|ド|根音|\n\n`C4`\n\n```\nC F G\n```');
  for (const x of ['<h2>観察</h2>', '一行目<br/>', '<li>a</li>', '<ol>', '<td>根音</td>', '<code>C4</code>', '<pre><code>C F G']) expect(h).toContain(x);
});
test('日本語の括弧や句読点に接した強調も効く', () => {
  expect(html('これは**「まだ続く」**形です。')).toContain('<strong>「まだ続く」</strong>形'); expect(html('**ソ(G4)**をラへ。**重要。**次')).toContain('<strong>ソ(G4)</strong>を'); expect(html('**重要。**次')).toContain('<strong>重要。</strong>次');
});
test('範囲を表す ~ は取り消し線にならない', () => { expect(html('1~4小節と5~8小節')).toBe('<div class="md"><p>1~4小節と5~8小節</p></div>'); expect(html('~~消す~~')).toContain('<del>'); });
test('HTML・画像・危険なリンクを要素にしない', () => {
  const h = html('<img src=x onerror=alert(1)><script>alert(1)</script>\n\n![波形](https://example.com/a.png)\n\n[a](javascript:alert(1)) [b](/api/v1/x) [c](https://example.com)');
  expect(h).not.toMatch(/<img|<script|javascript:|href="\/api/); expect(h).toContain('&lt;img'); expect(h).toContain('波形'); expect(h).toMatch(/<a href="https:\/\/example.com"[^>]*rel="noopener noreferrer"/);
});
