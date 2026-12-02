import { expect, test, type Page } from '@playwright/test'

// The statistics all arrive on one stream, which every test stands in for with made-up players.
// Names and icons are whatever dev/data holds (npm run collect).

type Stats = Record<string, Record<string, number>>

function player(name: string, n: number, online: boolean, stats: Stats) {
  return { uuid: `00000000-0000-0000-0000-00000000000${n}`, name, online, seen: Date.now() - 3 * 86_400_000, stats }
}

const hours = (h: number) => h * 3600 * 20
const steve = player('Steve', 1, true, {
  'minecraft:custom': { 'minecraft:play_time': hours(20), 'minecraft:jump': 1234567, 'minecraft:deaths': 3 },
  'minecraft:mined': { 'minecraft:stone': 500, 'minecraft:dirt': 40 },
})
const alex = player('Alex', 2, false, {
  'minecraft:custom': { 'minecraft:play_time': hours(5), 'minecraft:jump': 99 },
  'minecraft:mined': { 'minecraft:stone': 120 },
})

/** What the relay sends: one snapshot, optionally an update, then (here) the stream ends. */
function stream(players: object[], { online = true, update }: { online?: boolean; update?: object } = {}) {
  const event = (name: string, data: object) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
  const body = event('snapshot', { online, updated: Date.now(), players }) + (update ? event('update', { players: update }) : '')
  return { contentType: 'text/event-stream', body }
}

const serve = (page: Page, response: object) => page.route('/live/events', (route) => route.fulfill(response))

function watchErrors(page: Page) {
  const errors: string[] = []
  // Made-up players have no skins to load.
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

test('overview lists players and records', async ({ page }) => {
  const errors = watchErrors(page)
  await serve(page, stream([steve, alex]))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'EEG Season 8' })).toBeVisible()
  // Only whoever is on gets a card here; everyone is on the Players page.
  await expect(page.getByRole('link', { name: /Steve.*Online now/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Alex.*Seen/ })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Records' })).toBeVisible()
  await expect(page.getByText('Live from the server')).toBeVisible()
  expect(errors).toEqual([])
})

test('the players page lists everyone and searches by name', async ({ page }) => {
  await serve(page, stream([steve, alex]))
  await page.goto('/')
  await page.getByRole('link', { name: 'Players', exact: true }).click()
  await expect(page).toHaveURL('/players')
  await expect(page.getByRole('link', { name: /Steve.*Online now/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Alex.*Seen 3 days ago/ })).toBeVisible()

  await page.getByPlaceholder('Search 2 players').fill('ale')
  await expect(page.getByRole('link', { name: /Steve/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Alex/ })).toBeVisible()
  await page.getByPlaceholder('Search 2 players').fill('zzz')
  await expect(page.getByText('No match')).toBeVisible()
})

test('a player card opens their page', async ({ page }) => {
  await serve(page, stream([steve, alex]))
  await page.goto('/players')
  await page.getByRole('link', { name: /Alex.*Seen/ }).click()
  await expect(page).toHaveURL('/players/Alex')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alex')
  await page.getByRole('link', { name: 'Mined', exact: true }).click()
  await expect(page).toHaveURL(/\?tab=mined$/)
  await expect(page.getByRole('link', { name: 'Stone 120' })).toBeVisible()
})

test('leaderboards switch category and statistic', async ({ page }) => {
  await serve(page, stream([steve, alex]))
  await page.goto('/leaderboards')
  await expect(page.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 2, name: 'Time Played' })).toBeVisible()

  await page.getByRole('link', { name: 'Mined', exact: true }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Everything mined' })).toBeVisible()

  await page.getByPlaceholder(/Search/).fill('stone')
  await page.getByRole('list', { name: 'Statistics' }).getByRole('link', { name: /Stone/ }).click()
  await expect(page).toHaveURL(/stat=minecraft%3Astone/)
  await expect(page.getByRole('heading', { level: 2, name: 'Stone' })).toBeVisible()
  await expect(page.getByRole('paragraph').getByText('620')).toBeVisible()
})

test('unknown pages and players say so', async ({ page }) => {
  await serve(page, stream([steve]))
  await page.goto('/players/nobody-has-this-name')
  await expect(page.getByText('No such player')).toBeVisible()
  await page.goto('/nowhere')
  await expect(page.getByText('No such page')).toBeVisible()
})

test('without the stream the stats say so and the map still works', async ({ page }) => {
  await serve(page, { status: 204 })
  await page.goto('/')
  await expect(page.getByText("Couldn't load the stats")).toBeVisible()
  await page.goto('/map')
  await expect(page.getByTitle('3D map of the world')).toHaveAttribute('src', '/map/')
})

test('the live badge shows whether the server is up', async ({ page }) => {
  // Down: the relay still has everyone's statistics, with nobody on.
  await serve(page, stream([{ ...steve, online: false }, alex], { online: false }))
  await page.goto('/')
  await expect(page.getByText('Offline', { exact: true })).toBeVisible()
  await expect(page.getByText(/Server offline · stats as of/)).toBeVisible()
  await expect(page.getByText('Nobody is on right now.')).toBeVisible()

  await page.unroute('/live/events')
  await serve(page, stream([steve, alex]))
  await page.reload()
  await expect(page.getByText('Online', { exact: true })).toBeVisible()
  await expect(page.getByText('1 playing')).toBeVisible()
})

test('numbers follow the stream', async ({ page }) => {
  const errors = watchErrors(page)
  const jumped = { [steve.uuid]: { 'minecraft:custom': { 'minecraft:jump': 1234999 } } }
  await serve(page, stream([steve, alex], { update: jumped }))
  await page.goto('/players/Steve')
  await expect(page.getByText('1,234,999')).toBeVisible()
  expect(errors).toEqual([])
})

test('live activity lists what players online are doing', async ({ page }) => {
  await serve(page, stream([{ ...steve, online: false }], { online: false }))
  await page.goto('/')
  await expect(page.getByText('The server is offline.')).toBeVisible()

  // The page reconnects when the stream ends and gets the same again: the snapshot puts the
  // count back and the update raises it, so it reads as mining three more each time.
  const mined = { [steve.uuid]: { 'minecraft:mined': { 'minecraft:stone': 503 }, 'minecraft:custom': { 'minecraft:play_time': hours(20) + 20 } } }
  await page.unroute('/live/events')
  await serve(page, stream([steve], { update: mined }))
  await page.reload()
  const feed = page.locator('section', { hasText: 'Live Activity' }).last()
  await expect(feed.getByText('Mined')).toBeVisible()
  await expect(feed.getByText('Stone', { exact: true })).toBeVisible()
  await expect(feed.getByText(/^×\d+$/)).toBeVisible()
  // Play time ticking isn't news.
  await expect(feed.getByRole('listitem')).toHaveCount(1)
})
