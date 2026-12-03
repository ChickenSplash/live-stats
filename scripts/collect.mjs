#!/usr/bin/env node
// Gathers what the site shows beside the statistics themselves, into one folder served at /data/:
//   assets.json       the game's name for every statistic, item, block and mob, and which have an icon
//   icons/<kind>/...  item, block and spawn egg textures
//   skins/<uuid>.png  player skins from Mojang, refreshed once a day
//
// The statistics come from the live-stats mod (mod/) through the relay (relay/), not from here.
// Names and icons come from the Minecraft client jar on this PC, so none of Mojang's assets
// live in the repo; they're only rebuilt when the jar (or this script) changes.
//
//   node scripts/collect.mjs --server ~/Games/EEG-Season-8/data \
//     --jar ~/.local/share/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar \
//     --out dev/data

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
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

const exists = (path) => stat(path).then(() => true, () => false)

async function levelName(server) {
  const props = await readFile(join(server, 'server.properties'), 'utf8').catch(() => '')
  return props.match(/^level-name=(.+)$/m)?.[1].trim() || 'world'
}

/** Everyone the server has statistics for: only their ids, for fetching skins. */
async function playerIds(server) {
  const world = join(server, await levelName(server))
  // 26.1 moved per-player data under players/
  let dir = join(world, 'players', 'stats')
  if (!(await exists(dir))) dir = join(world, 'stats')
  return (await readdir(dir)).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -5))
}

/**
 * The game's own names, by the kind of thing a statistic counts. Items and blocks share a
 * kind, the item's name winning. Longer keys (potion effects, banner patterns) aren't names.
 */
function labelsFrom(lang) {
  const labels = { stat: {}, entity: {}, item: {} }
  const kinds = [['stat', 'stat'], ['entity', 'entity'], ['block', 'item'], ['item', 'item']]
  for (const [prefix, kind] of kinds) {
    for (const [key, label] of Object.entries(lang)) {
      const id = key.match(new RegExp(`^${prefix}\\.([a-z0-9_]+)\\.([a-z0-9_/]+)$`))
      if (id) labels[kind][`${id[1]}:${id[2]}`] = label
    }
  }
  return labels
}

// Beds, chests, banners, shields, heads and decorated pots are drawn in code, so they have no
// texture to show here.
const LOOKS_LIKE = {
  carrots: 'carrot',
  potatoes: 'potato',
  beetroots: 'beetroot',
  cocoa: 'cocoa_beans',
  sweet_berry_bush: 'sweet_berries',
  redstone_wire: 'redstone',
  water_cauldron: 'cauldron',
  lava_cauldron: 'cauldron',
  powder_snow_cauldron: 'cauldron',
  bamboo_sapling: 'bamboo',
  magma_block: 'magma',
  moss_carpet: 'moss_block',
  compass: 'compass_00',
  lodestone_compass: 'compass_00',
  clock: 'clock_00',
  crossbow: 'crossbow_standby',
  heavy_weighted_pressure_plate: 'iron_block',
  light_weighted_pressure_plate: 'gold_block',
  // Blocks whose texture goes by another name.
  snow_block: 'snow',
  smooth_quartz: 'quartz_block_bottom',
  smooth_sandstone: 'sandstone_top',
  smooth_red_sandstone: 'red_sandstone_top',
  purpur: 'purpur_block',
  petrified_oak: 'oak_planks',
  sticky_piston: 'piston_top_sticky',
  dried_kelp_block: 'dried_kelp',
  dried_ghast: 'dried_ghast_hydration_3_north',
  trial_spawner: 'trial_spawner_side_inactive',
  test_block: 'test_block_start',
  // The water texture is grey until the game tints it: the bucket is recognisable.
  water: 'water_bucket',
  bubble_column: 'water_bucket',
  chain: 'iron_chain',
  grass: 'short_grass',
  // Items renamed over the years, whose old names the game still has labels for.
  sign: 'oak_sign',
  scute: 'turtle_scute',
  harness: 'white_harness',
  smithing_template: 'netherite_upgrade_smithing_template',
  enchanted_golden_apple: 'golden_apple',
  tipped_arrow: 'arrow',
}

