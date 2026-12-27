import { expect, test, type Locator, type Page } from '@playwright/test'

// The statistics all arrive on one stream, which every test stands in for with made-up players.
// Names and icons are whatever the site being tested has (the mod's config/live-stats, or dev/data).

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

type Row = { id: number; uuid: string; name: string; type: string; stat: string; amount: number; at: number }
const row = (id: number, who: { uuid: string; name: string }, type: string, stat: string, amount: number): Row => ({
  id, uuid: who.uuid, name: who.name, type, stat, amount, at: Date.now() - (100 - id) * 60_000,
})

/** One of the mod's once-a-second samples of how the server is coping. */
const sample = (changes: object = {}) => ({
  at: Date.now(), tps: 19.6, target: 20, mspt: 12.5, msptMax: 48, paused: false, cpu: 0.25, cores: 20,
  heapUsed: 6 * 2 ** 30, heapCommitted: 8 * 2 ** 30, heapMax: 16 * 2 ** 30, rss: 10 * 2 ** 30, memTotal: 20 * 2 ** 30,
  gcMs: 3, players: 2, chunks: 1800, entities: 950, ...changes,
})

/** What the relay sends: one snapshot, then optionally more events, then (here) the stream ends. */
function stream(
  players: object[],
  {
    online = true,
    activity = [] as Row[],
    update,
    then,
    perf = [] as object[],
    events = [] as [string, object][],
    chat = [] as object[],
    mobs = [] as object[],
  }: {
    online?: boolean
    activity?: Row[]
    update?: object
    then?: Row
    perf?: object[]
    events?: [string, object][]
    chat?: object[]
    mobs?: object[]
  } = {},
) {
  const event = (name: string, data: object) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
  const body =
    event('snapshot', { online, updated: Date.now(), players, mobs, activity, perf, chat }) +
    (update ? event('update', { players: update }) : '') +
    (then ? event('activity', then) : '') +
    events.map(([name, data]) => event(name, data)).join('')
  return { contentType: 'text/event-stream', body }
}

const serve = (page: Page, response: object) => page.route('/live/events', (route) => route.fulfill(response))

/** What the site calls itself, as the server's settings say (GET /api/site). */
const SITE = {
  name: 'EEG', tagline: 'Season 8 · Survival', kicker: 'Survival server', heading: 'EEG Season 8',
  address: 'eeg.example.org', description: 'Player statistics', url: 'https://eeg.example.org', map: true, mirror: false,
}
const serveSite = (page: Page, changes: object = {}) => page.route('/api/site', (route) => route.fulfill({ json: { ...SITE, ...changes } }))

test.beforeEach(async ({ page }) => {
  await serveSite(page)
})

/** Follows a link in the main menu: the header's tabs, or on a phone the sidebar they move into. */
async function go(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Menu', exact: true })
  if (await menu.isVisible()) {
    await menu.click()
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name, exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden()
  } else {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click()
  }
}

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
  await go(page, 'Players')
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
  await page.getByRole('link', { name: 'Statistics', exact: true }).click()
  await page.getByRole('link', { name: 'Mined', exact: true }).click()
  await expect(page).toHaveURL(/\?view=stats&tab=mined$/)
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
  // Whichever badge is showing: the sidebar's on a wide screen, the header's on a phone.
  const shown = (text: string) => page.getByText(text, { exact: true }).locator('visible=true')
  await expect(shown('Offline')).toBeVisible()
  await expect(page.getByText(/Server offline · stats as of/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Online now' })).toHaveCount(0)

  await page.unroute('/live/events')
  await serve(page, stream([steve, alex]))
  await page.reload()
  await expect(shown('Online')).toBeVisible()
  await expect(page.getByText('1 playing').locator('visible=true')).toBeVisible()
})

test('numbers follow the stream', async ({ page }) => {
  const errors = watchErrors(page)
  const jumped = { [steve.uuid]: { 'minecraft:custom': { 'minecraft:jump': 1234999 } } }
  await serve(page, stream([steve, alex], { update: jumped }))
  await page.goto('/players/Steve?view=stats')
  await expect(page.getByText('1,234,999')).toBeVisible()
  expect(errors).toEqual([])
})

test('live activity shows the feed the relay keeps', async ({ page }) => {
  await serve(page, stream([{ ...steve, online: false }], { online: false }))
  await page.goto('/')
  await expect(page.getByText('Nothing has happened yet.')).toBeVisible()

  // Rows already recorded come with the snapshot; a row that grows is replaced where it is.
  const feed = page.locator('section', { hasText: 'Live Activity' }).last()
  await page.unroute('/live/events')
  await serve(page, stream([steve], {
    activity: [row(2, steve, 'minecraft:mined', 'minecraft:stone', 3), row(1, steve, 'join', '', 1)],
    then: row(2, steve, 'minecraft:mined', 'minecraft:stone', 7),
  }))
  await page.reload()
  await expect(feed.getByRole('listitem')).toHaveCount(2)
  await expect(feed.getByRole('listitem').first()).toContainText('Mined')
  await expect(feed.getByRole('listitem').first()).toContainText('Stone')
  await expect(feed.getByRole('listitem').first()).toContainText('×7')
  await expect(feed.getByRole('listitem').last()).toContainText('joined the server')
})

