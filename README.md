# mc-stats

Player statistics for the EEG survival Minecraft server, at `eeg.chickensplash.dpdns.org`
(the same address players join with: Minecraft finds the server through an SRV record, browsers
get this site through the Cloudflare tunnel).

## Stack

- React 19 + TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query
- nginx serves the build, the map and the game's names and icons
- `relay/`: a small Node service (no dependencies) that follows the Minecraft server and
  streams every player's statistics to browsers
- `mod/`: a server-side Fabric mod that reads the statistics out of the Minecraft server
- Monocraft (a Minecraft-style font, in `src/fonts` under the OFL) for headings, Inter for everything else (numbers included: the pixel font's
  digits are too easy to misread)

## Where the data comes from

There is one source for the statistics: the live-stats mod inside the Minecraft server.

```
Minecraft server (PC)            homelab                              browser
mod: every player's stats  ──→   relay: latest state, in memory  ──→  one stream,
live for those online            and saved to a file                  /live/events
```

- **The mod** (`mod/`, below) reads every player's saved statistics from the world when the
  server starts, then follows online players' counters in memory, once a second.
- **The relay** (`relay/server.mjs`) keeps one connection to the mod, holds the latest state of
  every player and saves it to a file every 30 seconds. Browsers get a snapshot and then the
  changes as Server-Sent Events. While the server or the PC is off it serves the saved state
  with everyone offline; when the server is back, the mod's snapshot replaces it.
- **The page** takes everything current from that stream (`src/lib/live.ts`): players, numbers,
  who's online, whether the server is up, and the latest of the activity feed.
- **History** is the relay's too (`relay/history.mjs`, SQLite in `history.db` beside the state
  file). Every time a number rises the relay adds the difference to that player's row for the
  statistic and the hour (`gains_hour`), which is all any graph needs, and to the activity feed
  (`activity`): a row per thing a player is doing, growing while they keep at it (more of the
  same within 20 seconds), plus joins and leaves. Everything is in the feed except the four
  clocks that tick for everyone online (play time and the like), which are only in the gains.
  The game keeps totals alone, so history starts when the relay first ran. What was gained
  while the relay couldn't see the server lands in the hour it caught up, and is marked
  (`catch_ups`). The page asks for these as plain requests: `/api/history` (hourly gains per
  player, for a statistic or a whole type, between two times) and `/api/activity` (older feed
  rows, optionally one player's).
- **Performance** is the mod's too: a `perf` sample every second (tick rate over the last five
  seconds, the game's average and slowest tick time, whether it's paused, the process's CPU,
  heap and resident memory, garbage collection, players, loaded chunks and entities). The relay
  passes each on, keeps the last two minutes for the snapshot, and adds it to that minute's row
  in `perf_minute` (sums and extremes, so any bucket size averages exactly), kept 90 days.
  `/api/perf?from=&to=&step=` answers in buckets of 1, 5, 15, 60, 360 or 1440 minutes.
- **Uptime**: whether the server was running, paused (nobody on, so the game waits) or off,
  minute by minute in `uptime_minute` (seconds running and paused; the rest it was off), kept for
  good. The relay writes it from the same `perf` samples; before those, and wherever the relay
  missed the server, it was filled once from the server's logs (below). `/api/uptime?from=&to=&step=`
  answers in the same buckets as `/api/perf`. Both graphs draw it as a strip under the bars, the
  slots behind them tinted gold where the server was mostly paused and hatched where mostly off.
- **Chat** is the mod's too, both ways. Everything everyone can see in game goes out as `chat`
  events: what players say, and the server's own lines (deaths, joins, advancements, `/say`,
  `/me`) styled as the game styles them; private messages never do. The relay keeps them in
  `chat.db` beside `history.db` (for good), sends the latest 100 with the snapshot and older ones
  from `/api/chat?before=&limit=`. Anyone can read it. A player who types `/web` in game gets a
  link, only for them, good once for five minutes, to `/chat#link=<code>` (after the `#`, so it
  never reaches a log). The page trades the code at `/api/chat/link`: the relay asks the mod who
  it was given to, and sets a cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, 180 days; only its
  hash is kept, in `chat.db`). Signed in, `/api/chat/send` posts through the relay to the mod,
  which says it in game as `[web] <Name> text`. Each time the mod checks the player isn't banned
  and is on the whitelist (if it's on), and a refusal signs them out everywhere; so does
  `/web signout` in game, or Sign out on the page for that browser. The relay accepts only JSON
  from the site's own pages, at most 256 characters with control characters and `§` codes taken
  out, five in a burst then one every 1.5 s.

What isn't statistics still comes from this PC, through `scripts/collect.mjs`:

- `assets.json`: the game's name for every statistic, item, block and mob from the client
  jar's `en_us.json`, which of them have an icon, and which of those the game rendered.
- `icons/item/…`, `icons/entity/…`: each item, block and mob's icon (mobs by their spawn egg).
  First choice is the game's own inventory rendering, from the icon export (see
  [Rendered icons](#rendered-icons)): 64 pixel PNGs of everything, beds, chests and heads
  included. Otherwise a texture from the client jar. Either way, things with no item of their
  own borrow a lookalike's (`oak_slab` → `oak_planks`, `carrots` → `carrot`, waxed copper →
  copper, potted plants → the plant, carpets → wool); animated ones and growth stages use
  their first frame (`fire_0`), and renamed items their new name (`scute` → `turtle_scute`).
  The page scales textures up with hard edges and rendered icons down smoothly (`Icon.tsx`
  tells them apart by size). The assets are rebuilt when the jar, the export or this script
  changes.
- `skins/<uuid>.png`: skins from Mojang's session server, refreshed once a day
- `sounds/click.ogg`: the game's button click (`random/click.ogg`), with `--assets` (the
  launcher's assets folder: sounds aren't in the jar). The page plays it on every click that does
  something (`src/lib/click.ts`), unless the visitor turns it off in the sidebar.

