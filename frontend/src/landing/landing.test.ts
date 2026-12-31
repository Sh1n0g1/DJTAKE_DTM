import { expect, it } from 'vitest';
import enAccount from '../account/en.ts?raw';
import enHere from './en.ts?raw';
import chars from './fonts/chars.txt?raw';
import page from './Landing.tsx?raw';
import visuals from './visuals.tsx?raw';
const src = page + visuals;
it('使っている日本語の文字が、絞り込んだフォントに全部入っている (無ければ fonts.sh を実行)', () => {
  const have = new Set(chars), used = src.replace(/\/\*[\s\S]*?\*\/|\/\/ .*/g, '').match(/[぀-鿿、。！？（）・「」]/g)!;
  expect([...new Set(used)].filter(c => !have.has(c))).toEqual([]);
});
it('画面の日本語には、すべて英訳がある', () => {
  const en = enHere + enAccount, keys = [...src.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map(m => m[1]), qa = [...src.slice(src.indexOf('const QA'), src.indexOf('const Faq')).matchAll(/'([^']+)'/g)].map(m => m[1]);
  expect(keys.length).toBeGreaterThan(50); expect([...keys, ...qa].filter(k => !en.includes(`'${k}':`))).toEqual([]);
});
