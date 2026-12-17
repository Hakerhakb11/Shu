import { defineConfig } from '@playwright/test';

const live = process.env.STOREFRONT_URL;
const baseURL = live ?? 'http://127.0.0.1:5193';

export default defineConfig({
  testDir: './tests',
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.BROWSER_PATH },
  },
  webServer: live ? undefined : {
    command: 'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 5193 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
  },
});
