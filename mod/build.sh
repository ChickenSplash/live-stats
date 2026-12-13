#!/usr/bin/env bash
# Builds the whole mod, website included, for Fabric and for NeoForge: plain javac in Docker, no
# Gradle, Loom or ModDevGradle (Minecraft 26.x ships unobfuscated, so it compiles straight against
# the game's own jars, and the same classes work under either loader).
#
#   mod/build.sh [Fabric server data folder] [client jar]
#     →  mod/build/jar/fabric/live-stats-fabric-<version>.jar
#        mod/build/jar/neoforge/live-stats-neoforge-<version>.jar
#
# - common/ is nearly all of it, compiled once against the plain game; fabric/ and neoforge/ are
#   each loader's entry points, compiled against that loader. Each jar is common + its loader.
# - The Fabric half compiles against a Fabric server's jars (the real one by default) and Fabric
#   API from it; the NeoForge half against the NeoForge test server's (mod/test-neoforge, which
#   must have started once). The client halves (the icon export) against a client jar and the
#   libraries Prism Launcher keeps.
# - The website (the repo's React app) is built with npm and goes in both jars under web/.
# - SQLite (xerial's sqlite-jdbc) goes inside as a nested jar, in each loader's own way, keeping
#   only the common platforms' native libraries.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
data=$(realpath "${1:-$HOME/Games/EEG-Season-8/data}")
neo=$here/test-neoforge/data
prism=$HOME/.local/share/PrismLauncher
# The Minecraft version comes from the server's own jars: the newest in versions/, and only that one
# goes on the classpath (a server keeps the old version's folder after an update).
mc=$(ls "$data/versions" | sort -V | tail -1)
client=${2:-$prism/libraries/com/mojang/minecraft/$mc/minecraft-$mc-client.jar}
version=$(grep -oP '"version":\s*"\K[^"]+' "$here/fabric/fabric.mod.json")
# Fabric's "~26.4" is NeoForge's "[26.4,26.5)".
range=$(grep -oP '"minecraft":\s*"~\K[0-9.]+' "$here/fabric/fabric.mod.json")
neo_range="[$range,${range%.*}.$(( ${range##*.} + 1 )))"
sqlite_version=3.55.0.0

[[ -f $(ls "$neo"/libraries/net/neoforged/neoforge/*/neoforge-*-universal.jar 2>/dev/null | head -1) ]] || {
  echo "No NeoForge to build against: start the NeoForge test server once (cd mod/test-neoforge && docker compose up -d)" >&2
  exit 1
}

b=$here/build
rm -rf "$b/classes" "$b/client-classes" "$b/api" "$b/lib" "$b/jar" "$b/nested" "$b/peek" "$b/out" "$b/pack" "$b/web" "$b"/sqlite-*.jar
mkdir -p "$b/api/client" "$b/lib" "$b/nested" "$b/cache" "$b/web" "$b/jar/fabric" "$b/jar/neoforge"
for part in common common-client fabric fabric-client neoforge neoforge-client; do mkdir -p "$b/out/$part"; done

# The website.
(cd "$repo" && npm run build --silent)
cp -r "$repo/dist/." "$b/web/"
# Text files also gzipped, for browsers that take it (all of them).
find "$b/web" -type f \( -name '*.html' -o -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.json' -o -name '*.txt' \) \
  -size +1k -exec gzip -9 -k -n {} +

# SQLite, trimmed: nested in the Fabric jar with a fabric.mod.json of its own (so Fabric can share it
# with any other mod that has a newer one), and plain in the NeoForge jar, which JarJar loads as a library.
sqlite=$b/cache/sqlite-jdbc-$sqlite_version.jar
[[ -f $sqlite ]] || curl -fsSL -o "$sqlite" "https://repo1.maven.org/maven2/org/xerial/sqlite-jdbc/$sqlite_version/sqlite-jdbc-$sqlite_version.jar"
(
  cd "$b/nested"
  unzip -qq "$sqlite"
  for dir in org/sqlite/native/*/*/; do
    case $dir in
      */Linux/x86_64/ | */Linux/aarch64/ | */Linux-Musl/x86_64/ | */Linux-Musl/aarch64/ | \
      */Windows/x86_64/ | */Windows/aarch64/ | */Mac/x86_64/ | */Mac/aarch64/) ;;
      *) rm -rf "$dir" ;;
    esac
  done
  zip -qr -X "$b/sqlite-neoforge.jar" .
  cat > fabric.mod.json <<EOF
{"schemaVersion": 1, "id": "org_xerial_sqlite-jdbc", "version": "$sqlite_version", "name": "sqlite-jdbc", "custom": {"fabric-loom:generated": true}}
EOF
  zip -qr -X "$b/sqlite-fabric.jar" .
)

# The Fabric API modules the code uses: the server's copy for the server half, Prism's for the client half.
unzip -qq -j "$(ls "$data"/mods/fabric-api-*.jar | head -1)" 'META-INF/jars/fabric-api-base-*.jar' 'META-INF/jars/fabric-lifecycle-events-v1-*.jar' \
  'META-INF/jars/fabric-command-api-v2-*.jar' -d "$b/api"
unzip -qq -j "$(ls "$prism"/instances/*/minecraft/mods/fabric-api-*+"$mc".jar | head -1)" 'META-INF/jars/fabric-api-base-*.jar' \
  'META-INF/jars/fabric-screen-api-v1-*.jar' -d "$b/api/client"

