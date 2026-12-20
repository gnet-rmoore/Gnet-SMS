#!/bin/sh
set -e
echo "[entrypoint] prisma db push... ($(date -u +%FT%TZ))"
if ! npx prisma db push --skip-generate --accept-data-loss; then
  echo "[entrypoint] db push FAILED - planned SQL diff follows:"
  npx prisma migrate diff \
    --from-schema-datasource prisma/schema.prisma \
    --to-schema-datamodel prisma/schema.prisma \
    --script || true
  exit 1
fi
echo "[entrypoint] db push done ($(date -u +%FT%TZ))"
if [ -f prisma/seed.cjs ] || [ -f prisma/seed.ts ]; then
  if [ "$RUN_SEED" = "true" ]; then
    echo "[entrypoint] seeding..."
    if [ -f dist/seed.cjs ]; then
      node dist/seed.cjs || true
    elif command -v tsx >/dev/null 2>&1; then
      tsx prisma/seed.ts || true
    fi
  fi
fi
exec node dist/server.cjs
