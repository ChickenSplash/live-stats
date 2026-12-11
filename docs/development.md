# Development

Building the jar, running a test server and the browser tests.

## Building the jar

`mod/build.sh` builds the whole mod, website included, into one jar. Build it with `mod/build.sh [server data folder] [client jar]`: plain `javac` in Docker against
that server's own jars (Minecraft 26.x is unobfuscated, so there is no Gradle or Loom), with the
app built by npm into the jar and SQLite (`sqlite-jdbc`, the common platforms' native libraries
only) nested inside, giving `mod/build/jar/live-stats-<version>.jar`. It needs Fabric API. After
a Minecraft update, rebuild against the new server and try it on the test server first.

### After a Minecraft update

1. Set `VERSION` in `mod/test/compose.yaml`, move the old jar out of `mod/build/jar` (the test server copies that folder into its `mods/`) and start the test server once, so it fetches the new game jars.
2. Make sure the Prism instance for the new version has its Fabric API jar (the client half compiles against it) and has been launched once, so Prism has the client jar.
3. `mod/build.sh mod/test/data`: the Minecraft version is the newest folder in that server's `versions/`, and only it goes on the classpath.
4. Unobfuscated jars make API changes easy to find: unzip the class from the server or client jar into `mod/build/peek/` and run `javap` on it in the `eclipse-temurin:25-jdk` image (no JDK on this PC). Deprecations fail the build (`-Werror`).

26.3 to 26.4 needed: `Component.visit(consumer, style)` to `visitUnbounded`, `isEyeInFluid(FluidTags.WATER)` to `isUnderWater()`, and the screen methods `extractBackground`/`extractRenderState` lost their mouse and partial-tick arguments.

The settings (environment variables and `site.json`) are in the [README](../README.md#configuration).

The test server (`mod/test`) is a flat world in offline mode with Carpet for fake players,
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
BASE_URL=http://localhost:8111 npx playwright test    # Chromium, Firefox, phone
```

The tests stand in for the stream with made-up players, so they pass against any running copy
of the site. For the whole homelab arrangement (nginx, the mod, the mirror) against the test
server, and to see the mirror take over when it stops:

```
LIVE_STATS_UPSTREAM=host.docker.internal:8111 LIVE_STATS_SECRET=test-secret EVERY=15 \
  docker compose -f dev/docker-compose.yml up -d --build      # on localhost:8097
```

## Releasing

1. Bump `version` in `mod/fabric.mod.json` (and the `minecraft` range if the game changed).
2. `mod/build.sh`, then try the jar on the test server.
3. `gh release create v<version> mod/build/jar/live-stats-<version>.jar --title "Live Stats <version>" --notes "..."`:
   the release carries the jar alone.
4. Point the showcase's Download button (`showcase/index.html`) at the new jar
   (`releases/download/v<version>/live-stats-<version>.jar`), push, and `git pull` on the homelab.
5. Upload the same jar to Modrinth and CurseForge (Fabric, server and client, the Minecraft
   version it was built against).
