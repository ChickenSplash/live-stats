**Give your Minecraft server its own website.** Everyone can see who's online, who's played the most, what's in their inventory and what's been happening, updating live as you play.

![The overview page: server totals, players online now, and records](https://raw.githubusercontent.com/ChickenSplash/live-stats/main/showcase/shots/overview.webp)

### 🌐 [See the website and screenshots](https://minecraft-mods.chickensplash.dpdns.org/live-stats/)

## What you get

- **Player stats**: blocks mined, mobs killed, distance travelled, deaths and much more, for everyone who has ever joined
- **Leaderboards** to see who's top at everything
- **Inventories**, looking just like they do in the game
- **Graphs** of how things change over time, and a feed of what's been happening
- **Chat from the website**: read the game's chat, and type `/web` in game to join in from your phone or browser
- **Named pets and mobs**: anything you've put a name tag on gets its own stats
- **Server health**: see straight away if the server is lagging
- **Mods page**: shows players which mods they need to join
- **Your map**, if you use BlueMap, on the same website

Nothing else to install or pay for: no separate website hosting, no database. It's all in the one file.

## How to set it up

1. Put this mod in your server's `mods` folder.
2. Start the server.
3. Open **http://localhost:8101** in a browser on the same computer.
4. Type `/web` in game to login to the website. Step by step process to set up Mojang assets (see below).
5. To let friends see it from their homes, port forward **8101**.

Players don't need to install anything.

### Item pictures

Mojang doesn't let mods include the game's pictures, so you make them once from your own game, which takes a few minutes. Until then items show as blank squares. Sign in with `/web` as an operator and the website's **Settings** page walks you through it, step by step.

### Changing the name and look

Sign in with `/web` as an operator and open **Settings** on the website to set your server's name, tagline and join address.

## Good to know

- **Everything on the website is public** to anyone who can open it: stats, inventories and chat (never private messages). Let your players know.
- **Your data stays on your server.** It's saved in your world folder, so your normal world backups include it. The only outside connection is to Mojang, for player skins.
- Works over plain `http://`. For extra safety on shared networks, you can put it behind HTTPS ([how](https://github.com/ChickenSplash/live-stats#https)).

## Screenshots

**Every inventory, as the game draws it**

![A player's page with their inventory and a sword's tooltip](https://raw.githubusercontent.com/ChickenSplash/live-stats/main/showcase/shots/inventory.webp)

**Leaderboards for every statistic**

![The Mined leaderboard](https://raw.githubusercontent.com/ChickenSplash/live-stats/main/showcase/shots/leaderboards.webp)

**The chat, from anywhere**

![The chat page](https://raw.githubusercontent.com/ChickenSplash/live-stats/main/showcase/shots/chat.webp)

**See lag before players do**

![The performance page with live tick times](https://raw.githubusercontent.com/ChickenSplash/live-stats/main/showcase/shots/performance.webp)

**What to install to join**

![The mods page](https://raw.githubusercontent.com/ChickenSplash/live-stats/main/showcase/shots/mods.webp)

## More

- [Website and screenshots](https://minecraft-mods.chickensplash.dpdns.org/live-stats/)
- [Full documentation and source code](https://github.com/ChickenSplash/live-stats)
- [Report a problem or ask a question](https://github.com/ChickenSplash/live-stats/issues)

A lot more tracking and settings to come!
