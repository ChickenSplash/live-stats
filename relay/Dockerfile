FROM node:22-alpine
RUN mkdir /state && chown node:node /state
USER node
ENV STATE_FILE=/state/state.json
COPY server.mjs history.mjs chat.mjs backfill.mjs backfill-uptime.mjs /app/
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
# Node's built-in SQLite still announces itself as experimental on every start.
CMD ["node", "--disable-warning=ExperimentalWarning", "/app/server.mjs"]
