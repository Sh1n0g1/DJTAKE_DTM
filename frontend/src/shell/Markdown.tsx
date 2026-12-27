import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkCjk from 'remark-cjk-friendly';
import remarkGfm from 'remark-gfm';

/** 「1~4小節、5~8小節」が取り消し線にならないよう、~ 1つは記号として扱わない */
const PLUGINS: any[] = [[remarkGfm, { singleTilde: false }], remarkCjk, remarkBreaks];
const PARTS: Components = {
  a: ({ href, children }) => /^(https?:|mailto:)/i.test(href ?? '') ? <a href={href} title={href} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>,
  // 回答に書かれた画像は読み込まない。外部への通信になるため、説明の文字だけを出す
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => <div className="overflow-x-auto"><table>{children}</table></div>,
};
/** AIの回答。HTMLタグは実行も表示の組み立てもせず、書かれた文字のまま出す */
export const Markdown = memo(({ text }: { text: string }) => <div className="md"><ReactMarkdown remarkPlugins={PLUGINS} components={PARTS}>{text}</ReactMarkdown></div>);
