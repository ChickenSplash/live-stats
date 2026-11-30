#!/usr/bin/env node
// Gathers everything the site reads into one folder, served at /data/:
//   stats.json        every player's statistics, names, labels and the icons on offer
//   icons/<kind>/...  item, block and spawn egg textures for the stats that appear
//   skins/<uuid>.png  player skins from Mojang, refreshed once a day
//
// Labels and icons come from the Minecraft client jar on this PC, so none of Mojang's
// assets live in the repo.
//
//   node scripts/collect.mjs --server ~/Games/EEG-Season-8/data \
//     --jar ~/.local/share/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar \
//     --out dev/data

import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({
  options: {
    server: { type: 'string' },
    jar: { type: 'string' },
    out: { type: 'string', default: 'dev/data' },
  },
})
if (!args.server || !args.jar) {
  console.error('Usage: collect.mjs --server <server data dir> --jar <client jar> [--out <dir>]')
  process.exit(2)
}

const SKIN_MAX_AGE = 24 * 60 * 60 * 1000

// Which lang keys name the entries of each category, in the order to try them.
const KINDS = {
  'minecraft:custom': 'stat',
  'minecraft:killed': 'entity',
  'minecraft:killed_by': 'entity',
}
const LANG_PREFIXES = { stat: ['stat'], entity: ['entity'], item: ['item', 'block'] }

const exists = (path) => stat(path).then(() => true, () => false)

async function levelName(server) {
  const props = await readFile(join(server, 'server.properties'), 'utf8').catch(() => '')
  return props.match(/^level-name=(.+)$/m)?.[1].trim() || 'world'
}

async function readPlayers(server) {
  const world = join(server, await levelName(server))
  // 26.1 moved per-player data under players/
  let dir = join(world, 'players', 'stats')
  if (!(await exists(dir))) dir = join(world, 'stats')

  const cache = JSON.parse(await readFile(join(server, 'usercache.json'), 'utf8').catch(() => '[]'))
  const names = new Map(cache.map((entry) => [entry.uuid, entry.name]))

  const players = []
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.json')) continue
    const uuid = file.slice(0, -5)
    const path = join(dir, file)
    const { stats = {} } = JSON.parse(await readFile(path, 'utf8'))
    players.push({
      uuid,
      name: names.get(uuid) ?? uuid.slice(0, 8),
      updatedAt: (await stat(path)).mtime.toISOString(),
      stats,
    })
  }
  return players
}

function labelsFor(players, lang) {
  const labels = { stat: {}, entity: {}, item: {} }
  for (const player of players) {
    for (const [category, entries] of Object.entries(player.stats)) {
      const kind = KINDS[category] ?? 'item'
      for (const id of Object.keys(entries)) {
        if (id in labels[kind]) continue
        const key = id.replace(':', '.')
        const label = LANG_PREFIXES[kind].map((prefix) => lang[`${prefix}.${key}`]).find(Boolean)
        if (label) labels[kind][id] = label
      }
    }
  }
  return labels
}

// Beds, chests, banners and shields are drawn in code, so they have no texture to show.
const LOOKS_LIKE = {
  carrots: 'carrot',
  potatoes: 'potato',
  beetroots: 'beetroot',
  cocoa: 'cocoa_beans',
  sweet_berry_bush: 'sweet_berries',
  redstone_wire: 'redstone',
  water_cauldron: 'cauldron',
  bamboo_sapling: 'bamboo',
  magma_block: 'magma',
  moss_carpet: 'moss_block',
  compass: 'compass_00',
  clock: 'clock_00',
  crossbow: 'crossbow_standby',
  heavy_weighted_pressure_plate: 'iron_block',
  light_weighted_pressure_plate: 'gold_block',
}