test('the activity page graphs a statistic over time and pages through the feed', async ({ page }) => {
  const errors = watchErrors(page)
  const hour = Math.floor(Date.now() / 3_600_000)
  const asked: string[] = []
  await page.route('**/api/history?*', (route) => {
    asked.push(new URL(route.request().url()).search)
    return route.fulfill({
      json: {
        hours: [[hour - 30, steve.uuid, 40], [hour - 2, steve.uuid, 25], [hour - 2, alex.uuid, 10]],
        caughtUp: [],
        since: (hour - 200) * 3_600_000,
      },
    })
  })
  // A full first page, so there is an older one to ask for.
  const firstPage = Array.from({ length: 50 }, (_, i) => row(90 - i, alex, 'minecraft:custom', 'minecraft:jump', 1))
  await page.route('**/api/activity?*', (route) => {
    const before = new URL(route.request().url()).searchParams.get('before')
    return route.fulfill({ json: { rows: before ? [row(5, alex, 'minecraft:crafted', 'minecraft:torch', 8)] : firstPage } })
  })
  await serve(page, stream([steve, alex], { activity: [row(95, steve, 'minecraft:mined', 'minecraft:stone', 3)] }))

  await page.goto('/leaderboards/mined?stat=minecraft:stone')
  await page.getByRole('link', { name: 'History', exact: true }).click()
  await expect(page).toHaveURL(/\/activity\?cat=mined&stat=minecraft%3Astone/)
  // The request follows the page a moment later.
  await expect.poll(() => asked.at(-1)).toContain('type=minecraft%3Amined&')
  expect(asked.at(-1)).toContain('key=minecraft%3Astone')

  // 40 + 25 + 10 in the period, split by player in the legend.
  const history = page.locator('section', { hasText: 'History' }).first()
  await expect(history.getByText('75', { exact: true })).toBeVisible()
  await expect(history.getByRole('button', { name: /Steve\s*65/ })).toBeVisible()
  await expect(history.getByRole('img', { name: /Bar chart/ })).toBeVisible()
  await history.getByRole('button', { name: /Alex/ }).click()
  await expect(history.getByText('65', { exact: true }).first()).toBeVisible()

  const feed = page.locator('section', { hasText: 'Everything that happened' }).last()
  await expect(feed.getByRole('listitem')).toHaveCount(51)
  await expect(feed.getByRole('listitem').first()).toContainText('Steve')
  await feed.getByRole('button', { name: 'Load older' }).click()
  await expect(feed.getByRole('listitem').last()).toContainText('Torch')
  await expect(feed.getByRole('button', { name: 'Load older' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the history dropdowns are the site\'s own and choose from the keyboard too', async ({ page }) => {
  await page.route('**/api/history?*', (route) => route.fulfill({ json: { hours: [], caughtUp: [], since: Date.now() } }))
  await page.route('**/api/activity?*', (route) => route.fulfill({ json: { rows: [] } }))
  await serve(page, stream([steve, alex]))
  await page.goto('/activity?cat=mined&stat=minecraft:stone')
  await expect(page.locator('select')).toHaveCount(0)

  // A week by the hour unless told otherwise.
  await expect(page.getByRole('button', { name: /^Period/ })).toHaveText(/Last 7 days/)
  await expect(page.getByRole('button', { name: /^Each bar is/ })).toHaveText(/Per hour/)
  await page.getByRole('button', { name: /^Period/ }).click()
  await page.getByRole('option', { name: 'Last 30 days' }).click()
  await expect(page).toHaveURL(/period=30d/)
  await expect(page.getByRole('button', { name: /^Each bar is/ })).toHaveText(/Per day/)
  await expect(page.getByRole('listbox')).toHaveCount(0)

  const each = page.getByRole('button', { name: /^Each bar is/ })
  await expect(each).toHaveText(/Per day/)
  await each.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/by=week/)
  await expect(each).toHaveText(/Per week/)

  // General has no "everything", so changing to it lands on play time.
  await page.getByRole('button', { name: /^Category/ }).click()
  await page.getByRole('option', { name: 'General' }).click()
  await expect(page.getByRole('button', { name: /^Statistic/ })).toHaveText(/Time played/i)

  await page.getByRole('button', { name: /^Whose activity/ }).click()
  await page.getByRole('option', { name: 'Alex' }).click()
  await expect(page.getByRole('button', { name: /^Whose activity/ })).toHaveText(/Alex/)
})

test('the graph grows as the stream brings more, without asking again', async ({ page }) => {
  const hour = Math.floor(Date.now() / 3_600_000)
  let asked = 0
  await page.route('**/api/history?*', (route) => {
    asked++
    return route.fulfill({ json: { hours: [[hour, steve.uuid, 40]], caughtUp: [], since: (hour - 200) * 3_600_000 } })
  })
  await page.route('**/api/activity?*', (route) => route.fulfill({ json: { rows: [] } }))
  // The stream ends after each snapshot and the page reconnects: the second time, Steve has mined 7 more.
  let opened = 0
  const more = { ...steve, stats: { ...steve.stats, 'minecraft:mined': { 'minecraft:stone': 507, 'minecraft:dirt': 40 } } }
  await page.route('/live/events', (route) => route.fulfill(stream([opened++ ? more : steve, alex])))
  await page.goto('/activity?cat=mined&stat=minecraft:stone')
  const history = page.locator('section', { hasText: 'History' }).first()
  await expect(history.getByRole('button', { name: /Steve\s*40/ })).toBeVisible()
  await expect(history.getByRole('button', { name: /Steve\s*47/ })).toBeVisible()
  expect(asked).toBe(1)
})

test('a row that turns up in the feed flashes green; those already there stay still', async ({ page }) => {
  // The second connection brings a newer row, as if it had just happened.
  let opened = 0
  const first = row(2, steve, 'minecraft:mined', 'minecraft:stone', 3)
  await page.route('/live/events', (route) =>
    route.fulfill(stream([steve], { activity: [first], then: opened++ ? row(3, steve, 'minecraft:crafted', 'minecraft:torch', 4) : undefined })),
  )
  await page.goto('/')
  const feed = page.locator('section', { hasText: 'Live Activity' }).last()
  await expect(feed.getByRole('listitem')).toHaveCount(1)
  const rows = feed.getByRole('listitem').getByRole('link')
  const flashing = (link: Locator) => link.evaluate((el) => el.getAnimations().length > 0)
  expect(await flashing(rows.first())).toBe(false)
  await expect(feed.getByRole('listitem')).toHaveCount(2)
  await expect(rows.first()).toContainText('Torch')
  expect(await flashing(rows.first())).toBe(true)
  expect(await flashing(rows.last())).toBe(false)
  // Text that takes its colour from the row fades with it, rather than staying green and snapping back.
  await page.waitForTimeout(500)
  const [whole, amount] = await rows.first().evaluate((el) => [el, el.querySelector('.num')!].map((e) => getComputedStyle(e).color))
  expect(amount).toBe(whole)
})

test('a row that has just turned up flashes once, even when another jumps above it', async ({ page }) => {
  // The second connection brings a new row; the third, an older row that has grown and goes on top.
  let opened = 0
  const stone = row(2, steve, 'minecraft:mined', 'minecraft:stone', 3)
  const torch = row(3, steve, 'minecraft:crafted', 'minecraft:torch', 4)
  const grown = { ...stone, amount: 9, at: Date.now() }
  await page.route('/live/events', (route) => {
    const n = opened++
    route.fulfill(n === 0 ? stream([steve], { activity: [stone] }) : n === 1 ? stream([steve], { activity: [stone], then: torch }) : stream([steve], { activity: [grown, torch] }))
  })
  await page.goto('/')
  const feed = page.locator('section', { hasText: 'Live Activity' }).last()
  const rows = feed.getByRole('listitem').getByRole('link')
  await expect(rows.first()).toContainText('Torch')
  // Mark the flash it started with, so one started again would show up as unmarked.
  await rows.first().evaluate((el) => [el, ...el.querySelectorAll('*')].flatMap((e) => e.getAnimations()).forEach((a) => (a.id = 'first')))
  await expect(rows.first()).toContainText('Stone')
  await expect(rows.first()).toContainText('9')
  const again = await rows.last().evaluate((el) => [el, ...el.querySelectorAll('*')].flatMap((e) => e.getAnimations()).filter((a) => a.id !== 'first').length)
  expect(again).toBe(0)
})

test('the category tabs never scroll sideways', async ({ page }) => {
  await serve(page, stream([steve, alex]))
  await page.goto('/leaderboards')
  const tabs = page.getByRole('navigation', { name: 'Categories' })
  await expect(tabs.getByRole('link')).toHaveCount(9)
  expect(await tabs.evaluate((nav) => nav.scrollWidth <= nav.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('the performance page shows live figures and how the server coped', async ({ page }) => {
  const errors = watchErrors(page)
  const minute = Math.floor(Date.now() / 60_000)
  const asked: string[] = []
  await page.route('**/api/perf?*', (route) => {
    asked.push(new URL(route.request().url()).search)
    const bucket = (m: number, tps: number | null, tpsMin: number | null) => ({
      minute: m, samples: 60, ticking: tps === null ? 0 : 60, tps, tpsMin, mspt: tps === null ? null : 10, msptMax: tps === null ? null : 40,
      cpu: 0.2, cpuMax: 0.3, heap: 5 * 2 ** 30, heapMax: 6 * 2 ** 30, rss: 9 * 2 ** 30, rssMax: 9 * 2 ** 30, gcMs: 2, players: 2, chunks: 1700, entities: 900,
    })
    return route.fulfill({ json: { step: 1, since: (minute - 100) * 60_000, rows: [bucket(minute - 3, 18, 12.5), bucket(minute - 2, 20, 19), bucket(minute - 1, null, null)] } })
  })
  await page.route('**/api/uptime?*', (route) =>
    route.fulfill({ json: { step: 1, since: (minute - 100) * 60_000, rows: [[minute - 3, 60, 0], [minute - 2, 60, 0], [minute - 1, 0, 60]] } }),
  )
  await serve(page, stream([steve, alex], { perf: [sample({ at: Date.now() - 1000, tps: 20 }), sample()] }))
  await page.goto('/')
  await go(page, 'Performance')
  await expect(page).toHaveURL('/performance')
  await expect(page.getByRole('status').getByText('Server running')).toBeVisible()

  const live = page.getByRole('list', { name: 'Live figures' })
  await expect(live.getByRole('button', { name: /Tick rate\s*19\.6/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(live.getByRole('button', { name: /CPU\s*25%/ })).toBeVisible()
  await expect(live.getByRole('button', { name: /Memory\s*6\.0 GiB/ })).toBeVisible()

  // The last hour by the minute: averaged over the samples that were ticking, the paused minute left out.
  await expect.poll(() => asked.at(-1)).toContain('step=1')
  const history = page.locator('section', { hasText: 'Over time' })
  const summary = history.getByText(/average/)
  await expect(summary).toHaveText(/^19\.0\s*average tick rate · lowest 12\.5$/)
  // Under the bars, whether the server was running, paused or off.
  await expect(history.getByLabel(/the server's state/)).toHaveText(/Running\s*Paused, nobody on\s*Off/)

  // A tile picks what the chart shows.
  await live.getByRole('button', { name: /CPU/ }).click()
  await expect(page).toHaveURL(/metric=cpu/)
  await expect(summary).toHaveText(/^20%\s*average cpu · highest 30%$/)

  // The last two minutes come from the stream, without asking the relay.
  const before = asked.length
  await page.getByRole('button', { name: /^Period/ }).click()
  await page.getByRole('option', { name: 'Last 2 minutes' }).click()
  await expect(page).toHaveURL(/period=live/)
  await expect(history.getByRole('img', { name: /Bar chart/ })).toBeVisible()
  expect(asked.length).toBe(before)
  expect(errors).toEqual([])
})

test('the performance page says so while the server is offline', async ({ page }) => {
  await page.route('**/api/perf?*', (route) => route.fulfill({ json: { step: 1, since: null, rows: [] } }))
  await serve(page, stream([{ ...steve, online: false }], { online: false }))
  await page.goto('/performance')
  await expect(page.getByRole('status').getByText('Server off')).toBeVisible()
  await expect(page.getByText('The server is offline')).toBeVisible()
  await expect(page.getByText('Nothing recorded in this period.')).toBeVisible()
})

test('on a phone the menu is a sidebar', async ({ page }, info) => {
  test.skip(!info.project.name.includes('phone'), 'phones only')
  await serve(page, stream([steve, alex]))
  await page.goto('/')
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  const button = page.getByRole('button', { name: 'Menu', exact: true })
  // As tall as the live badge beside it.
  const badge = page.getByRole('banner').getByText('Online', { exact: true }).locator('visible=true').locator('..')
  expect((await button.boundingBox())!.height).toBe((await badge.boundingBox())!.height)
  await button.click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  // In from the left, where it sits on a wide screen.
  await expect.poll(async () => Math.round((await menu.boundingBox())!.x)).toBe(0)
  await expect(menu.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page')
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await go(page, 'Leaderboards')
  await expect(page).toHaveURL('/leaderboards')
})

test('on a wide screen the sidebar stays beside the page', async ({ page }, info) => {
  test.skip(info.project.name.includes('phone'), 'wide screens only')
  await serve(page, stream([steve, alex]))
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeHidden()
  const sidebar = page.getByRole('complementary')
  await expect(sidebar.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page')
  expect((await sidebar.boundingBox())!.x).toBe(0)
  // The page sits beside it, not under it.
  const main = await page.getByRole('main').boundingBox()
  expect(main!.x).toBeGreaterThanOrEqual((await sidebar.boundingBox())!.width)
})

/** An item as the mod sends it, its tooltip being its name and any further lines. */
const item = (id: string, count: number, name: string, more: object = {}, lines: object[][] = []) => ({
  id, count, tooltip: [[{ text: name, colour: '#ffffff' }], ...lines], ...more,
})
const sword = item('minecraft:diamond_sword', 1, 'Diamond Sword', { damage: 100, maxDamage: 1561, glint: true }, [
  [{ text: 'Sharpness V', colour: '#aaaaaa' }],
])
const carrying = {
  ...steve,
  inventory: {
    selected: 1, health: 15, maxHealth: 20, food: 18, level: 12, progress: 0.5,
    slots: { '0': sword, '1': item('minecraft:cobblestone', 64, 'Cobblestone'), head: item('minecraft:iron_helmet', 1, 'Iron Helmet') },
  },
}

test("a player's page opens on what they carry, with each item's tooltip", async ({ page }) => {
  const errors = watchErrors(page)
  await serve(page, stream([carrying, alex]))
  await page.goto('/players/Steve')
  await expect(page.getByRole('link', { name: 'Inventory', exact: true })).toHaveAttribute('aria-current', 'page')
  const vitals = page.getByRole('list', { name: 'Vitals' })
  await expect(vitals).toContainText('15 / 20')
  await expect(vitals).toContainText('18 / 20')
  await expect(vitals).toContainText('50% to level 13')
  // What's in hand is described to start with; a single item has no count shown.
  await expect(page.getByRole('heading', { level: 3, name: 'Cobblestone' })).toBeVisible()
  await expect(page.getByText('64 in the stack · in hand')).toBeVisible()
  await page.getByRole('button', { name: 'Diamond Sword' }).hover()
  await expect(page.getByRole('heading', { level: 3, name: 'Diamond Sword' })).toBeVisible()
  await expect(page.getByText('Sharpness V')).toBeVisible()
  await expect(page.getByText('Durability 1,461 / 1,561')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Iron Helmet' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(errors).toEqual([])
})

test('inventories follow the stream, counts flashing as they change', async ({ page }) => {
  // The second connection brings changes, as if they had just happened.
  let opened = 0
  const changes = { selected: 1, health: 15, maxHealth: 20, food: 18, level: 12, progress: 0.5, slots: { '0': null, '1': item('minecraft:cobblestone', 63, 'Cobblestone'), '2': item('minecraft:torch', 5, 'Torch') } }
  await page.route('/live/events', (route) =>
    route.fulfill(stream([carrying], { events: opened++ ? [['inventory', { uuid: steve.uuid, inventory: changes }]] : [] })),
  )
  await page.goto('/players/Steve')
  await expect(page.getByRole('button', { name: 'Cobblestone, 64' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cobblestone, 63' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Torch, 5' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Diamond Sword' })).toHaveCount(0)
  // The changed count and the new stack are both caught mid-flash.
  for (const count of ['63', '5']) {
    const flashing = await page.getByText(count, { exact: true }).evaluate((el) => el.getAnimations().length > 0)
    expect(flashing).toBe(true)
  }
})

test('the statistics are a tab away on a player page', async ({ page }) => {
  await serve(page, stream([carrying]))
  await page.goto('/players/Steve')
  await page.getByRole('link', { name: 'Statistics', exact: true }).click()
  await expect(page).toHaveURL(/view=stats/)
  await expect(page.getByRole('navigation', { name: 'Categories' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Vitals' })).toHaveCount(0)
})

// The chat: lines from the stream, and the relay's sign-in and sending stood in for.
const said = (id: number, who: { uuid: string; name: string }, text: string, kind = 'chat') => ({
  id, at: Date.now() - (50 - id) * 60_000, kind, uuid: who.uuid, name: who.name, text,
})
const server = (id: number, runs: object[]) => ({ id, at: Date.now() - (50 - id) * 60_000, kind: 'game', runs })
const chatLines = [
  server(1, [{ text: 'Steve joined the game', colour: '#ffff55' }]),
  said(2, steve, 'anyone up for the nether?'),
  said(3, alex, 'from my phone', 'web'),
  server(4, [{ text: 'Steve was slain by Zombie' }]),
]

/** The relay's chat endpoints: who's signed in, and what was sent. */
async function chatApi(page: Page, { player = null as null | object, link = undefined as undefined | [number, object] } = {}) {
  const sent: string[] = []
  let me = player
  await page.route('/api/chat/me', (route) => route.fulfill({ json: { player: me, open: true } }))
  await page.route('/api/chat/link', (route) => {
    const [status, json] = link ?? [404, { error: 'That link has expired or was already used. Type /web in game for a new one.' }]
    if (status === 200) me = (json as { player: object }).player
    return route.fulfill({ status, json })
  })
  await page.route('/api/chat/send', (route) => {
    sent.push(route.request().postDataJSON().text)
    return route.fulfill({ json: {} })
  })
  await page.route('/api/chat/signout', (route) => {
    me = null
    return route.fulfill({ json: { player: null } })
  })
  return sent
}

test('the chat shows what was said, live, and how to join in', async ({ page }) => {
  const errors = watchErrors(page)
  await chatApi(page)
  await serve(page, stream([steve, alex], { chat: chatLines, events: [['chat', said(5, steve, 'just now')]] }))
  await page.goto('/')
  await go(page, 'Chat')
  await expect(page).toHaveURL('/chat')
  const log = page.getByRole('list', { name: 'Chat' })
  await expect(log.getByText('Steve joined the game')).toBeVisible()
  await expect(log.getByText('anyone up for the nether?')).toBeVisible()
  await expect(log.getByText('Steve was slain by Zombie')).toBeVisible()
  await expect(log.getByText('just now')).toBeVisible()
  // Said on the site, and marked so.
  await expect(log.getByRole('listitem').filter({ hasText: 'from my phone' }).getByText('web', { exact: true })).toBeVisible()
  await expect(log.getByRole('link', { name: 'Steve' }).first()).toHaveAttribute('href', '/players/Steve')
  // Nobody signed in: read-only, with how to sign in.
  await expect(page.getByText('type /web in game')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(errors).toEqual([])
})

test("signing in with /web's link, then writing in the chat", async ({ page }) => {
  const sent = await chatApi(page, { link: [200, { player: { uuid: steve.uuid, name: 'Steve' } }] })
  await serve(page, stream([steve, alex], { chat: chatLines }))
  await page.goto('/chat#link=abc123')
  await expect(page.getByRole('status')).toContainText('signed in as Steve')
  // The code is spent, so it leaves the address.
  await expect(page).toHaveURL('/chat')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('hello from the site')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect(sent).toEqual(['hello from the site'])
  // Signing out is on Settings, under Account, not beside the box.
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
  await page.goto('/settings')
  const account = page.getByRole('region', { name: 'Account' })
  await expect(account).toContainText('Signed in as')
  await expect(account).toContainText('Steve')
  await account.getByRole('button', { name: 'Sign out' }).click()
  await expect(account).toContainText('Not signed in')
  await page.goto('/chat')
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0)
  await expect(page.getByText('type /web in game')).toBeVisible()
})

test('a used or expired link says so', async ({ page }) => {
  await chatApi(page)
  await serve(page, stream([steve], { chat: chatLines }))
  await page.goto('/chat#link=old')
  await expect(page.getByRole('alert')).toContainText('expired or was already used')
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0)
})

test('while the server is offline the chat is read-only', async ({ page }) => {
  await chatApi(page, { player: { uuid: steve.uuid, name: 'Steve' } })
  await serve(page, stream([{ ...steve, online: false }], { online: false, chat: chatLines }))
  await page.goto('/chat')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeDisabled()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveAttribute('placeholder', /offline/)
  await expect(page.getByText('anyone up for the nether?')).toBeVisible()
})

// Named mobs: the live-stats mod follows them as it does players.
function namedMob(n: number, name: string, type: string, changes: object = {}) {
  const id = `10000000-0000-0000-0000-00000000000${n}`
  return {
    id, uuid: id, name, named: true, names: [{ name, at: Date.now() - 86_400_000 }], type, types: [{ type, at: Date.now() - 86_400_000 }],
    first: Date.now() - 86_400_000, seen: Date.now() - 3_600_000, loaded: false, bucket: false, gone: false,
    dim: 'minecraft:overworld', pos: [10, 64, -20], health: 20, maxHealth: 20, baby: false,
    stats: { 'minecraft:custom': { 'live-stats:time_active': hours(2), 'minecraft:walk_one_cm': 123_400, 'minecraft:jump': 7 } },
    ...changes,
  }
}
const bob = namedMob(1, 'Bob', 'minecraft:villager', {
  loaded: true, profession: 'minecraft:librarian', tier: 2,
  types: [{ type: 'minecraft:zombie_villager', at: 1 }, { type: 'minecraft:villager', at: 2 }],
})
const polly = namedMob(2, 'Polly', 'minecraft:parrot', {
  death: { at: Date.now() - 600_000, message: 'Polly was slain by Zombie', by: { type: 'minecraft:zombie' } },
  stats: { 'minecraft:custom': { 'minecraft:deaths': 1 }, 'minecraft:killed_by': { 'minecraft:zombie': 1 } },
})
const kevin = namedMob(3, 'Kevin', 'minecraft:villager')

test('named mobs go by kind, then a kind lists its mobs, then a mob has its page', async ({ page }) => {
  const errors = watchErrors(page)
  await serve(page, stream([steve], { mobs: [bob, polly, kevin] }))
  await page.goto('/')
  await go(page, 'Mobs')
  await expect(page.getByRole('heading', { name: 'Mobs', level: 1 })).toBeVisible()
  const villagers = page.getByRole('link', { name: /Villager/ })
  await expect(villagers).toContainText('Bob, Kevin')
  await villagers.click()
  await expect(page).toHaveURL(/\/mobs\/villager$/)
  // The active one first.
  await expect(page.getByRole('main').getByRole('link').nth(1)).toContainText('Bob')
  await page.getByRole('link', { name: /Bob/ }).click()
  await expect(page.getByRole('heading', { name: 'Bob', level: 1 })).toBeVisible()
  await expect(page.getByText('Apprentice Librarian')).toBeVisible()
  await expect(page.getByText('Zombie Villager → Villager')).toBeVisible()
  await expect(page.getByText('1.2 km').first()).toBeVisible()
  expect(errors).toEqual([])
})

test('a dead mob says how it died, and its statistics follow the stream', async ({ page }) => {
  await serve(page, stream([steve], { mobs: [bob, polly], events: [['mobs', { mobs: { [bob.id]: { stats: { 'minecraft:custom': { 'minecraft:jump': 50 } } } } }]] }))
  await page.goto(`/mobs/parrot/${polly.id}`)
  await expect(page.getByText('Polly was slain by Zombie')).toBeVisible()
  await page.getByRole('link', { name: 'Killed by' }).click()
  await expect(page.getByText('Zombie', { exact: true })).toBeVisible()
  await page.goto(`/mobs/villager/${bob.id}`)
  await expect(page.getByText('50', { exact: true }).first()).toBeVisible()
})

test('with no named mobs the page says how to get some', async ({ page }) => {
  await serve(page, stream([steve]))
  await page.goto('/mobs')
  await expect(page.getByText('No named mobs yet')).toBeVisible()
})

/** A tenth of a second of silence, as a WAV file. */
function silentWav(): Buffer {
  const samples = 4410
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(44100, 24)
  wav.writeUInt32LE(88200, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  return wav
}

test('a click plays the game\'s click sound, unless turned off', async ({ page }) => {
  await page.addInitScript(() => {
    const played: number[] = []
    ;(window as unknown as { played: number[] }).played = played
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
      played.push(Date.now())
      return start.apply(this, args)
    }
  })
  // The game's sound can't live in this repo (Mojang's), so a made-up silent one stands in for it.
  await page.route('/data/sounds/click.ogg', (route) => route.fulfill({ contentType: 'audio/wav', body: silentWav() }))
  await serve(page, stream([steve, alex]))
  await page.goto('/players')
  const played = () => page.evaluate(() => (window as unknown as { played: number[] }).played.length)
  await page.getByRole('link', { name: /Alex/ }).click()
  await expect.poll(played).toBe(1)
  // The switch is on the Settings page, for everyone.
  await go(page, 'Settings')
  const toggle = page.getByRole('button', { name: 'Click sounds' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  const before = await played()
  await toggle.click()
  await page.waitForTimeout(300)
  // Turning it back on is silent; the next click isn't.
  expect(await played()).toBe(before)
})

test('the site goes by its own name, and only shows a map when there is one', async ({ page }) => {
  await page.unroute('/api/site')
  await serveSite(page, { name: 'Blocky', tagline: 'Spring', heading: 'Blocky Spring', kicker: '', address: '', map: false })
  await serve(page, stream([steve, alex]))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Blocky Spring' })).toBeVisible()
  await expect(page.getByText('Spring', { exact: true }).filter({ visible: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /Copy/ })).toHaveCount(0)
  const menu = page.getByRole('button', { name: 'Menu', exact: true })
  if (await menu.isVisible()) await menu.click()
  await expect(page.getByRole('link', { name: 'Map', exact: true })).toHaveCount(0)
  await page.goto('/map')
  await expect(page.getByText('No map')).toBeVisible()
})

test('operators change the settings; everyone else is told how', async ({ page }) => {
  await serve(page, stream([steve]))
  let me: object = { player: null, open: true, admin: false }
  await page.route('/api/chat/me', (route) => route.fulfill({ json: me }))
  const posted: object[] = []
  await page.route('/api/chat/settings', (route) => {
    const body = route.request().postDataJSON()
    posted.push(body)
    return route.fulfill({ json: { ...body, name: body.name.trim() } })
  })

  await page.goto('/settings')
  // Everyone has the click sound; only operators the site's own settings.
  await expect(page.getByRole('button', { name: 'Click sounds' })).toBeVisible()
  await expect(page.getByText(/type \/web in game/i)).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveCount(0)

  me = { player: { uuid: steve.uuid, name: 'Steve' }, open: true, admin: false }
  await page.reload()
  await expect(page.getByRole('region', { name: 'Account' })).toContainText('Steve')
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveCount(0)

  me = { ...me, admin: true }
  await page.reload()
  const name = page.getByRole('textbox', { name: 'Name' })
  await expect(name).toHaveValue('EEG')
  await name.fill('Blocky ')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect(posted).toEqual([
    { ...Object.fromEntries(Object.entries(SITE).filter(([k]) => k !== 'map' && k !== 'mirror')), name: 'Blocky ', needed: [], clientMods: [] },
  ])
  // Shown everywhere at once.
  await expect(page.getByText('Blocky', { exact: true }).filter({ visible: true }).first()).toBeVisible()
})

const MODS = [
  { id: 'lithium', name: 'Lithium', version: '0.26.4', description: 'Lithium is a free and open-source optimization mod for Minecraft which makes a wide range of performance improvements to the game, from entity movement to block ticking and chunk loading, without changing how it plays.', authors: ['JellySquid'], url: 'https://modrinth.com/mod/lithium', environment: '*' },
  { id: 'voicechat', name: 'Simple Voice Chat', version: '2.6.27', description: 'Proximity voice chat.', authors: ['henkelmax'], url: 'https://modrepo.de/minecraft/voicechat/overview', environment: '*' },
]

test('the mods page lists what the server runs, what players need and what they might like', async ({ page }) => {
  await page.unroute('/api/site')
  await serveSite(page, { needed: ['voicechat'], clientMods: [{ name: 'Sodium', url: 'https://modrinth.com/mod/sodium', note: 'More frames' }] })
  await page.route('/api/mods', (route) => route.fulfill({ json: { minecraft: '26.4.1', mods: MODS } }))
  await serve(page, stream([steve]))
  await page.goto('/')
  await go(page, 'Mods')
  await expect(page.getByText('Minecraft 26.4.1', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Lithium' })).toBeVisible()
  const voice = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Simple Voice Chat' }) })
  await expect(voice.getByText('Needed in your game')).toBeVisible()
  const lithium = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Lithium' }) })
  await expect(lithium.getByText('Needed in your game')).toHaveCount(0)
  await expect(page.getByText('To play here')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Recommended for your game' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Get it ↗' })).toHaveAttribute('href', 'https://modrinth.com/mod/sodium')
  // Every card the same height, however long its description and whether or not it's marked.
  const [a, b] = await Promise.all([lithium.boundingBox(), voice.boundingBox()])
  expect(Math.round(a!.height)).toBe(Math.round(b!.height))
})

test('the mods page lists the data packs below the mods, those switched off marked', async ({ page }) => {
  const datapacks = [
    { id: 'file/eeg_discs', key: 'file_eeg_discs', name: 'eeg_discs', description: 'EEG custom music discs', enabled: true, source: 'world' },
    { id: 'file/old_pack', key: 'file_old_pack', name: 'old_pack', description: 'Not any more', enabled: false, source: 'world' },
  ]
  await page.route('/api/mods', (route) => route.fulfill({ json: { mods: MODS, datapacks } }))
  await serve(page, stream([steve]))
  await page.goto('/mods')
  await expect(page.getByRole('heading', { name: 'Data packs' })).toBeVisible()
  const discs = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'eeg_discs' }) })
  await expect(discs.getByText('EEG custom music discs')).toBeVisible()
  // A server that hasn't said its game version shows none.
  await expect(page.getByText(/^Minecraft \d/)).toHaveCount(0)
  await expect(discs.getByText('Switched off')).toHaveCount(0)
  const old = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'old_pack' }) })
  await expect(old.getByText('Switched off')).toBeVisible()
})

test('operators choose which mods players need and recommend others', async ({ page }) => {
  await page.route('/api/chat/me', (route) => route.fulfill({ json: { player: { uuid: steve.uuid, name: 'Steve' }, open: true, admin: true } }))
  await page.route('/api/mods', (route) => route.fulfill({ json: { mods: MODS } }))
  const posted: Record<string, unknown>[] = []
  await page.route('/api/chat/settings', (route) => {
    const body = route.request().postDataJSON()
    posted.push(body)
    return route.fulfill({ json: body })
  })
  await page.goto('/settings')
  await page.getByRole('checkbox', { name: 'Simple Voice Chat' }).check()
  await page.getByRole('button', { name: 'Add a mod' }).click()
  await page.getByRole('textbox', { name: 'Recommended mod 1: name' }).fill('Sodium')
  await page.getByRole('textbox', { name: 'Recommended mod 1: link' }).fill('https://modrinth.com/mod/sodium')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect(posted[0].needed).toEqual(['voicechat'])
  expect(posted[0].clientMods).toEqual([{ name: 'Sodium', url: 'https://modrinth.com/mod/sodium', note: '' }])
})

test('the settings use the whole width, two fields to a row on a wide screen', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'one column on a phone')
  await page.route('/api/chat/me', (route) => route.fulfill({ json: { player: { uuid: steve.uuid, name: 'Steve' }, open: true, admin: true } }))
  await page.route('/api/mods', (route) => route.fulfill({ json: { mods: MODS } }))
  await page.goto('/settings')
  const name = await page.getByRole('textbox', { name: 'Name' }).boundingBox()
  const tagline = await page.getByRole('textbox', { name: 'Tagline' }).boundingBox()
  expect(Math.round(tagline!.y)).toBe(Math.round(name!.y))
  const main = await page.locator('main').boundingBox()
  const panel = await page.getByRole('region', { name: 'This browser' }).boundingBox()
  expect(panel!.width).toBeGreaterThan(main!.width * 0.9)
})

/** The site's names and icons with some of them changed, as the mod would build them. */
async function assetsWith(page: Page, change: (assets: { jar: object; icons: { item: string[] } }) => object) {
  await page.route('/data/assets.json', async (route) => route.fulfill({ json: change(await (await route.fetch()).json()) }))
}

test('operators see on Settings whether the item pictures are set up, and how to make them', async ({ page }) => {
  await serve(page, stream([steve, alex]))
  let state: 'none' | 'flat' | 'missing' | 'ready' = 'none'
  await assetsWith(page, (assets) => ({
    ...assets,
    jar: { ...assets.jar, rendered: state === 'none' || state === 'flat' ? null : '2026-12-10T00:00:00Z' },
    icons: { ...assets.icons, item: state === 'none' ? [] : ['minecraft:stone', 'minecraft:dirt'] },
    missing: state === 'missing' ? ['minecraft:stone', 'minecraft:dirt', 'minecraft:oak_log', 'minecraft:sand'] : [],
  }))
  // Nobody else hears about it: not on the overview, nor on Settings when not an operator.
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'EEG Season 8' })).toBeVisible()
  await expect(page.getByText(/Item pictures/)).toHaveCount(0)
  await page.route('/api/chat/me', (route) => route.fulfill({ json: { player: { uuid: steve.uuid, name: 'Steve' }, open: true, admin: false } }))
  await page.goto('/settings')
  await expect(page.getByRole('region', { name: 'Account' })).toContainText('Steve')
  await expect(page.getByText(/Item pictures/)).toHaveCount(0)

  await page.unroute('/api/chat/me')
  await page.route('/api/chat/me', (route) => route.fulfill({ json: { player: { uuid: steve.uuid, name: 'Steve' }, open: true, admin: true } }))
  const box = page.getByRole('region', { name: /Item pictures/ })
  const check = async (heading: string, text: RegExp) => {
    await page.reload()
    await expect(box.getByRole('heading')).toHaveText(heading)
    await expect(box).toContainText(text)
  }
  await check('Item pictures need setting up', /empty squares/)
  await expect(box.getByRole('listitem')).toHaveCount(5)
  await expect(box).toContainText('Export icons')
  state = 'flat'
  await check('Item pictures need setting up', /simple flat pictures/)
  state = 'missing'
  await check('Item pictures need setting up', /4 items have no picture \(Stone, Dirt, Oak Log, …\)/)
  state = 'ready'
  await check('Item pictures', /All set/)
  await expect(box.getByRole('listitem')).toHaveCount(0)
})
