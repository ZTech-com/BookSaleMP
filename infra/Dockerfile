FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY . .
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/* \
  && npm ci --omit=dev && mkdir -p /data/uploads && chown -R node:node /data
COPY --from=build /app/apps/miniapp/dist apps/miniapp/dist
USER node
CMD ["node", "apps/api/src/main.ts"]