# Docker Desktop only shares some folders, so the client's jars go through the build folder.
cp "$client" "$b/lib/client.jar"
find "$prism/libraries" -name '*.jar' \
  -not -path '*/com/mojang/minecraft/*' -not -path '*/sponge-mixin/*' -not -path '*/net/neoforged/*' \
  -exec cp -t "$b/lib" {} +

docker run --rm \
  -v "$here:/mod" -v "$data/versions/$mc:/mc/versions/$mc:ro" -v "$data/libraries:/mc/libraries:ro" \
  eclipse-temurin:25-jdk sh -euc '
    javac() { command javac --release 25 -Xlint:all,-classfile,-processing -Werror -proc:none "$@"; }
    jars() { find "$@" -name "*.jar" | tr "\n" ":"; }
    # Mixin last, for its annotations, so its own old copy of Gson never comes first.
    mixin=$(find /mc/libraries -path "*/sponge-mixin/*" -name "*.jar" | sort | tail -1)
    sqlite=/mod/build/cache/sqlite-jdbc-'"$sqlite_version"'.jar
    # The plain game and its libraries: no loader at all, so common/ can only use what both have.
    # The installer tools bundle old copies of Gson too, which would shadow the one the game uses.
    game=$(find /mc/versions /mc/libraries -name "*.jar" -not -path "*/net/fabricmc/*" -not -path "*/net/neoforged/*" \
      -not -path "*/net/minecraft/server/*" | tr "\n" ":")
    javac -cp "$game$sqlite:$mixin" -d /mod/build/out/common $(find /mod/common/src -name "*.java")

    fabric=$(find /mc/libraries -path "*/net/fabricmc/*" -name "*.jar" -not -path "*/sponge-mixin/*" | tr "\n" ":")
    api=$(find /mod/build/api -maxdepth 1 -name "*.jar" | tr "\n" ":")
    javac -cp "$game$fabric$api/mod/build/out/common:$mixin" -d /mod/build/out/fabric $(find /mod/fabric/src -name "*.java")

    # NeoForge: its patched game and libraries, from the NeoForge test server.
    neo=$(find /mod/test-neoforge/data/libraries -name "*.jar" -not -path "*/installertools/*" -not -path "*/net/minecraft/server/*" \
      -not -path "*/sponge-mixin/*" | tr "\n" ":")
    javac -cp "$neo/mod/build/out/common:$mixin" -d /mod/build/out/neoforge $(find /mod/neoforge/src -name "*.java")

    # The client halves see only the client, its libraries and their loader.
    client=$(jars /mod/build/lib)
    javac -cp "$client" -d /mod/build/out/common-client $(find /mod/common/client -name "*.java")
    javac -cp "$client$(jars /mod/build/api/client)/mod/build/out/common-client" -d /mod/build/out/fabric-client $(find /mod/fabric/client -name "*.java")
    nf=$(find /mod/test-neoforge/data/libraries/net/neoforged -name "*.jar" -not -path "*/installertools/*" -not -path "*/minecraft-server-patched/*" | tr "\n" ":")
    javac -cp "$client$nf/mod/build/out/common-client" -d /mod/build/out/neoforge-client $(find /mod/neoforge/client -name "*.java")
  '

# Each jar: the common classes, the website and assets, then its loader's classes and metadata.
pack() {
  local loader=$1 dir=$b/pack/$1
  mkdir -p "$dir"
  cp -r "$b/out/common/." "$b/out/common-client/." "$b/out/$loader/." "$b/out/$loader-client/." "$dir/"
  mkdir -p "$dir/web" && cp -r "$b/web/." "$dir/web/"
  cp -r "$here/common/assets" "$here/common/live-stats.mixins.json" "$dir/"
}
pack fabric
# Each jar carries its loader in its version (3.4.1+fabric, 3.4.1+neoforge), as the Modrinth versions
# do, so CurseForge's duplicate check doesn't take the NeoForge jar for a copy of the Fabric one.
sed "s/\"version\": \"$version\"/\"version\": \"$version+fabric\"/" "$here/fabric/fabric.mod.json" > "$b/pack/fabric/fabric.mod.json"
mkdir -p "$b/pack/fabric/META-INF/jars" && cp "$b/sqlite-fabric.jar" "$b/pack/fabric/META-INF/jars/sqlite-jdbc.jar"

pack neoforge
mkdir -p "$b/pack/neoforge/META-INF/jarjar"
sed -e "s/\${version}/$version+neoforge/" -e "s/\${minecraft}/$neo_range/" "$here/neoforge/neoforge.mods.toml" > "$b/pack/neoforge/META-INF/neoforge.mods.toml"
cp "$b/sqlite-neoforge.jar" "$b/pack/neoforge/META-INF/jarjar/sqlite-jdbc.jar"
cat > "$b/pack/neoforge/META-INF/jarjar/metadata.json" <<EOF
{"jars": [{"identifier": {"group": "org.xerial", "artifact": "sqlite-jdbc"},
  "version": {"range": "[$sqlite_version,)", "artifactVersion": "$sqlite_version"},
  "path": "META-INF/jarjar/sqlite-jdbc.jar", "isObfuscated": false}]}
EOF

for loader in fabric neoforge; do
  out=$b/jar/$loader/live-stats-$loader-$version.jar
  (cd "$b/pack/$loader" && zip -qr -X "$out" .)
  echo "Built $out ($(du -h "$out" | cut -f1))"
done
