# Production image. EU deployment target: Hetzner (DE/FI), Scaleway (FR), AWS eu-central-1, or Vercel with an EU region.
FROM node:22-slim
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# pnpm version comes from "packageManager" in package.json (pinned, so builds are reproducible)
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile
ENV NODE_ENV=production \
    PORT=8080 \
    DATABASE_PATH=/data/urgesales.db \
    SEED_DEMO=true
RUN mkdir -p /data
EXPOSE 8080
WORKDIR /app/apps/api
# SEED_DEMO=true loads the demo clinic + exporter on first start (safe to re-run; skips if present).
CMD ["sh", "-c", "if [ \"$SEED_DEMO\" = \"true\" ]; then node --import tsx src/seed.ts; fi; exec node --import tsx src/server.ts"]
