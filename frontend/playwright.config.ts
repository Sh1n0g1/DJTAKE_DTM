import { defineConfig } from '@playwright/test';
process.env.E2E_START ??= String(Date.now()); // 後片付け(cleanup.ts)が、これより前の素材に触れないようにする
export default defineConfig({
  testDir: 'e2e', globalTeardown: './e2e/cleanup.ts', timeout: 60000, workers: +(process.env.PW_WORKERS ?? 3), fullyParallel: true, reporter: 'line', outputDir: process.env.PW_OUT ?? 'test-results',
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:5041', viewport: { width: 1366, height: 768 }, screenshot: 'only-on-failure', permissions: ['microphone'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=user-gesture-required'] } },
});