Mojang's assets stay out of the repo (`dev/data` is ignored).

```
npm run collect -- --server ~/Games/EEG-Season-8/data \
  --jar ~/.local/share/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar \
  --rendered ~/.local/share/PrismLauncher/instances/26.3\ Fabric/minecraft/icon-export \
  --assets ~/.local/share/PrismLauncher/assets \
  --out dev/data
```

### Rendered icons

`icons/` is a small client-side Fabric mod, `icon-export`, separate from live-stats because
only the client can draw items. It adds an **Export icons** button to the pause menu (items
can only be drawn with a world loaded; any world or server will do). That draws every item a
page of 48 at a time on black and then white, photographs both, works out each pixel's colour
and transparency from the pair, and saves `icon-export/<namespace>/<item>.png` in the game
folder, with `index.json` saying which version made it and when. Each photograph waits for a
few frames to be drawn (a window in the background draws few) and is retaken if its background
is the wrong colour. `collect.mjs` ignores exports from before 1.0.3, which could swap icons:
too many a page overflowed the game's item atlas, and a photograph could hold the page before.
Export again after a Minecraft update.

```
icons/build.sh        # javac in Docker against Prism's client jar → icons/build/jar/icon-export-<version>.jar
```

The jar goes in the client instance's `mods/` (it needs Fabric API there), not the server's.

## Pages

- **Overview** (`/`): server totals, whoever is online now, podiums for a few records, and the
  Live Activity feed (the latest 10 entries)
- **Activity** (`/activity?cat=<category>&stat=<id>&period=<24h|7d|30d|90d|all>&by=<hour|day|week>`):
  a stacked bar chart of how much of a statistic was gained over time, a colour per player
  (the same player always the same colour; click a name to leave them out), with a table of
  the same figures; then the whole feed, by player if wanted, with older rows on request.
  Buckets are days and weeks in the viewer's own time zone. Leaderboards link here.
- **Chat** (`/chat`): the in-game chat, live, newest at the bottom, filling the page down to the
  footer; older lines load by themselves on scrolling up.
  Players' lines have their head and name (linking to their page), those sent from the site a
  "web" tag; the server's own are dimmed, in the game's colours and the pixel font of the names. Below it, how to sign in, or
  for a signed-in player the box to write in (read-only while the server is off).
- **Players** (`/players`): everyone who has played, most played first, with a search
- **Mobs** (`/mobs`): every kind of mob someone has named, most named first, then
  `/mobs/<kind>` (that kind's named mobs, the active ones first) and `/mobs/<kind>/<id>` (one
  mob, laid out like a player's statistics: headline tiles, where it is, its names and the kinds
  it has been, how it died, and its statistics by category). See [Named mobs](#named-mobs).
- **Leaderboards** (`/leaderboards/:category?stat=<id>`): one tab per section of the in-game
  Statistics screen; item and mob sections also have an "everything" board
- **Player** (`/players/:name?view=inventory|stats&tab=<category>`): headline numbers with the
  player's rank, then two tabs. **Inventory** (the default): health, food and level as tiles,
  then what they carry laid out as in the game (armour and offhand, the 27 slots, the hotbar
  with the held slot marked), counts that flash green as they change, wear bars, a shimmer on
  enchanted items, and beside it the tooltip of the item pointed at or pressed (what's in hand
  to start with), in the game's own words and colours. Live while they're on, as they left it
  otherwise. **Statistics**: every statistic they have, by category
- **Live** (`/live/events`): the relay's stream, proxied by nginx. `snapshot` (the server's
  state, every player and the latest feed rows), then `join`, `leave`, `update` (each second's
  changed numbers), `activity` (a feed row, new or grown), `perf` (how the server is coping, once
  a second; the snapshot carries the last two minutes of them), `chat` (a line, the snapshot
  carrying the latest 100) and `offline`. Everyone online
  counts, spectators included. If the stream can't be opened the page says so and retries
  every 10 s; if it drops, what's on the page stays while it retries.
  Numbers flash green when they change (`Num`), and so does a feed row that has just turned up.

