import {defineConfig} from '@playwright/test';
import {existsSync} from 'node:fs';
export default defineConfig({
  testDir:'tests/e2e',workers:1,timeout:60_000,
  use:{baseURL:'http://localhost:3100',browserName:'chromium',
    launchOptions:{executablePath:existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined}},
  webServer:{command:'mkdir -p apps/web/.next/standalone/apps/web/.next && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/ && node apps/web/.next/standalone/apps/web/server.js',
    url:'http://localhost:3100/api/health',timeout:30_000,
    env:{PORT:'3100',HOSTNAME:'127.0.0.1',HYDRA_WEB_ORIGIN:'http://localhost:3100'}},
});
