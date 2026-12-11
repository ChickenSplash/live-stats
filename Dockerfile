# The mirror: the same website the live-stats mod serves, on its own and read-only, for while the
# Minecraft server is off. Built from this repo alone: the app with npm, and the mod's site
# package (mod/common/src/.../site, which never touches the game) with javac against Gson, SQLite and SLF4J.
# Run by docker-compose.yml behind nginx, which prefers the mod and falls back to this.

FROM node:22-alpine AS app
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY index.html tsconfig*.json vite.config.ts ./
COPY public public
COPY src src
RUN npm run build && find dist -type f \( -name '*.html' -o -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.json' \) -size +1k -exec gzip -9 -k -n {} +

FROM eclipse-temurin:25-jdk AS site
WORKDIR /build
ARG MAVEN=https://repo1.maven.org/maven2
ADD $MAVEN/com/google/code/gson/gson/2.14.0/gson-2.14.0.jar \
    $MAVEN/org/xerial/sqlite-jdbc/3.55.0.0/sqlite-jdbc-3.55.0.0.jar \
    $MAVEN/org/slf4j/slf4j-api/2.0.17/slf4j-api-2.0.17.jar \
    $MAVEN/org/slf4j/slf4j-simple/2.0.17/slf4j-simple-2.0.17.jar lib/
# Downloaded files come readable by root alone.
RUN chmod 644 lib/*
COPY mod/common/src/dev/chickensplash/livestats/site src
COPY --from=app /app/dist classes/web
RUN javac --release 25 -Xlint:all,-classfile -Werror -proc:none -cp "lib/*" -d classes src/*.java \
 && jar --create --file site.jar -C classes .

FROM eclipse-temurin:25-jre
# The image's own unprivileged user (ubuntu, 1000).
RUN mkdir /state && chown ubuntu /state
COPY --from=site /build/lib /app/lib
COPY --from=site /build/site.jar /app/site.jar
USER ubuntu
ENV STORE=/state PORT=8080
EXPOSE 8080
# No curl in this image: bash's own /dev/tcp asks instead.
HEALTHCHECK --interval=30s --timeout=3s CMD bash -c 'exec 3<>/dev/tcp/127.0.0.1/8080 && printf "GET /healthz HTTP/1.0\r\n\r\n" >&3 && grep -q "^ok" <&3' 
# SQLite unpacks its native library into the temporary folder: on the volume, as the rest is read-only.
CMD ["java", "-Xmx256m", "--enable-native-access=ALL-UNNAMED", "-Dorg.sqlite.tmpdir=/state", "-Dorg.slf4j.simpleLogger.showDateTime=true", "-cp", "/app/site.jar:/app/lib/*", "dev.chickensplash.livestats.site.Mirror"]