The menu is a sidebar (`src/components/Nav.tsx`): down the left on wide screens, with the page
centred beside it, and below Tailwind's `lg` a header button that slides the same sidebar in
from the left (a modal `<dialog>`). The leaderboard categories are an even grid rather than a
row.
- **Performance** (`/performance?metric=<tps|mspt|cpu|memory|entities|chunks>&period=<live|1h|6h|24h|7d|30d|90d>`):
  how the server is coping. Tiles with the live figures (tick rate, tick time, CPU, memory,
  entities, loaded chunks), each choosing what the chart below shows; meters turn gold and red as
  things get strained. The chart is the last two minutes a second at a time from the stream, or
  a longer period from `/api/perf` (averages per bucket, with the period's worst moment beside
  them), with the uptime strip under it. Beside the title, whether the server is running, paused
  or off. While the game is paused with nobody on, tick figures are left out rather than shown as
  lag.
- **Map** (`/map`): BlueMap's own web app, served at `/map/` (with the slash) and shown in an
  iframe

## The map

BlueMap runs as a mod on the Minecraft server and renders into its webroot
(`<server>/bluemap/web`). That folder is pushed here from the PC and served as static files;
`gzip_static` serves the gzipped hires tiles and missing tiles answer 204. Only the live data
(`/map/maps/<map>/live/`: player positions, markers, and the update stream) is proxied to
BlueMap's own web server on the PC (`BLUEMAP_URL`). While the PC is off the map still works,
showing nobody online. BlueMap needs `unsafe-eval` and inline styles, so `/map/` has its own,
looser policy (`docker/map-headers.conf`); the stats pages keep the strict one.

## Local development

```
npm install
npm run collect -- --server … --jar …               # fills dev/data with names, icons and skins
rsync -a <server>/bluemap/web/ dev/map/              # optional: a copy of the map
docker compose -f dev/docker-compose.yml up -d --build   # nginx and the relay, on localhost:8097
npm run dev                                          # Vite, proxies /data/, /map/ and /live/ to :8097
npx playwright test                                  # against :8097, Chromium, Firefox, phone
```

The tests stand in for the stream with made-up players, so they need no Minecraft server. To
see real numbers move, point the relay at the test server in `mod/test` (below).

## Production

On the homelab, `~/homelab/mc-stats`: `docker compose up -d --build`. Two containers, neither
with a published port:

- `mc-stats` (nginx) on the `edge` network; the tunnel's public hostname
  `eeg.chickensplash.dpdns.org` points at `http://mc-stats:80`. `./sync/data` (names, icons,
  skins) and `./sync/map` (BlueMap's webroot) are mounted read-only and kept current from the
  PC every five minutes (collect, then rsync with a key that can only write into `./sync`).
- `mc-stats-relay` on a network of its own with nginx, following the mod on the PC
  (`LIVE_STATS_URL`). The volume `mc-stats_relay_state` holds its state file, `history.db` and
  `chat.db`. To write to the chat it needs the mod's secret: `LIVE_STATS_SECRET` in `.env`
  beside `docker-compose.yml` (not in git), copied from the server's `config/live-stats.secret`;
  without it the chat on the site is read-only.
  Losing the state file only matters while the Minecraft server is off (the site is empty
  until it next starts); losing `history.db` loses the graphs and the feed for good.

## The live-stats mod

`mod/` is a small server-side Fabric mod (players install nothing). When the server starts it
reads every player's saved statistics from `<world>/players/stats` (names from
`usercache.json`). From then on, once a second on the server thread, it compares each online
player's counters with what it last sent, and streams the differences over HTTP on port 8101
(`LIVE_STATS_PORT` to change it):

