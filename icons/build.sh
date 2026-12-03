#!/usr/bin/env bash
# Builds the icon exporter with plain javac in Docker, against the Minecraft client jar and the
# libraries Prism Launcher keeps (26.x is unobfuscated, so there is no Gradle or Loom).
#   icons/build.sh [client jar]   →   icons/build/jar/icon-export-<version>.jar
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
prism=$HOME/.local/share/PrismLauncher
client=${1:-$prism/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar}
api=$(ls "$prism"/instances/*/minecraft/mods/fabric-api-*.jar | head -1)
version=$(grep -oP '"version":\s*"\K[^"]+' "$here/fabric.mod.json")

rm -rf "$here/build"
mkdir -p "$here/build/api" "$here/build/classes" "$here/build/jar"
unzip -qq -j "$api" 'META-INF/jars/fabric-api-base-*.jar' 'META-INF/jars/fabric-screen-api-v1-*.jar' -d "$here/build/api"

# Docker Desktop only shares some folders, so the jars go through the build folder.
mkdir -p "$here/build/lib"
cp "$client" "$here/build/lib/client.jar"
find "$prism/libraries" -name '*.jar' \
  -not -path '*/com/mojang/minecraft/*' -not -path '*/sponge-mixin/*' -not -path '*/net/neoforged/*' \
  -exec cp -t "$here/build/lib" {} +

docker run --rm -v "$here:/mod" eclipse-temurin:25-jdk sh -euc '
    cp=$(find /mod/build/lib /mod/build/api -name "*.jar" | tr "\n" ":")
    javac --release 25 -Xlint:all,-classfile,-processing -Werror -proc:none -cp "$cp" -d /mod/build/classes $(find /mod/src -name "*.java")
    cp /mod/fabric.mod.json /mod/build/classes/
    jar --create --file "/mod/build/jar/icon-export-'"$version"'.jar" -C /mod/build/classes .
  '
echo "Built $here/build/jar/icon-export-$version.jar"
