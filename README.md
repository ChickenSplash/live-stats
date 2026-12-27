# Live Stats

A website for your Minecraft server, served by the server itself. Drop one jar in `mods/` and
every player's statistics are on a web page, updating every second.

**[See the website and screenshots](https://minecraft-mods.chickensplash.dpdns.org/live-stats/)**

- **Live statistics** for every player who has ever joined, with leaderboards and records
- **Inventories** laid out as in the game, with the game's own tooltips
- **History**: graphs of any statistic over time, and a live activity feed
- **Chat both ways**: read the game's chat on the site; players sign in with `/web` to write back
- **Named mobs**: statistics for every name-tagged mob, kept like a player's
- **Performance**: tick rate, tick time, CPU, memory, entities and uptime, live and over 90 days
- **Mods page**: the server's game version, mods and data packs, and which ones players need
- **BlueMap**, if it's installed, on the same site
- No database to set up, no web server, no second program: it's all in the jar

## Requirements

- Minecraft **26.4** or **26.4.1** with either
  - Fabric Loader 0.16 or later and [Fabric API](https://modrinth.com/mod/fabric-api), or
  - NeoForge (26.4 builds)
- Java 25

## Install

1. Download the jar for your loader from the [releases](https://github.com/ChickenSplash/live-stats/releases)
   (`live-stats-fabric-<version>.jar` or `live-stats-neoforge-<version>.jar`) and put it in the
   server's `mods/` folder.
2. Start the server. The site is on port **8101**: `http://<server address>:8101`.
3. Open that port to the internet (or put it behind a reverse proxy, see below) for players to
   reach it.

Players' clients don't need the mod. The same jar in a client only adds an **Export icons**
button at the bottom of the pause menu (see [Icons](#icons)).

## Configuration

**`config/live-stats/server.json`**, made on first start: `port`, the site's port (8101).
Edit it by hand and restart the server.

**`config/live-stats/site.json`**, made on first start: the site's name, tagline, heading, the
address players join with, the description shown in link previews, the site's own public address
(for `/web`'s links; without one they point at `http://localhost:<port>`) and the Mods page's lists. Edit it by hand, or on the site's **Settings**
page while signed in with `/web` as a server operator.

**Environment variables**, all optional:

| Variable | Default | What it does |
| --- | --- | --- |
| `LIVE_STATS_BLUEMAP` | BlueMap's own port | BlueMap's web server, or `off` |
| `LIVE_STATS_SECRET` | `config/live-stats.secret` | The secret for a read-only mirror ([docs/eeg.md](docs/eeg.md)) |

### HTTPS

Everything works over plain HTTP, signing in with `/web` included. Over HTTP, though, the sign-in
cookie travels unencrypted, so someone on the same network (public Wi-Fi, say) could copy it and
chat as that player, or change the site's settings if they're an operator, until they sign out (Settings, under Account).
For that to be safe, put the site behind a reverse proxy with a certificate (Caddy, nginx, a
Cloudflare tunnel) that sends `X-Forwarded-Proto: https`, and set the site's public address to
the `https://` one: the cookie is then marked secure.

### Icons

Mojang's EULA doesn't allow a mod to ship the game's textures or sounds, so the item pictures
come from your own copy of the game, made once in a few minutes. Until then items show as empty
squares, and the site's Settings page tells operators how (signed in with `/web`). It tells them
again if a later Minecraft update adds items the pictures don't have yet.

1. Put the same jar (and Fabric API, on Fabric) in a client's `mods/`, join any world and press **Export
   icons** at the bottom of the pause menu.
2. Copy the `live-stats-icons` folder from the game folder into the server's `config/live-stats`
   folder, as it is. The site picks it up within a minute of the copy finishing.

Export again after a Minecraft update.

## Where its data lives

- `<world>/live-stats/`: history, chat and named mobs, so world backups include them
- `config/live-stats/`: `server.json`, `site.json`, `live-stats-icons/` (the icon export), and `cache/` (safe to delete)

## Privacy

The site is public to anyone who can reach it: players' statistics, inventories and the chat
(never private messages). Let your players know. Signing in with `/web` respects bans and the
whitelist.

## More

- [Website and screenshots](https://minecraft-mods.chickensplash.dpdns.org/live-stats/)
- [How it works](docs/how-it-works.md): where every number comes from, each page, named mobs
- [Development](docs/development.md): building the jar, the test server, releasing
- [The EEG deployment](docs/eeg.md): a homelab mirror that keeps the site up while the server is off

## Licence

[GPL-3.0-or-later](LICENSE). Monocraft font under the [OFL](src/fonts/Monocraft-LICENSE.txt).
