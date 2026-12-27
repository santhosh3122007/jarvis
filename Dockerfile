# Multi-stage Dockerfile matched to the repository's actual bun.lock runtime.
FROM oven/bun:1.2-alpine AS builder
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run lint && bun run build

FROM oven/bun:1.2-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

RUN addgroup -S jarvis && adduser -S jarvis -G jarvis \
  && mkdir -p /app/data \
  && chown -R jarvis:jarvis /app

COPY --from=builder --chown=jarvis:jarvis /app/package.json ./
COPY --from=builder --chown=jarvis:jarvis /app/bun.lock ./
COPY --from=builder --chown=jarvis:jarvis /app/node_modules ./node_modules
COPY --from=builder --chown=jarvis:jarvis /app/dist ./dist
COPY --from=builder --chown=jarvis:jarvis /app/server ./server
COPY --from=builder --chown=jarvis:jarvis /app/server.ts ./server.ts
COPY --from=builder --chown=jarvis:jarvis /app/src/shared ./src/shared
COPY --from=builder --chown=jarvis:jarvis /app/public ./public

VOLUME ["/app/data"]
USER jarvis
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

# Run directly (no npm wrapper) so SIGTERM triggers graceful shutdown cleanly.
CMD ["bun", "run", "server.ts"]
