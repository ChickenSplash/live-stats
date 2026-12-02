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

/** What nginx passes on from the live-stats mod: one snapshot, then the stream ends. */
function stream(players: object[], update?: object) {
  const event = (name: string, data: object) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
  const body = event('snapshot', { players }) + (update ? event('update', { players: update }) : '')
  return { contentType: 'text/event-stream', body }
}

const someone = {
  uuid: '00000000-0000-0000-0000-000000000000',
  name: 'Someone',
  stats: { 'minecraft:custom': { 'minecraft:play_time': 20 * 3600 * 100_000, 'minecraft:jump': 1234567 } },
}

test('the live badge shows whether the server is up', async ({ page }) => {
  await page.route('/live/events', (route) => route.fulfill({ status: 204 }))
  await page.goto('/')
  await expect(page.getByText('Offline', { exact: true })).toBeVisible()

  await page.unroute('/live/events')
  await page.route('/live/events', (route) => route.fulfill(stream([someone])))
  await page.reload()
  await expect(page.getByText('Online', { exact: true })).toBeVisible()
  await expect(page.getByText('1 playing')).toBeVisible()
})

test('players online show the numbers from the live stream', async ({ page }) => {
  const errors = watchErrors(page)
  await page.route('/live/events', (route) => route.fulfill(stream([someone])))
  await page.goto('/')
  // Not in the saved stats at all, and far ahead on play time, so they lead the list.
  await page.getByRole('link', { name: /Someone/ }).first().click()
  await expect(page).toHaveURL(/\/players\/Someone/)
  await expect(page.getByText('1,234,567')).toBeVisible()
  // A made-up player has no skin to load.
  expect(errors.filter((e) => !e.includes('404'))).toEqual([])
})

test('live activity lists what players online are doing', async ({ page }) => {
  await page.route('/live/events', (route) => route.fulfill({ status: 204 }))
  await page.goto('/')
  await expect(page.getByText('The server is offline.')).toBeVisible()

  // The page reconnects when the stream ends and gets the same again, so the count keeps growing.
  const mined = { [someone.uuid]: { 'minecraft:mined': { 'minecraft:stone': 3 }, 'minecraft:custom': { 'minecraft:play_time': 1 } } }
  await page.unroute('/live/events')
  await page.route('/live/events', (route) => route.fulfill(stream([someone], mined)))
  await page.reload()
  const feed = page.locator('section', { hasText: 'Live Activity' }).last()
  await expect(feed.getByText('Mined')).toBeVisible()
  await expect(feed.getByText('Stone', { exact: true })).toBeVisible()
  await expect(feed.getByText(/^×\d+$/)).toBeVisible()
  // Play time ticking isn't news.
  await expect(feed.getByRole('listitem')).toHaveCount(1)
})
