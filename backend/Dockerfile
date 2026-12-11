# Contexto de build = raiz do repositório (precisa de backend/ e db/)
# Debian slim, não Alpine: bcrypt e outras deps nativas têm prebuild para glibc,
# evitando toolchain de compilação na imagem.

FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update \
 && apt-get install -y --no-install-recommends dumb-init \
 && rm -rf /var/lib/apt/lists/*

# ---------- dependências ----------
FROM base AS deps
COPY backend/package*.json ./backend/
RUN cd backend && npm ci --include=dev

# ---------- desenvolvimento ----------
FROM base AS development
ENV NODE_ENV=development
COPY --from=deps /app/backend/node_modules ./backend/node_modules
COPY backend/package*.json ./backend/
COPY backend/src ./backend/src
COPY db ./db
COPY backend/docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
 && mkdir -p /app/uploads && chown -R node:node /app/uploads
WORKDIR /app/backend
USER node
EXPOSE 3000
ENTRYPOINT ["dumb-init", "--", "docker-entrypoint.sh"]
CMD ["node", "--watch", "src/server.js"]

# ---------- produção ----------
FROM base AS production
COPY backend/package*.json ./backend/
RUN cd backend && npm ci --omit=dev && npm cache clean --force
COPY backend/src ./backend/src
COPY db ./db
COPY backend/docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
 && mkdir -p /app/uploads && chown -R node:node /app/uploads
WORKDIR /app/backend
USER node
EXPOSE 3000
ENTRYPOINT ["dumb-init", "--", "docker-entrypoint.sh"]
CMD ["node", "src/server.js"]
