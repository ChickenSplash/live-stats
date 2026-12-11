#!/usr/bin/env bash
# Builds the whole mod, website included, into one jar: plain javac in Docker, no Gradle or Loom
# (Minecraft 26.x ships unobfuscated, so it compiles straight against the game's own jars).
#
#   mod/build.sh [server data folder] [client jar]   →   mod/build/jar/live-stats-<version>.jar
#
# - The website (the repo's React app) is built with npm and goes in the jar under web/.
# - The server half compiles against that server's jars; the client half (the icon export) against
#   a client jar and the libraries Prism Launcher keeps.
# - SQLite (xerial's sqlite-jdbc) goes inside as a nested jar, which Fabric loads, keeping only
#   the common platforms' native libraries.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
data=$(realpath "${1:-$HOME/Games/EEG-Season-8/data}")
prism=$HOME/.local/share/PrismLauncher
# The Minecraft version comes from the server's own jars: the newest in versions/, and only that one
# goes on the classpath (a server keeps the old version's folder after an update).
mc=$(ls "$data/versions" | sort -V | tail -1)
client=${2:-$prism/libraries/com/mojang/minecraft/$mc/minecraft-$mc-client.jar}
version=$(grep -oP '"version":\s*"\K[^"]+' "$here/fabric.mod.json")
sqlite_version=3.55.0.0

b=$here/build
rm -rf "$b/classes" "$b/client-classes" "$b/api" "$b/lib" "$b/jar" "$b/nested" "$b/peek"
mkdir -p "$b/api" "$b/classes" "$b/client-classes" "$b/jar" "$b/lib" "$b/nested" "$b/cache"

# The website.
(cd "$repo" && npm run build --silent)
mkdir -p "$b/classes/web"
cp -r "$repo/dist/." "$b/classes/web/"
# Text files also gzipped, for browsers that take it (all of them).
find "$b/classes/web" -type f \( -name '*.html' -o -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.json' -o -name '*.txt' \) \
  -size +1k -exec gzip -9 -k -n {} +

# SQLite, as a nested jar Fabric can load and share with any other mod that has a newer one.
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
  cat > fabric.mod.json <<EOF
{"schemaVersion": 1, "id": "org_xerial_sqlite-jdbc", "version": "$sqlite_version", "name": "sqlite-jdbc", "custom": {"fabric-loom:generated": true}}
EOF
  mkdir -p "$b/classes/META-INF/jars"
  zip -qr -X "$b/classes/META-INF/jars/sqlite-jdbc.jar" .
)

# The Fabric API modules the code uses: the server's copy for the server half, Prism's for the client half.
unzip -qq -j "$(ls "$data"/mods/fabric-api-*.jar | head -1)" 'META-INF/jars/fabric-api-base-*.jar' 'META-INF/jars/fabric-lifecycle-events-v1-*.jar' \
  'META-INF/jars/fabric-networking-api-v1-*.jar' 'META-INF/jars/fabric-message-api-v1-*.jar' \
  'META-INF/jars/fabric-command-api-v2-*.jar' -d "$b/api"
mkdir -p "$b/api/client"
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
    # Mixin and the installer tools bundle their own old copies of Gson, which would shadow the one the game uses.
    cp=$(find /mc/versions /mc/libraries /mod/build/api -maxdepth 20 -name "*.jar" -not -path "/mod/build/api/client/*" \
      -not -path "*/sponge-mixin/*" -not -path "*/net/neoforged/*" -not -path "*/net/minecraft/server/*" | tr "\n" ":")
    # Mixin last, for its annotations, so its Gson never comes first.
    cp="$cp/mod/build/cache/sqlite-jdbc-'"$sqlite_version"'.jar:$(find /mc/libraries -path "*/sponge-mixin/*" -name "*.jar" | sort | tail -1)"
    javac --release 25 -Xlint:all,-classfile -Werror -proc:none -cp "$cp" -d /mod/build/classes $(find /mod/src -name "*.java")

    # The client half sees only the client and its libraries.
    ccp=$(find /mod/build/lib /mod/build/api/client -name "*.jar" | tr "\n" ":")
    javac --release 25 -Xlint:all,-classfile,-processing -Werror -proc:none -cp "$ccp" -d /mod/build/client-classes $(find /mod/client -name "*.java")
    cp -r /mod/build/client-classes/. /mod/build/classes/

    cp /mod/fabric.mod.json /mod/live-stats.mixins.json /mod/build/classes/
    cp -r /mod/assets /mod/build/classes/
    jar --create --file "/mod/build/jar/live-stats-'"$version"'.jar" -C /mod/build/classes .
  '
echo "Built $b/jar/live-stats-$version.jar ($(du -h "$b/jar/live-stats-$version.jar" | cut -f1))"
