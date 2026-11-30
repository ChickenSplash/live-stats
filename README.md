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
- **Live badge** (header): `/status.json` is BlueMap's overworld player list (every visible
  online player, those in other dimensions marked foreign), or `{"online":false}` while
  BlueMap, and so the server, is unreachable. Polled every 30 s; online players also get a dot.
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
