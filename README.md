# mc-stats

A website for a Minecraft server, served by the server itself: every player's statistics live,
their history and graphs, the chat both ways, named mobs, how the server is coping, and BlueMap
if it's installed. It all ships as one Fabric mod, **live-stats** (`mod/`): drop the jar in a
server's `mods/` folder and the site is on port 8101.

For the EEG survival server it's at `eeg.chickensplash.dpdns.org` (the same address players
join with: Minecraft finds the server through an SRV record, browsers get this site through the
Cloudflare tunnel), with a read-only copy on the homelab for while the server is off (the mirror,
below).

## Stack

- `mod/`: the server-side Fabric mod. The game half reads statistics, inventories, chat, named
  mobs and performance out of the server; the website half (`mod/src/.../site/`, which never
  touches the game) serves the app, a Server-Sent Events stream, the history (SQLite) and the
  chat, on the JDK's own HTTP server. In a game client the same jar only adds an Export icons
  button (`mod/client/`).
- The app: React 19 + TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query, built into
  the jar.
- The mirror (`Dockerfile`): the same site package on its own, read-only, from copies it takes
  of the mod's data. nginx in front prefers the mod and falls back to it (`docker/nginx.conf`).
- Monocraft (a Minecraft-style font, in `src/fonts` under the OFL) for headings, Inter for everything else (numbers included: the pixel font's
  digits are too easy to misread)

## Where the data comes from

```
Minecraft server (PC)                                         homelab                  browser
live-stats mod: game half ──→ site half: state, history,  ──→  nginx: the mod, or  ──→  one stream,
(stats, chat, mobs, perf)     chat, names and icons, map       the mirror if it's off   /live/events
                                         └── every 2 min ──→  mirror (read-only copy)
```

- **The game half** reads every player's saved statistics from the world when the server
  starts, then follows online players' counters in memory, once a second, and hands the changes
  to the site half as events (`Hub.java`): `snapshot`, `join`, `leave`, `update`, `inventory`,
  `mobs`, `chat`, `signout`, and `perf` once a second.
- **The site half** (`Site.java`) keeps the latest state of every player and streams it to
  browsers: a snapshot, then the changes, as Server-Sent Events. It records history
  (`History.java`, `history.db`): every time a number rises it adds the difference to that
  player's row for the statistic and the hour (`gains_hour`), which is all any graph needs, and
  to the activity feed (`activity`): a row per thing a player is doing, growing while they keep
  at it (more of the same within 20 seconds), plus joins and leaves. Everything is in the feed
  except the four clocks that tick for everyone online (play time and the like), which are only
  in the gains. The game keeps totals alone, so history starts when recording first began.
  `/api/history` (hourly gains per player, for a statistic or a whole type, between two times)
  and `/api/activity` (older feed rows, optionally one player's) answer the page's questions.
- **Performance**: a `perf` sample every second (tick rate over the last five seconds, the
  game's average and slowest tick time, whether it's paused, the process's CPU, heap and
  resident memory, garbage collection, players, loaded chunks and entities), from the mod's own
  clock thread, so a server stuck in a long tick still reports. The site keeps the last two
  minutes for the snapshot and adds each to that minute's row in `perf_minute` (sums and
  extremes, so any bucket size averages exactly), kept 90 days. `/api/perf?from=&to=&step=`
  answers in buckets of 1, 5, 15, 60, 360 or 1440 minutes.
- **Uptime**: whether the server was running, paused (nobody on, so the game waits) or off,
  minute by minute in `uptime_minute`, kept for good, from the same samples.
  `/api/uptime?from=&to=&step=` answers in the same buckets. Both graphs draw it as a strip
  under the bars.
- **Chat**, both ways. Everything everyone can see in game goes out as `chat` events: what
  players say, and the server's own lines (deaths, joins, advancements, `/say`, `/me`) styled as
  the game styles them; private messages never do. The site keeps them in `chat.db` (for good),
  sends the latest 100 with the snapshot and older ones from `/api/chat?before=&limit=`. Anyone
  can read it. A player who types `/web` in game gets a link, only for them, good once for five
  minutes, to `/chat#link=<code>` (after the `#`, so it never reaches a log). The page trades the
  code at `/api/chat/link` and gets a cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, 180 days;
  only its hash is kept, in `chat.db`). Signed in, `/api/chat/send` says it in game as
  `[web] <Name> text`. Each time the mod checks the player isn't banned and is on the whitelist
  (if it's on), and a refusal signs them out everywhere; so does `/web signout` in game, or Sign
  out on the page for that browser. Only JSON from the site's own pages is taken, at most 256
  characters with control characters and `§` codes taken out, five in a burst then one every 1.5 s.
- **Settings**: what the site calls itself (name, tagline, the overview's heading, the join
  address, the description for link previews) and the Mods page's two lists (`needed`: ids of
  the server's mods players need in their own game too; `clientMods`: `{ name, url, note }`
  recommended for players' games), in the server's `config/live-stats/site.json`. Edit it by
  hand or on the Settings page: everyone sees that page (the click sound switch is there), but
  only a player signed in with `/web` who is an operator on the server gets the site's settings
  (checked again on every save, `/api/chat/settings`). `/api/site` gives them to the page with
  whether there's a map and whether this is the mirror.
- **Mods** (`Mods.java`, `/api/mods`): the mods the server runs, listed once at start: the jars
  in its `mods/` folder (not the libraries nested inside them, nor the game, Java and Fabric
  Loader), with name, version, description, authors and homepage. Each one's icon is copied out
  of its jar to `cache/mods/<id>.png` (served at `/data/mods/`), so the mirror has them too, and
  the list goes in the mirror's copy. Which mods players need is the operators' call (above): a
  mod's own `environment` says `*` for nearly everything, whether a client needs it or not.
- **Data packs** (`Datapacks.java`, also in `/api/mods`): every pack in the world's `datapacks`
  folder, enabled or not, and the game's own optional packs that are on (not vanilla, nor the
  packs mods bring), from the game's pack list, at start and after each `/reload` or `/datapack`
  change. Each `pack.png` goes to `cache/datapacks/<key>.png` (served at `/data/datapacks/`).
