# Development

Building the jar, running a test server and the browser tests.

## Building the jars

`mod/build.sh [Fabric server data folder] [client jar]` builds the whole mod, website included,
for both loaders: plain `javac` in Docker against the servers' own jars (Minecraft 26.x is
unobfuscated, so there is no Gradle, Loom or ModDevGradle, and the same classes work under
either loader), with the app built by npm and SQLite (`sqlite-jdbc`, the common platforms'
native libraries only) nested inside, giving

- `mod/build/jar/fabric/live-stats-fabric-<version>.jar`
- `mod/build/jar/neoforge/live-stats-neoforge-<version>.jar`

The layout:

| Folder | What | Compiled against |
|---|---|---|
| `mod/common/src` | nearly everything, mixins included | the plain game (the Fabric server's jars, minus Fabric) |
| `mod/common/client` | the icon export | the client jar and Prism's libraries |
| `mod/fabric/` | entry points, `fabric.mod.json` (the version lives here) | Fabric API from that server's `mods/`, Prism's for the client |
| `mod/neoforge/` | entry points, `neoforge.mods.toml` (`${version}` and `${minecraft}` filled in from `fabric.mod.json`) | the NeoForge test server's `libraries/` (`mod/test-neoforge`) |

So the NeoForge test server must have started once (it installs NeoForge), and again after
changing its `NEOFORGE_VERSION`. Keep `common/` free of loader classes: anything a loader has
to provide goes through `Platform` or an entry point. NeoForge mod ids can't have dashes, so
there the mod is `live_stats`. SQLite is nested the Fabric way (`META-INF/jars`, with a
`fabric.mod.json`) and the NeoForge way (`META-INF/jarjar` with `metadata.json`).

After a Minecraft update, rebuild against the new servers and try both on their test servers first.

### After a Minecraft update

1. Set `VERSION` in `mod/test/compose.yaml` (and `VERSION` plus `NEOFORGE_VERSION` in `mod/test-neoforge/compose.yaml`), move the old jars out of `mod/build/jar` (each test server copies its loader's folder into its `mods/`) and start both test servers once, so they fetch the new game jars. Then move the old version's folders out of `mod/test-neoforge/data/libraries/net/neoforged/{neoforge,minecraft-server-patched}`, or both versions end up on the classpath.
2. Make sure the Prism instance for the new version has its Fabric API jar (the client half compiles against it) and has been launched once, so Prism has the client jar (or download it from Mojang's version manifest and pass it as `build.sh`'s second argument).
3. `mod/build.sh mod/test/data`: the Minecraft version is the newest folder in that server's `versions/`, and only it goes on the classpath.
4. Unobfuscated jars make API changes easy to find: unzip the class from the server or client jar into `mod/build/peek/` and run `javap` on it in the `eclipse-temurin:25-jdk` image (no JDK on this PC). Deprecations fail the build (`-Werror`).

26.4 to 26.4.1 needed no code changes, and the jar built against 26.4.1 also runs on 26.4 (both loaders tried).

26.3 to 26.4 needed: `Component.visit(consumer, style)` to `visitUnbounded`, `isEyeInFluid(FluidTags.WATER)` to `isUnderWater()`, and the screen methods `extractBackground`/`extractRenderState` lost their mouse and partial-tick arguments.

The settings (environment variables and `site.json`) are in the [README](../README.md#configuration).

The NeoForge test server (`mod/test-neoforge`, site on `localhost:8113`, game on `localhost:25597`)
is the same with NeoForge and nothing else: no Carpet, so no fake players there; `rcon-cli say`
checks chat.

The Fabric test server (`mod/test`) is a flat world in offline mode with Carpet for fake players,
Lithium because the real server has it, and BlueMap:

```
mod/build.sh && cd mod/test && docker compose up -d --wait
docker exec live-stats-test rcon-cli -- player Bot spawn at 0 -60 0 facing 0 0 in minecraft:overworld in survival
docker exec live-stats-test rcon-cli -- 'execute as Bot run web'   # logs /web's link, as Bot can't click it
```

## The app on its own

```
npm install
npm run dev                  # Vite, proxies /data/, /map/, /live/ and /api/ to STACK_URL (default :8097)
mod/build.sh                 # the jar, website included
cd mod/test && docker compose up -d --wait   # a test server with it, the site on localhost:8111
BASE_URL=http://localhost:8111 npx playwright test    # Chromium, Firefox, phone (8113 for NeoForge)
```

The tests stand in for the stream with made-up players, so they pass against any running copy
of the site. For the whole homelab arrangement (nginx, the mod, the mirror) against the test
server, and to see the mirror take over when it stops:

```
LIVE_STATS_UPSTREAM=host.docker.internal:8111 LIVE_STATS_SECRET=test-secret EVERY=15 \
  docker compose -f dev/docker-compose.yml up -d --build      # on localhost:8097
```

## Releasing

1. Bump `version` in `mod/fabric/fabric.mod.json` (and the `minecraft` range if the game changed).
2. `mod/build.sh`, then try both jars on their test servers.
3. `gh release create v<version> mod/build/jar/fabric/live-stats-fabric-<version>.jar mod/build/jar/neoforge/live-stats-neoforge-<version>.jar --title "Live Stats <version>" --notes "..."`:
   the release carries the two jars alone. Publishing it runs `.github/workflows/publish.yml`, which
   uploads each jar to Modrinth and CurseForge (`<version>+fabric`, `<version>+neoforge`, the notes as
   the changelog). Check it in the Actions tab; a failed run can be started again there for the same tag.
   Secrets `MODRINTH_TOKEN` and `CURSEFORGE_TOKEN` are set on the repo (`gh secret set`).
4. Nothing to change on the showcase: its Download button opens the latest release. After a showcase
   edit, push and `git pull` on the homelab.
5. `scripts/modrinth.py page` only when the page text (`docs/modrinth.md`) changes. CurseForge has no
   API for its description: paste the same file there (Markdown mode). Its pictures load from
   `raw.githubusercontent.com/.../main/showcase/shots/*.webp`, so renaming or deleting a shot breaks
   both pages until they're updated.
