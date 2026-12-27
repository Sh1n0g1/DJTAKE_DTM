FROM node:22-bookworm-slim AS build
WORKDIR /w/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY shared /w/shared
COPY engine/src /w/engine/src
COPY frontend/ ./
RUN npm run typecheck && npm run build

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /w/frontend/dist /usr/share/nginx/html