- **Names, icons, skins, the click** (`Assets.java`, served at `/data/`, built into
  `config/live-stats/cache`, rebuilt when anything below changes, checked every 10 minutes):
  - `assets.json`: the game's name for every statistic, item, block and mob, from the server's
    own `en_us.json`, and which of them have an icon.
  - `icons/item/…`, `icons/entity/…`: first choice is the game's own inventory rendering, from
    an icon export (below) copied into `config/live-stats/icons`. Otherwise a flat texture from a
    Minecraft client jar if there is one (`config/live-stats/client.jar`, or the one BlueMap
    downloads); otherwise none, and the page shows the item's initials. Things with no item of
    their own borrow a lookalike's (`oak_slab` → `oak_planks`, `carrots` → `carrot`, waxed
    copper → copper, potted plants → the plant, carpets → wool).
  - `skins/<uuid>.png`: from Mojang's session server, refreshed once a day.
  - `sounds/click.ogg`: the game's button click, which comes with the icon export. The page
    plays it on every click that does something (`src/lib/click.ts`), unless the visitor turns
    it off on the Settings page.

### Icons

Only a game client can draw items, so icons are an optional extra step. The same jar in a
client's `mods/` (it needs Fabric API there) adds an **Export icons** button to the pause menu
(items can only be drawn with a world loaded; any world or server will do). That draws every
item a page of 48 at a time on black and then white, photographs both, works out each pixel's
colour and transparency from the pair, and saves `live-stats-icons/<namespace>/<item>.png` in the
game folder, with `index.json` saying which version made it and when, and the click sound.
Copy that folder to the server as `config/live-stats/icons`; the site picks it up within ten
minutes. Export again after a Minecraft update. Exports from before icon-export 1.0.3 (the old
separate mod) are ignored: they could swap icons.

## The map

If BlueMap is installed, `/map/` passes everything through to BlueMap's own web server
(`config/bluemap/webserver.conf`'s port on 127.0.0.1, or `LIVE_STATS_BLUEMAP`, `off` for none):
the web app, tiles and live markers. Unrendered tiles answer 204. Without BlueMap the Map tab
isn't shown. BlueMap needs `unsafe-eval` and inline styles, so `/map/` has its own, looser
policy; the stats pages keep the strict one (`Http.java`).

The mirror serves a copy of BlueMap's webroot instead (pushed from the PC by `mc-stats-sync`),
with nobody online: hires tiles and `textures.json` only exist gzipped, and are sent as they are.

## The mirror

The site on its own (`Site.java` with no game, started by `Mirror.java`): every two minutes it
takes `GET /api/mirror` from the mod (the state, `history.db` and `chat.db` as a zip, without the
sign-ins) and `GET /api/mirror/data` (names, icons, skins and the click, only when they've
changed), both needing `Authorization: Bearer <secret>`, the mod's `config/live-stats.secret`.
It serves exactly the same site, everyone offline and the chat read-only, and keeps its last
copy if the mod can't be reached. The `Dockerfile` builds it from this repo alone (the site
package compiled against Gson, SQLite and SLF4J from Maven).

## Local development

```
npm install
npm run dev                  # Vite, proxies /data/, /map/, /live/ and /api/ to STACK_URL (default :8097)
mod/build.sh                 # the jar, website included
cd mod/test && docker compose up -d --wait   # a test server with it, the site on localhost:8111
BASE_URL=http://localhost:8111 npx playwright test    # Chromium, Firefox, phone
```

The tests stand in for the stream with made-up players, so they pass against any running copy
of the site. For the whole homelab arrangement (nginx, the mod, the mirror) against the test
server, and to see the mirror take over when it stops:

```
LIVE_STATS_UPSTREAM=host.docker.internal:8111 LIVE_STATS_SECRET=test-secret EVERY=15 \
  docker compose -f dev/docker-compose.yml up -d --build      # on localhost:8097
```

## Production

