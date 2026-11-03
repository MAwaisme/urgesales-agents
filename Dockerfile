# EU deployment target (e.g. Hetzner DE/FI, Scaleway FR, AWS eu-central-1). Mount /data on an encrypted volume.
FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile
ENV NODE_ENV=production PORT=8080 DATABASE_PATH=/data/urgesales.db
VOLUME /data
EXPOSE 8080
WORKDIR /app/apps/api
CMD ["node", "--import", "tsx", "src/server.ts"]
