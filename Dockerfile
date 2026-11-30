# ── Stap 1: dependencies installeren (met build-tools als fallback voor better-sqlite3) ──
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ── Stap 2: kleine runtime-image zonder build-tools ──
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    DATA_DIR=/data \
    TZ=Europe/Brussels
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
COPY config ./config
COPY scripts ./scripts
RUN mkdir -p /data /backups && chown node:node /data /backups

# Nooit als root draaien.
USER node
EXPOSE 3000
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
