#!/bin/sh
# Aplica as migrations antes de subir a API.
# O banco nunca é criado manualmente (requisito da seção 3 do briefing).
set -e

cd /app/backend

echo "[entrypoint] aplicando migrations..."
# Mesmo comando do npm script: DATABASE_URL vem do ambiente do container.
node node_modules/node-pg-migrate/bin/node-pg-migrate.mjs \
  --migrations-dir /app/db/migrations \
  --migrations-table pgmigrations \
  up

# Seeds são idempotentes: sincronizam perfis e permissões a cada subida e
# criam o administrador apenas quando não existe nenhum.
if [ "${SKIP_SEED:-false}" != "true" ]; then
  echo "[entrypoint] aplicando seeds..."
  node /app/db/seeds/run.js
fi

echo "[entrypoint] banco pronto. iniciando aplicação..."
exec "$@"
