import { defineConfig, devices } from '@playwright/test'

// Runs against the local stack (dev/docker-compose.yml) and whatever is in dev/data:
// npx playwright test
export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:8097',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
})
