A website for your Minecraft server, served by the server itself. Drop one jar in `mods/` and every player's statistics are on a web page, updating every second.

**See it running:** [live-stats.chickensplash.dpdns.org](https://live-stats.chickensplash.dpdns.org)

## Features

- **Live statistics** for every player who has ever joined, with leaderboards and records
- **Inventories** laid out as in the game, with the game's own tooltips
- **History**: graphs of any statistic over time, and a live activity feed
- **Chat both ways**: read the game's chat on the site; players sign in with `/web` to write back
- **Named mobs**: statistics for every name-tagged mob, kept like a player's
- **Performance**: tick rate, tick time, CPU, memory, entities and uptime, live and over 90 days
- **Mods page**: the server's mods and data packs, and which ones players need
- **BlueMap**, if it's installed, on the same site
- No database to set up, no web server, no second program: it's all in the jar

## Install

1. Put the jar and [Fabric API](https://modrinth.com/mod/fabric-api) in the server's `mods/` folder.
2. Start the server. The site is on `http://localhost:8101` (or the server's own address from other devices at home).
3. To let friends see it, port forward 8101, or put it behind a reverse proxy.

Players don't need the mod. The same jar in your own game adds an **Export icons** button to the pause menu, for the item pictures (below).

## Item pictures

Mojang's EULA doesn't allow a mod to ship the game's textures, so the item pictures are made once from your own game, in a few minutes. Until then items show as empty squares, and the site's Settings page walks operators through it.

## Configuration

- `config/live-stats/server.json`: the site's port (8101).
- `config/live-stats/site.json`: the site's name, tagline, join address and more. Also editable on the site's **Settings** page by an operator signed in with `/web`.

Everything works over plain HTTP. For sign-ins to be safe on shared networks, put it behind a reverse proxy with HTTPS. See the [README](https://github.com/ChickenSplash/live-stats#https).

## Privacy

- The site is public to anyone who can reach it: players' statistics, inventories and the chat (never private messages). Let your players know.
- Its data stays on your server: history, chat and named mobs in `<world>/live-stats/`, so world backups include them.
- The only outside request is to Mojang's session server, for player skins.

## Links

- [Source and documentation](https://github.com/ChickenSplash/live-stats)
- [How it works](https://github.com/ChickenSplash/live-stats/blob/main/docs/how-it-works.md)
- [Report an issue](https://github.com/ChickenSplash/live-stats/issues)
