#!/usr/bin/env bash
# Builds the mod with plain javac in Docker. Minecraft 26.x ships unobfuscated, so it compiles
# straight against a server's own jars: no Gradle, no Loom.
#   mod/build.sh [server data folder]   →   mod/build/jar/live-stats-<version>.jar
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
data=${1:-$HOME/Games/EEG-Season-8/data}
version=$(grep -oP '"version":\s*"\K[^"]+' "$here/fabric.mod.json")
api=$(ls "$data"/mods/fabric-api-*.jar | head -1)

rm -rf "$here/build"
mkdir -p "$here/build/api" "$here/build/classes" "$here/build/jar"
unzip -qq -j "$api" 'META-INF/jars/fabric-api-base-*.jar' 'META-INF/jars/fabric-lifecycle-events-v1-*.jar' \
  'META-INF/jars/fabric-networking-api-v1-*.jar' 'META-INF/jars/fabric-message-api-v1-*.jar' \
  'META-INF/jars/fabric-command-api-v2-*.jar' -d "$here/build/api"

docker run --rm \
  -v "$here:/mod" -v "$data/versions:/mc/versions:ro" -v "$data/libraries:/mc/libraries:ro" \
  eclipse-temurin:25-jdk sh -euc '
    # Mixin and the installer tools bundle their own old copies of Gson, which would shadow the one the game uses.
    cp=$(find /mc/versions /mc/libraries /mod/build/api -name "*.jar" \
      -not -path "*/sponge-mixin/*" -not -path "*/net/neoforged/*" -not -path "*/net/minecraft/server/*" | tr "\n" ":")
    # Mixin last, for its annotations, so its Gson never comes first.
    cp="$cp$(find /mc/libraries -path "*/sponge-mixin/*" -name "*.jar" | sort | tail -1)"
    javac --release 25 -Xlint:all,-classfile -Werror -proc:none -cp "$cp" -d /mod/build/classes $(find /mod/src -name "*.java")
    cp /mod/fabric.mod.json /mod/live-stats.mixins.json /mod/build/classes/
    jar --create --file "/mod/build/jar/live-stats-'"$version"'.jar" -C /mod/build/classes .
  '
echo "Built $here/build/jar/live-stats-$version.jar"
