import { defineConfig } from '@playwright/test';
/** 公開モードの画面テスト。./e2e-public.sh が、使い捨ての環境を立てて実行する */
export default defineConfig({ testDir: 'e2e-public', timeout: 60000, workers: 1, reporter: 'line', outputDir: '/tmp/pw', use: { baseURL: 'http://localhost:8080', viewport: { width: 1366, height: 768 }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] } });
