// Screenshots for the showcase page, of the real site with made-up players (no real player's data).
// The stream and the site's settings are stood in for; names, icons and mods come from the site
// being shot, so run it against the test server (mod/test):
//
//   node showcase/shoot.mjs [base url, default http://localhost:8111]   →   showcase/shots/*.webp (lossless, via ImageMagick)
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'

const base = process.argv[2] ?? 'http://localhost:8111'
const out = new URL('./shots/', import.meta.url).pathname
mkdirSync(out, { recursive: true })

const now = Date.now()
const hours = (h) => h * 3600 * 20
let n = 0
function player(name, online, playHours, extra) {
  n++
  const s = (x) => Math.round(x * playHours)
  return {
    uuid: `00000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`, name, online,
    seen: now - (online ? 0 : n * 7_200_000),
    stats: {
      'minecraft:custom': {
        'minecraft:play_time': hours(playHours), 'minecraft:jump': s(410), 'minecraft:deaths': s(0.4),
        'minecraft:walk_one_cm': s(260_000), 'minecraft:sprint_one_cm': s(140_000), 'minecraft:mob_kills': s(9),
        'minecraft:damage_dealt': s(900), 'minecraft:fish_caught': s(0.6), 'minecraft:traded_with_villager': s(1.2),
        'minecraft:sleep_in_bed': s(0.3), 'minecraft:open_chest': s(14),
      },
      'minecraft:mined': {
        'minecraft:stone': s(310), 'minecraft:deepslate': s(180), 'minecraft:dirt': s(60), 'minecraft:oak_log': s(25),
        'minecraft:iron_ore': s(6), 'minecraft:coal_ore': s(9), 'minecraft:diamond_ore': s(0.3), 'minecraft:ancient_debris': s(0.05),
      },
      'minecraft:killed': { 'minecraft:zombie': s(3), 'minecraft:skeleton': s(2), 'minecraft:creeper': s(1.1), 'minecraft:enderman': s(0.4) },
      'minecraft:killed_by': { 'minecraft:creeper': s(0.15), 'minecraft:skeleton': s(0.1) },
      'minecraft:crafted': { 'minecraft:torch': s(20), 'minecraft:oak_planks': s(40), 'minecraft:iron_pickaxe': s(0.1) },
      'minecraft:used': { 'minecraft:cobblestone': s(90), 'minecraft:torch': s(18), 'minecraft:diamond_pickaxe': s(200) },
      'minecraft:picked_up': { 'minecraft:cobblestone': s(250), 'minecraft:raw_iron': s(6) },
      ...extra,
    },
  }
}

const item = (id, count, name, more = {}, lines = []) => ({ id, count, tooltip: [[{ text: name, colour: '#ffffff' }], ...lines], ...more })
const ench = (...names) => names.map((t) => [{ text: t, colour: '#aaaaaa' }])
const pebble = {
  ...player('Pebble', true, 142),
  inventory: {
    selected: 0, health: 18, maxHealth: 20, food: 17, level: 31, progress: 0.4,
    slots: {
      0: item('minecraft:diamond_pickaxe', 1, 'Diamond Pickaxe', { damage: 412, maxDamage: 1561, glint: true }, ench('Efficiency V', 'Unbreaking III', 'Mending')),
      1: item('minecraft:netherite_sword', 1, 'Netherite Sword', { damage: 90, maxDamage: 2031, glint: true }, ench('Sharpness V', 'Looting III')),
      2: item('minecraft:bow', 1, 'Bow', { damage: 30, maxDamage: 384 }),
      3: item('minecraft:torch', 47, 'Torch'), 4: item('minecraft:cooked_beef', 23, 'Steak'),
      5: item('minecraft:cobblestone', 64, 'Cobblestone'), 6: item('minecraft:water_bucket', 1, 'Water Bucket'),
      7: item('minecraft:ender_pearl', 9, 'Ender Pearl'), 8: item('minecraft:oak_log', 32, 'Oak Log'),
      9: item('minecraft:raw_iron', 18, 'Raw Iron'), 10: item('minecraft:coal', 41, 'Coal'), 11: item('minecraft:redstone', 27, 'Redstone Dust'),
      13: item('minecraft:diamond', 6, 'Diamond'), 14: item('minecraft:arrow', 64, 'Arrow'), 18: item('minecraft:deepslate', 64, 'Deepslate'),
      19: item('minecraft:deepslate', 64, 'Deepslate'), 22: item('minecraft:lapis_lazuli', 12, 'Lapis Lazuli'), 27: item('minecraft:shulker_box', 1, 'Shulker Box'),
      head: item('minecraft:diamond_helmet', 1, 'Diamond Helmet', { damage: 40, maxDamage: 363, glint: true }, ench('Protection IV')),
      chest: item('minecraft:elytra', 1, 'Elytra', { damage: 120, maxDamage: 432 }),
      legs: item('minecraft:iron_leggings', 1, 'Iron Leggings', { damage: 60, maxDamage: 225 }),
      feet: item('minecraft:diamond_boots', 1, 'Diamond Boots', { damage: 22, maxDamage: 429, glint: true }, ench('Feather Falling IV')),
      offhand: item('minecraft:shield', 1, 'Shield', { damage: 70, maxDamage: 336 }),
    },
  },
}
const players = [
  pebble, player('MossyMira', true, 118), player('RedstoneRex', true, 96), player('Copperfield', false, 77),
  player('Tuffbuild', false, 64), player('Glowberry', false, 41), player('Amethyst_Al', false, 23), player('Basalt', false, 9),
]

