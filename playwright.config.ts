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
  // Muted: the page plays the game's click on every click (src/lib/click.ts), and headless
  // browsers still play sound out loud.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--mute-audio'] } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: { firefoxUserPrefs: { 'media.volume_scale': '0.0' } } } },
    { name: 'phone', use: { ...devices['Pixel 7'], launchOptions: { args: ['--mute-audio'] } } },
  ],
})
