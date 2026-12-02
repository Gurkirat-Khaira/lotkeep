# Shared docker compose wrapper (source it). Every script uses the repo's compose file and the
# local env file, so `compose exec …` always targets the right project.
LIB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
compose() { docker compose --env-file "$LIB_ROOT/.env" -f "$LIB_ROOT/docker/compose.dev.yml" "$@"; }
