import { expect, test, type Page } from '@playwright/test'

// Written against whatever players dev/data holds, so nothing here names one.

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

test('overview lists players and records', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'EEG Season 8' })).toBeVisible()
  await expect(page.locator('a[href^="/players/"]').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Records' })).toBeVisible()
  await expect(page.getByText(/Stats collected/)).toBeVisible()
  expect(errors).toEqual([])
})

test('a player card opens their page', async ({ page }) => {
  await page.goto('/')
  const card = page.locator('main a[href^="/players/"]').first()
  const href = await card.getAttribute('href')
  await card.click()
  await expect(page).toHaveURL(href!)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(decodeURIComponent(href!.split('/').pop()!))
  await page.getByRole('link', { name: 'Mined', exact: true }).click()
  await expect(page).toHaveURL(/\?tab=mined$/)
})

test('leaderboards switch category and statistic', async ({ page }) => {
  await page.goto('/leaderboards')
  await expect(page.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 2, name: 'Time Played' })).toBeVisible()

  await page.getByRole('link', { name: 'Mined', exact: true }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Everything mined' })).toBeVisible()

  const stats = page.getByRole('list', { name: 'Statistics' })
  await page.getByPlaceholder(/Search/).fill('stone')
  const first = stats.getByRole('link').first()
  const name = (await first.locator('span').nth(1).textContent())!
  await first.click()
  await expect(page).toHaveURL(/stat=minecraft%3A/)
  await expect(page.getByRole('heading', { level: 2, name })).toBeVisible()
})

test('unknown pages and players say so', async ({ page }) => {
  await page.goto('/players/nobody-has-this-name')
  await expect(page.getByText('No such player')).toBeVisible()
  await page.goto('/nowhere')
  await expect(page.getByText('No such page')).toBeVisible()
})

test('the map tab works without stats', async ({ page }) => {
  await page.route('/data/stats.json', (route) => route.fulfill({ status: 500 }))
  await page.goto('/map')
  await expect(page.getByTitle('3D map of the world')).toHaveAttribute('src', '/map/')
})

test('the live badge shows whether the server is up', async ({ page }) => {
  await page.route('/status.json', (route) => route.fulfill({ json: { online: false } }))
  await page.goto('/')
  await expect(page.getByText('Offline', { exact: true })).toBeVisible()

  await page.unroute('/status.json')
  await page.route('/status.json', (route) =>
    route.fulfill({ json: { players: [{ uuid: '00000000-0000-0000-0000-000000000000', name: 'Someone' }] } }),
  )
  await page.reload()
  await expect(page.getByText('Online', { exact: true })).toBeVisible()
  await expect(page.getByText('1 playing')).toBeVisible()
})
