#!/usr/bin/env bash
# Applies the idempotent superuser role setup (docker/postgres/init/02-roles.sql) to the running
# Postgres container. Safe to re-run; prints no secrets. Called by `pnpm dev:up`.
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=lib/compose.sh
source scripts/lib/compose.sh

compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U postgres -d dms \
  -f /docker-entrypoint-initdb.d/02-roles.sql
echo "db-bootstrap: database roles are up to date"
