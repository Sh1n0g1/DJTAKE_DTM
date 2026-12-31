import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// 音源の定義は大きいので、ログイン前のページと検索向けの説明文には数だけを埋め込む
const INSTRUMENTS = String(Object.keys(JSON.parse(readFileSync(path.resolve(__dirname, '../shared/instruments.json'), 'utf8'))).length);

export default defineConfig({
  plugins: [react(), tailwind(), { name: 'counts', transformIndexHtml: { order: 'pre', handler: h => h.replaceAll('__INSTRUMENTS__', INSTRUMENTS) } }],
  define: { __INSTRUMENTS__: INSTRUMENTS },
  resolve: { alias: { '@engine': path.resolve(__dirname, '../engine/src/index.ts'), '@': path.resolve(__dirname, 'src') } },
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0 },
  test: { include: ['src/**/*.test.ts'] },
  server: { fs: { allow: ['..'] }, proxy: { '/api': { target: 'http://localhost:5041', changeOrigin: false }, '/ws': { target: 'ws://localhost:5041', ws: true, changeOrigin: false } } },
});