// Animated and growing things have only numbered frames or stages (fire_0, compass_00,
// torchflower_crop_stage0, water_still): the first stands in for them. The site shows the top
// frame of an animation strip.
const FIRST_FRAME = ['_0', '_00', '_stage0', '_still']

// Other names to borrow a texture from, for blocks drawn as models: crops and other placed
// forms, wall-mounted variants, shapes cut from a material (oak_slab → oak_planks), waxed copper,
// potted plants, carpets and the like. Each name found is looked up again, so waxed cut copper
// stairs end up at cut copper.
function lookalikes(path, depth = 0) {
  const names = []
  if (LOOKS_LIKE[path]) names.push(LOOKS_LIKE[path])
  for (const prefix of ['infested_', 'waxed_', 'potted_']) if (path.startsWith(prefix)) names.push(path.slice(prefix.length))
  if (/(^|_)wall_/.test(path)) names.push(path.replace(/(^|_)wall_/, '$1'))
  if (path.endsWith('_wood')) names.push(path.replace(/_wood$/, '_log'))
  if (path.endsWith('hyphae')) names.push(path.replace(/hyphae$/, 'stem'))
  if (path.endsWith('_carpet')) names.push(path.replace(/_carpet$/, '_wool'))
  if (path.endsWith('candle_cake')) names.push('cake')
  if (path.endsWith('_map')) names.push('filled_map')
  // Pottery shards were renamed sherds, and some once had the pattern after the word.
  const shard = path.match(/^(.+)_pottery_shard$/) ?? path.match(/^pottery_shard_(.+)$/)
  if (shard) names.push(`${shard[1]}_pottery_sherd`)
  const shape = path.match(/^(.+?)_(slab|stairs|fence_gate|fence|wall|pressure_plate|button)$/)
  if (shape) names.push(`${shape[1]}_planks`, `${shape[1]}s`, shape[1])
  if (depth > 2) return names
  return [...new Set(names.flatMap((name) => [name, ...lookalikes(name, depth + 1)]))]
}

// Unpacks the jar's item and block textures, then copies one for everything that has a name.
async function copyIcons(jar, labels, out) {
  const tmp = await mkdtemp(join(tmpdir(), 'mc-stats-'))
  try {
    execFileSync('unzip', ['-qq', '-o', jar, 'assets/*/textures/item/*', 'assets/*/textures/block/*', '-d', tmp])
    await rm(join(out, 'icons'), { recursive: true, force: true })
    const icons = { item: [], entity: [] }
    const wanted = { item: Object.keys(labels.item), entity: Object.keys(labels.entity) }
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
                ...FIRST_FRAME.flatMap((frame) => ['item', 'block'].map((dir) => join(textures, dir, `${name}${frame}.png`))),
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
for (const uuid of await playerIds(args.server)) await fetchSkin(uuid, out)
// What this folder held before the statistics moved to the mod.
await rm(join(out, 'stats.json'), { force: true })

// The jar only changes with the game's version, so one build of the assets lasts until then, or
// until this script changes how it picks them.
const jar = {
  name: basename(args.jar),
  modified: (await stat(args.jar)).mtimeMs,
  script: createHash('sha1').update(await readFile(import.meta.filename)).digest('hex').slice(0, 12),
}
const built = await readFile(join(out, 'assets.json'), 'utf8').then(JSON.parse, () => null)
if (built?.jar?.name === jar.name && built.jar.modified === jar.modified && built.jar.script === jar.script) process.exit(0)

const lang = JSON.parse(execFileSync('unzip', ['-p', args.jar, 'assets/minecraft/lang/en_us.json'], { maxBuffer: 1 << 24 }))
const labels = labelsFrom(lang)
const icons = await copyIcons(args.jar, labels, out)
// Written beside and renamed over, so nginx never serves half a file.
await writeFile(join(out, 'assets.json.tmp'), JSON.stringify({ jar, labels, icons }))
await rename(join(out, 'assets.json.tmp'), join(out, 'assets.json'))
console.log(`${icons.item.length} item and ${icons.entity.length} mob icons → ${out}`)