let rowId = 0
const row = (who, type, stat, amount, minsAgo) => ({ id: ++rowId, uuid: who.uuid, name: who.name, type, stat, amount, at: now - minsAgo * 60_000 })
const [, mira, rex, copper] = players
const activity = [
  row(copper, 'leave', '', 0, 40), row(rex, 'join', '', 0, 31),
  row(mira, 'minecraft:killed', 'minecraft:zombie', 4, 9), row(rex, 'minecraft:crafted', 'minecraft:redstone_torch', 12, 7),
  row(mira, 'minecraft:custom', 'minecraft:fish_caught', 3, 5), row(rex, 'minecraft:used', 'minecraft:repeater', 6, 4),
  row(pebble, 'minecraft:mined', 'minecraft:deepslate', 143, 3), row(pebble, 'minecraft:mined', 'minecraft:iron_ore', 7, 2),
  row(mira, 'minecraft:custom', 'minecraft:traded_with_villager', 2, 1), row(pebble, 'minecraft:mined', 'minecraft:diamond_ore', 4, 0.2),
]

const perf = Array.from({ length: 120 }, (_, i) => {
  // Flat, with small jitter and a few uneven hitches, as a healthy server looks.
  const jitter = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1
  const hitch = { 17: 9, 46: 4, 71: 16, 98: 6 }[i] ?? 0
  const wobble = (jitter - 0.5) * 1.2 + hitch
  return {
    at: now - (119 - i) * 1000, tps: 20 - Math.max(0, wobble - 10) * 0.1, target: 20, mspt: 14 + wobble, msptMax: 22 + wobble * 2,
    paused: false, cpu: 0.11 + Math.sin(i / 11) * 0.02, cores: 20, heapUsed: (5.2 + ((i * 37) % 120) / 100) * 2 ** 30,
    heapCommitted: 8 * 2 ** 30, heapMax: 12 * 2 ** 30, rss: 9.4 * 2 ** 30, memTotal: 32 * 2 ** 30, gcMs: i % 15 === 0 ? 8 : 1,
    players: 3, chunks: 2140, entities: 1180,
  }
})

let chatId = 0
const said = (who, text, mins, kind = 'chat') => ({ id: ++chatId, at: now - mins * 60_000, kind, uuid: who.uuid, name: who.name, text })
const game = (text, mins, colour) => ({ id: ++chatId, at: now - mins * 60_000, kind: 'game', runs: [{ text, ...(colour && { colour }) }] })
const chat = [
  game('RedstoneRex joined the game', 31, '#ffff55'), said(rex, 'morning all', 30), said(mira, 'hey! the trading hall is finally done', 29),
  said(rex, 'nice, I’ll hook the iron farm up to it later', 27), game('Pebble has made the advancement [Diamonds!]', 18),
  said(pebble, 'found a vein at -58 under spawn', 18), said(copper, 'save me some, back tonight', 16, 'web'),
  game('MossyMira was blown up by Creeper', 12), said(mira, 'my wall…', 12), said(rex, 'f', 11), said(pebble, 'heading to the end portal soon if anyone wants in', 3),
]

const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const stream = event('snapshot', { online: true, updated: now, players, mobs: [], activity, perf, chat })
const site = {
  name: 'Blockhaven', tagline: 'Season 3 · Survival', kicker: 'Survival server', heading: 'Blockhaven Season 3',
  address: 'play.blockhaven.example', description: 'Player statistics', url: 'https://stats.blockhaven.example', map: false, mirror: false,
}

const browser = await chromium.launch()
async function shoot(name, path, { width = 1440, height = 900, full = false, before } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: 'dark' })
  await page.route('**/live/events', (r) => r.fulfill({ contentType: 'text/event-stream', body: stream }))
  await page.route('**/api/site', async (r) => {
    const real = await (await r.fetch()).json()
    return r.fulfill({ json: { ...real, ...site } })
  })
  // The test world's own data packs are the author's; leave them out.
  await page.route('**/api/mods', async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), datapacks: [] } }))
  await page.route('**/api/chat/me', (r) => r.fulfill({ json: { player: null, open: true } }))
  await page.goto(base + path)
  await page.waitForLoadState('networkidle')
  if (before) await before(page)
  await page.waitForTimeout(1500) // fonts, icons and the flash of new numbers settle
  // Playwright only writes PNG or JPEG; keep the PNG only long enough to make a lossless WebP (never JPEG).
  await page.screenshot({ path: `${out}${name}.png`, fullPage: full })
  execFileSync('magick', [`${out}${name}.png`, '-define', 'webp:lossless=true', '-define', 'webp:method=6', `${out}${name}.webp`])
  rmSync(`${out}${name}.png`)
  await page.close()
  console.log(name)
}

await shoot('overview', '/')
await shoot('inventory', '/players/Pebble', { before: (p) => p.getByRole('button', { name: 'Netherite Sword' }).hover() })
await shoot('leaderboards', '/leaderboards/mined')
await shoot('performance', '/performance?metric=mspt&period=live')
await shoot('chat', '/chat')
await shoot('mods', '/mods')
await browser.close()
