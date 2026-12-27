import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwind()],
  resolve: { alias: { '@engine': path.resolve(__dirname, '../engine/src/index.ts'), '@': path.resolve(__dirname, 'src') } },
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0 },
  test: { include: ['src/**/*.test.ts'] },
  server: { fs: { allow: ['..'] }, proxy: { '/api': { target: 'http://localhost:5041', changeOrigin: false }, '/ws': { target: 'ws://localhost:5041', ws: true, changeOrigin: false } } },
});
