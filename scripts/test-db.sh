#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
container="hydra-db-test-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT
docker run --rm -d --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1::5432 postgres:17 >/dev/null
for attempt in {1..45}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
sql() { docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
sql < scripts/auth-stub.sql
for migration in supabase/migrations/*.sql; do
  sql < "$migration"
  printf 'Applied %s\n' "$migration"
done
sql < supabase/seed.sql
sql < supabase/seed.sql
port=$(docker port "$container" 5432/tcp)
HYDRA_TEST_DATABASE="postgres://postgres@${port}/postgres" pnpm exec tsx --test tests/db.integration.ts
