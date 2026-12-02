FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM nginx:alpine
ENV NGINX_ENVSUBST_FILTER=^(BLUEMAP|LIVE_STATS)_
COPY docker/nginx.conf /etc/nginx/templates/default.conf.template
COPY docker/security-headers.conf docker/map-headers.conf /etc/nginx/snippets/
COPY --from=build /app/dist /usr/share/nginx/html