**On the PC**: the jar in the EEG server's `mods/` (port 8101, published in its `compose.yaml`;
ufw allows it from the homelab only). Its data:

- `<world>/live-stats/`: `history.db`, `chat.db` and `mobs.json`, so they go with the world and
  its backups. Losing `history.db` loses the graphs and the feed for good.
- `config/live-stats/site.json` (settings), `icons/` (the icon export), `cache/` (built, can go).
- `config/live-stats.secret`: made on first start, for the mirror.

The EEG creative server has the same jar, its site published on the PC's port 8102
(`creative-eeg.chickensplash.dpdns.org`, no map).

**On the homelab**, `~/homelab/mc-stats`: `git pull` then `docker compose up -d --build`. A
pair of containers for each server, none with a published port (the creative pair,
`mc-stats-creative` and `mc-stats-creative-mirror`, is the same again on port 8102, with its
secret as `LIVE_STATS_SECRET_CREATIVE` in `.env`, and the tunnel hostname
`creative-eeg.chickensplash.dpdns.org` → `http://mc-stats-creative:80`):

- `mc-stats` (nginx) on the `edge` network; the tunnel's public hostname
  `eeg.chickensplash.dpdns.org` points at `http://mc-stats:80`. It passes everything to the mod
  on the PC (`LIVE_STATS_UPSTREAM`), and when that can't be reached to the mirror; it also serves
  the custom discs' resource pack at `/data/pack/` from `./sync/data/pack`.
- `mc-stats-mirror`, needing `LIVE_STATS_SECRET` in `.env` beside `docker-compose.yml` (not in
  git), copied from the server's `config/live-stats.secret`. Its copies are in the volume
  `mc-stats_mirror_state`; `./sync/map` is BlueMap's webroot, pushed from the PC every five
  minutes.

## The live-stats mod

Build it with `mod/build.sh [server data folder] [client jar]`: plain `javac` in Docker against
that server's own jars (Minecraft 26.x is unobfuscated, so there is no Gradle or Loom), with the
app built by npm into the jar and SQLite (`sqlite-jdbc`, the common platforms' native libraries
only) nested inside, giving `mod/build/jar/live-stats-<version>.jar`. It needs Fabric API. After
a Minecraft update, rebuild against the new server and try it on the test server first.

Settings, all optional, as environment variables:

- `LIVE_STATS_PORT`: the site's port (8101).
- `LIVE_STATS_SITE`: where `/web`'s links go (`https://eeg.chickensplash.dpdns.org`).
- `LIVE_STATS_SECRET`: the mirror's secret, instead of `config/live-stats.secret`.
- `LIVE_STATS_BLUEMAP`: BlueMap's web server, or `off`.

The test server (`mod/test`) is a flat world in offline mode with Carpet for fake players,
Lithium because the real server has it, and BlueMap:

```
mod/build.sh && cd mod/test && docker compose up -d --wait
docker exec live-stats-test rcon-cli -- player Bot spawn at 0 -60 0 facing 0 0 in minecraft:overworld in survival
docker exec live-stats-test rcon-cli -- 'execute as Bot run web'   # logs /web's link, as Bot can't click it
```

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
- **Live** (`/live/events`): the site's stream. `snapshot` (the server's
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
  iframe; only with BlueMap
- **Mods** (`/mods`): the server's mods as cards (icon, version, description, authors, link),
  those players need marked and summed up in a "To play here" box at the top, then the server's
  data packs (those switched off dimmed), then the mods recommended for players' own games
- **Settings** (`/settings`): for everyone, this browser's click sound; for operators, the site's
  settings, which of the server's mods players need, and the recommended mods (see Settings above)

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
  snapshot and a `mobs` event a second with only what changed (`null` removes a field). Not in `history.db`: there are no graphs of them.

Every hook does nothing for an entity that isn't a named mob but read one field. A failure turns
mob statistics off rather than the game; a mixin that no longer fits the game stops the server
at start (`defaultRequire: 1`), which is what the test server is for. The test server has
Lithium because the real one does, and it changes how entities move.

## History from before recording began

Recording began on 2 Dec 2026 (in the Node relay that came before the site moved into the mod;
its `history.db` and `chat.db` carried straight over); the season began on 18 Nov. A one-off
script, `relay/backfill.mjs` (in git history before 3.0.0), filled the gap: each player's totals
from before recording, spread over the hours the server's logs show them online
(`scripts/sessions.mjs` reads the logs). So the graphs add up to the totals, and anything
before `meta.estimated_before` in `history.db` is an estimate. The server's on, paused and off
bands were filled the same way from the logs (`scripts/uptime.mjs`, `relay/backfill-uptime.mjs`).
The creative server, which never had the relay, was filled the same way on 10 Dec 2026 by
`scripts/backfill-world.mjs <server data folder> [--write | --undo]` (the world's stats files and
logs, run with the server stopped; its pre-backfill `history.db` is in
`~/.local/state/mc-stats-backups/creative-before-backfill-20261210/`).
The site treats an empty server ticking at nothing as paused, as mods before 2.3.1 only said so
for `/tick freeze`.