- `GET /events`: Server-Sent Events. `snapshot` (every player: name, whether they're on, when
  they were last seen, all their statistics; and every named mob), then `mobs` once a second
  (see [Named mobs](#named-mobs)), `join` (that player's statistics afresh),
  `update` (only the numbers that changed), `inventory` (that player's changed slots, an emptied
  one as null, with health, food and level: see `Inventories.java` for the shape; the whole
  inventory comes with `join` and the snapshot, read from the saved player files for those who
  are off) and `leave`, `chat` (see Chat above) and `signout` as they happen, `perf` once a second, and a keep-alive
  comment every 15 seconds. `perf` comes from the mod's own clock thread (`Perf.java`), not the
  server thread, so a server stuck in a long tick still reports, its tick rate falling. At most 50 listeners; one that falls far behind is dropped.
- `GET /stats`: a snapshot as JSON, for `curl`.
- `POST /link` and `POST /say`: the chat's sign-in and messages from the site (`Chat.java`).
  These need `Authorization: Bearer <secret>`: `LIVE_STATS_SECRET` if set, otherwise
  `config/live-stats.secret`, which the mod makes on first start (readable by the server's user
  only). `LIVE_STATS_SITE` is where `/web`'s links go (`https://eeg.chickensplash.dpdns.org`).

Reading only shows what the site publishes anyway, and writing needs the secret, but the port
should still be reachable from the relay alone, never from the internet.

Build it with `mod/build.sh [server data folder]`: plain `javac` in Docker against that
server's own jars (Minecraft 26.x is unobfuscated, so there is no Gradle or Loom), giving
`mod/build/jar/live-stats-<version>.jar` for the server's `mods/` folder. It needs Fabric API
there. After a Minecraft update, rebuild against the new server and try it on the test server
first:

```
mod/build.sh
cd mod/test && docker compose up -d --wait        # flat world, offline mode, Carpet for fake players
docker exec live-stats-test rcon-cli -- player Bot spawn at 0 -60 0 facing 0 0 in minecraft:overworld in survival
curl -N localhost:8111/events
LIVE_STATS_URL=http://host.docker.internal:8111 LIVE_STATS_SECRET=test-secret \
  docker compose -f dev/docker-compose.yml up -d --build   # the relay and site against it
docker exec live-stats-test rcon-cli -- 'execute as Bot run web'   # a test server logs /web's link, as Bot can't click it
```

## Named mobs

The game keeps statistics for players only. The mod keeps them for every living thing with a
custom name too (`Mobs.java`), in the same layout and worked out the same way, through mixins
on the game's own code (`mod/src/.../mixin/`, the mod's first):

- **Which mobs:** noticed when they come into the world (`ServerEntityEvents.ENTITY_LOAD`: a
  chunk loading, a spawn) or are named while in it (`Entity.setCustomName`). Only a mob in a
  ticking chunk moves, so nothing else needs following. At most 2000.
- **Movement:** `Entity.move` (everything it does itself and every push; teleports don't go that
  way) sorted as `ServerPlayer.checkMovementStatistics` sorts a player's, and `rideTick` as
  `checkRidingStatistics`. One difference: flyers' flying counts below the 25 cm a move the game
  needs for a player. Jumps (`jumpFromGround`, slimes and magma cubes their own), falls of two
  blocks or more, damage taken and dealt (health actually lost), kills and deaths, plus
  `live-stats:time_active` (ticks in a ticking chunk).
- **Who it is:** its first UUID is its id. Converting (villager to witch or zombie villager,
  tadpole to frog: `Mob.convertTo`) makes a new entity with a new UUID, and so does a fish or
  axolotl let out of a bucket (the bucket carries `live_stats_id`); both keep their record. A
  slime's children are new mobs. A dead mob stays, with how it died; one gone without dying
  (despawned, peaceful) is marked as gone.
- Kept in `<world>/live-stats/mobs.json` (saved every minute while anything changes, with the
  world, and on stopping), so it goes with the world and its backups. Streamed as `mobs` in the
  snapshot and a `mobs` event a second with only what changed (`null` removes a field); the
  relay keeps the latest in its state file. Not in `history.db`: there are no graphs of them.

Every hook does nothing for an entity that isn't a named mob but read one field. A failure turns
mob statistics off rather than the game; a mixin that no longer fits the game stops the server
at start (`defaultRequire: 1`), which is what the test server is for. The test server has
Lithium because the real one does, and it changes how entities move.

## History from before recording began

Every page starts with the same title (`PageTitle` in `Section.tsx`), bar Overview and the
player pages, which have their own.

The server's on, paused and off bands were filled once the same way, from the logs, by
`relay/backfill-uptime.mjs` (see its header). It also marked paused the empty minutes the mod
before 2.3.1 reported as ticking at nothing (it only knew `/tick freeze`); the relay now treats
an empty server ticking at nothing as paused too, whatever the mod says.

```
node scripts/uptime.mjs ~/Games/EEG-Season-8/data/logs | docker compose run --rm -T relay node /app/backfill-uptime.mjs --write
```

The relay began recording on 2 Dec 2026; the season began on 18 Nov. `relay/backfill.mjs` filled the gap once: each player's totals from before recording, spread over the hours the server's logs show them online (`scripts/sessions.mjs` reads the logs). So the graphs add up to the totals, and anything before `meta.estimated_before` in `history.db` is an estimate. `--undo` removes it; the files as they were are in `before-backfill/` in the relay's volume.
