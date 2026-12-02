# mc-stats

Player statistics for the EEG survival Minecraft server, at `eeg.chickensplash.dpdns.org`
(the same address players join with: Minecraft finds the server through an SRV record, browsers
get this site through the Cloudflare tunnel).

## Stack

- React 19 + TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query
- nginx serves the build and the collected data. No back end.
- Monocraft (a Minecraft-style font, in `src/fonts` under the OFL) for headings, Inter for everything else (numbers included: the pixel font's
  digits are too easy to misread)

## Where the data comes from

The game keeps every player's statistics (the in-game Statistics screen) as JSON in
`<world>/players/stats/<uuid>.json`, saved on logout and at each autosave.
`scripts/collect.mjs` turns those into one folder:

- `stats.json`: every player's stats, names from `usercache.json`, labels from the client
  jar's `en_us.json`, and which icons exist
- `icons/item/…`, `icons/entity/…`: item and block textures and spawn eggs from the client jar,
  only for stats that appear. Blocks drawn as models borrow a lookalike texture (`oak_slab` →
  `oak_planks`); beds, chests, banners and shields have none.
- `skins/<uuid>.png`: skins from Mojang's session server, refreshed once a day

Mojang's assets and the players' data stay out of the repo (`dev/data` and `data` are ignored).

```
npm run collect -- --server ~/Games/EEG-Season-8/data \
  --jar ~/.local/share/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar \
  --out dev/data
```

## Pages

- **Overview** (`/`): server totals, player cards, and podiums for a few records
- **Leaderboards** (`/leaderboards/:category?stat=<id>`): one tab per section of the in-game
  Statistics screen; item and mob sections also have an "everything" board
- **Player** (`/players/:name?tab=<category>`): headline numbers with the player's rank, then
  every statistic they have
- **Live** (`/live/events`): a Server-Sent Events stream from the live-stats mod inside the
  Minecraft server (`mod/`, see below), proxied by nginx. It carries everyone online
  (spectators included) with their statistics as the game holds them in memory, then joins,
  leaves and each second's changed numbers. The page lays those over `stats.json`, and the
  header badge and the dots on online players come from it too: the stream being open is what
  "online" means. While the server is down nginx answers 204 and the page retries every 10 s.
  Numbers flash green when they change (`Num`), and the overview's Live Activity feed lists
  what has happened since the page opened: joins, leaves and each gain in a statistic, with
  the constant or repeated ones (play time, jumps, tool use, pick-ups) left out and all
  distances added up as "Travelled".
- **Map** (`/map`): BlueMap's own web app, served at `/map/` (with the slash) and shown in an
  iframe

## The map

BlueMap runs as a mod on the Minecraft server and renders into its webroot
(`<server>/bluemap/web`). That folder is pushed here like the stats and served as static files;
`gzip_static` serves the gzipped hires tiles and missing tiles answer 204. Only the live data
(`/map/maps/<map>/live/`: player positions, markers, and the update stream) is proxied to
BlueMap's own web server on the PC (`BLUEMAP_URL`). While the PC is off the map still works,
showing nobody online. BlueMap needs `unsafe-eval` and inline styles, so `/map/` has its own,
looser policy (`docker/map-headers.conf`); the stats pages keep the strict one.

## Local development

```
npm install
npm run collect -- --server … --jar …               # fills dev/data
rsync -a <server>/bluemap/web/ dev/map/              # optional: a copy of the map
docker compose -f dev/docker-compose.yml up -d --build   # production image on localhost:8097
npm run dev                                          # Vite, proxies /data/ and /map/ to :8097
npx playwright test                                  # against :8097, Chromium, Firefox, phone
```

## Production

On the homelab, `~/homelab/mc-stats`: `docker compose up -d --build`. The container `mc-stats`
sits on the `edge` network with no published port; the tunnel's public hostname
`eeg.chickensplash.dpdns.org` points at `http://mc-stats:80`. `./sync/data` (stats) and
`./sync/map` (BlueMap's webroot) are mounted read-only and kept current from the PC every five
minutes (collect, then rsync with a key that can only write into `./sync`).

## The live-stats mod

`mod/` is a small server-side Fabric mod (players install nothing). Once a second, on the
server thread, it compares every online player's statistics with what it last sent and streams
the differences over HTTP on port 8101 (`LIVE_STATS_PORT` to change it):

- `GET /events`: Server-Sent Events. `snapshot` (everyone online, with all their statistics),
  then `join`, `leave` and `update` (only the numbers that changed), and a keep-alive comment
  every 15 seconds. At most 50 listeners; one that falls far behind is dropped.
- `GET /stats`: the latest snapshot as JSON, for `curl`.

It only reads, and only what the site publishes anyway, but the port should still be reachable
from the web server alone (nginx's `LIVE_STATS_URL`), never from the internet.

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
LIVE_STATS_URL=http://host.docker.internal:8111 docker compose -f dev/docker-compose.yml up -d --build   # the site against it
```
