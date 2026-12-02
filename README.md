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

What isn't statistics still comes from this PC, through `scripts/collect.mjs`:

- `assets.json`: the game's name for every statistic, item, block and mob from the client
  jar's `en_us.json`, and which of them have an icon. Rebuilt only when the jar changes.
- `icons/item/…`, `icons/entity/…`: item and block textures and spawn eggs from the client jar.
  Blocks drawn as models borrow a lookalike texture (`oak_slab` → `oak_planks`); beds, chests,
  banners and shields have none.
- `skins/<uuid>.png`: skins from Mojang's session server, refreshed once a day

Mojang's assets stay out of the repo (`dev/data` is ignored).

```
npm run collect -- --server ~/Games/EEG-Season-8/data \
  --jar ~/.local/share/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar \
  --out dev/data
```

## Pages

- **Overview** (`/`): server totals, whoever is online now, the Live Activity feed (the latest
  10 entries), and podiums for a few records
- **Activity** (`/activity?cat=<category>&stat=<id>&period=<24h|7d|30d|90d|all>&by=<hour|day|week>`):
  a stacked bar chart of how much of a statistic was gained over time, a colour per player
  (the same player always the same colour; click a name to leave them out), with a table of
  the same figures; then the whole feed, by player if wanted, with older rows on request.
  Buckets are days and weeks in the viewer's own time zone. Leaderboards link here.
- **Players** (`/players`): everyone who has played, most played first, with a search
- **Leaderboards** (`/leaderboards/:category?stat=<id>`): one tab per section of the in-game
  Statistics screen; item and mob sections also have an "everything" board
- **Player** (`/players/:name?tab=<category>`): headline numbers with the player's rank, then
  every statistic they have
- **Live** (`/live/events`): the relay's stream, proxied by nginx. `snapshot` (the server's
  state, every player and the latest feed rows), then `join`, `leave`, `update` (each second's
  changed numbers), `activity` (a feed row, new or grown) and `offline`. Everyone online
  counts, spectators included. If the stream can't be opened the page says so and retries
  every 10 s; if it drops, what's on the page stays while it retries.
  Numbers flash green when they change (`Num`).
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
  (`LIVE_STATS_URL`). The volume `mc-stats_relay_state` holds its state file and `history.db`.
  Losing the state file only matters while the Minecraft server is off (the site is empty
  until it next starts); losing `history.db` loses the graphs and the feed for good.

## The live-stats mod

`mod/` is a small server-side Fabric mod (players install nothing). When the server starts it
reads every player's saved statistics from `<world>/players/stats` (names from
`usercache.json`). From then on, once a second on the server thread, it compares each online
player's counters with what it last sent, and streams the differences over HTTP on port 8101
(`LIVE_STATS_PORT` to change it):

- `GET /events`: Server-Sent Events. `snapshot` (every player: name, whether they're on, when
  they were last seen, all their statistics), then `join` (that player's statistics afresh),
  `update` (only the numbers that changed) and `leave`, and a keep-alive comment every 15
  seconds. At most 50 listeners; one that falls far behind is dropped.
- `GET /stats`: a snapshot as JSON, for `curl`.

It only reads, and only what the site publishes anyway, but the port should still be reachable
from the relay alone, never from the internet.

Build it with `mod/build.sh [server data folder]`: plain `javac` in Docker against that
server's own jars (Minecraft 26.x is unobfuscated, so there is no Gradle or Loom), giving
`mod/build/jar/live-stats-<version>.jar` for the server's `mods/` folder. It needs Fabric API
there. After a Minecraft update, rebuild against the new server and try it on the test server
first:

```
mod/build.sh
cd mod/test && docker compose up -d --wait        # flat world, offline mode, Carpet for fake players
docker exec live-stats-test rcon-cli player Bot spawn at 0 -60 0 facing 0 0 in minecraft:overworld in survival
curl -N localhost:8111/events
LIVE_STATS_URL=http://host.docker.internal:8111 docker compose -f dev/docker-compose.yml up -d --build   # the relay and site against it
```

## History from before recording began

The relay began recording on 2 Dec 2026; the season began on 18 Nov. `relay/backfill.mjs` filled the gap once: each player's totals from before recording, spread over the hours the server's logs show them online (`scripts/sessions.mjs` reads the logs). So the graphs add up to the totals, and anything before `meta.estimated_before` in `history.db` is an estimate, which the page says. `--undo` removes it; the files as they were are in `before-backfill/` in the relay's volume.
