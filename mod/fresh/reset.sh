#!/usr/bin/env bash
# Back to a fresh install: stops the server, deletes the world, config, logs and mods (keeping
# the downloaded game and libraries), and puts the newest built live-stats jar in place.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here"
docker compose stop -t 60 >/dev/null 2>&1 || true
if [[ -d data ]]; then
  find data -mindepth 1 -maxdepth 1 \
    -not -name libraries -not -name versions -not -name .fabric -not -name 'fabric-server-*.jar' \
    -exec rm -rf {} +
fi
rm -rf mods && mkdir mods
jar=$(ls -t ../build/jar/fabric/live-stats-fabric-*.jar | head -1)
cp "$jar" mods/
echo "Fresh: $(basename "$jar"). Start with: docker compose up -d --wait"
