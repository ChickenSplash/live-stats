# The EEG deployment

How the author runs it for the EEG survival and creative servers: the mod on a PC, nginx and a read-only mirror on a homelab, so the site stays up while the server is off. None of this is needed to use the mod.

For the EEG survival server it's at `eeg.chickensplash.dpdns.org` (the same address players
join with: Minecraft finds the server through an SRV record, browsers get this site through the
Cloudflare tunnel), with a read-only copy on the homelab for while the server is off (the mirror,
below).

## The mirror

The site on its own (`Site.java` with no game, started by `Mirror.java`): every two minutes it
takes `GET /api/mirror` from the mod (the state, `history.db` and `chat.db` as a zip, without the
sign-ins) and `GET /api/mirror/data` (names, icons, skins and the click, only when they've
changed), both needing `Authorization: Bearer <secret>`, the mod's `config/live-stats.secret`.
It serves exactly the same site, everyone offline and the chat read-only, and keeps its last
copy if the mod can't be reached. The `Dockerfile` builds it from this repo alone (the site
package compiled against Gson, SQLite and SLF4J from Maven).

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