// Other names to borrow a texture from, for blocks drawn as models: crops and other placed
// forms, wall-mounted variants, and shapes cut from a material (oak_slab → oak_planks).
function lookalikes(path) {
  const names = []
  if (LOOKS_LIKE[path]) names.push(LOOKS_LIKE[path])
  if (path.startsWith('infested_')) names.push(path.slice('infested_'.length))
  if (/(^|_)wall_/.test(path)) names.push(path.replace(/(^|_)wall_/, '$1'))
  if (path.endsWith('_wood')) names.push(path.replace(/_wood$/, '_log'))
  const shape = path.match(/^(.+?)_(slab|stairs|fence_gate|fence|wall|pressure_plate|button)$/)
  if (shape) names.push(`${shape[1]}_planks`, `${shape[1]}s`, shape[1])
  return names
}

// Unpacks the jar's item and block textures once, then copies the ones the stats need.
async function copyIcons(jar, players, out) {
  const tmp = await mkdtemp(join(tmpdir(), 'mc-stats-'))
  try {
    execFileSync('unzip', ['-qq', '-o', jar, 'assets/*/textures/item/*', 'assets/*/textures/block/*', '-d', tmp])
    const icons = { item: [], entity: [] }
    const wanted = { item: new Set(), entity: new Set() }
    for (const player of players) {
      for (const [category, entries] of Object.entries(player.stats)) {
        const kind = KINDS[category] ?? 'item'
        if (kind === 'stat') continue
        for (const id of Object.keys(entries)) wanted[kind].add(id)
      }
    }
    for (const kind of ['item', 'entity']) {
      for (const id of wanted[kind]) {
        const [ns, path] = id.split(':')
        const textures = join(tmp, 'assets', ns, 'textures')
        const candidates =
          kind === 'entity'
            ? [join(textures, 'item', `${path}_spawn_egg.png`)]
            : [path, ...lookalikes(path)].flatMap((name) => [
                join(textures, 'item', `${name}.png`),
                join(textures, 'block', `${name}.png`),
                // Blocks with no texture of their own name: use a face (grass block, furnace...).
                ...['front', 'side', 'top'].map((face) => join(textures, 'block', `${name}_${face}.png`)),
              ])
        for (const source of candidates) {
          if (!(await exists(source))) continue
          await mkdir(join(out, 'icons', kind, ns), { recursive: true })
          await copyFile(source, join(out, 'icons', kind, ns, `${path}.png`))
          icons[kind].push(id)
          break
        }
      }
    }
    return icons
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function fetchSkin(uuid, out) {
  const path = join(out, 'skins', `${uuid}.png`)
  const age = await stat(path).then((s) => Date.now() - s.mtimeMs, () => Infinity)
  if (age < SKIN_MAX_AGE) return
  try {
    const profile = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid.replaceAll('-', '')}`)
    if (!profile.ok) throw new Error(`profile ${profile.status}`)
    const { properties = [] } = await profile.json()
    const textures = properties.find((p) => p.name === 'textures')
    const url = JSON.parse(Buffer.from(textures.value, 'base64').toString()).textures?.SKIN?.url
    if (!url) return
    const skin = await fetch(url.replace(/^http:/, 'https:'))
    if (!skin.ok) throw new Error(`skin ${skin.status}`)
    await mkdir(join(out, 'skins'), { recursive: true })
    await writeFile(path, Buffer.from(await skin.arrayBuffer()))
  } catch (error) {
    console.warn(`No skin for ${uuid}: ${error.message}`)
  }
}

const out = args.out
await mkdir(out, { recursive: true })
const players = await readPlayers(args.server)
const lang = JSON.parse(execFileSync('unzip', ['-p', args.jar, 'assets/minecraft/lang/en_us.json'], { maxBuffer: 1 << 24 }))
const icons = await copyIcons(args.jar, players, out)
for (const player of players) await fetchSkin(player.uuid, out)

const data = { generatedAt: new Date().toISOString(), players, labels: labelsFor(players, lang), icons }
// Written beside and renamed over, so nginx never serves half a file.
await writeFile(join(out, 'stats.json.tmp'), JSON.stringify(data))
await rename(join(out, 'stats.json.tmp'), join(out, 'stats.json'))
console.log(`${players.length} players, ${icons.item.length} item and ${icons.entity.length} mob icons → ${out}`)
