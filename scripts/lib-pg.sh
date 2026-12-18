#!/usr/bin/env bash
# C5 shared Postgres helper for the backup scripts (sourced, not executed).
#
# Talks to the SpikeClip database through the running Postgres CONTAINER when
# one is reachable (docker-compose default — pg_dump inside the container is
# always the server's own major version, avoiding the classic
# "pg_dump version mismatch" failure), and falls back to local pg_dump/psql
# driven by standard PG* environment variables otherwise (bare-metal installs
# and CI service containers addressed by ID).
#
# Env (all optional):
#   PG_CONTAINER  container name or ID (default: spikeclips-postgres)
#   PG_DATABASE   database name        (default: spikeclips)
#   PG_USER       role name            (default: spikeclips)

set -euo pipefail

PG_CONTAINER="${PG_CONTAINER:-spikeclips-postgres}"
PG_DATABASE="${PG_DATABASE:-spikeclips}"
PG_USER="${PG_USER:-spikeclips}"

die() {
  echo "ERROR: $*" >&2
  exit 1
}

# Resolve PG_CONTAINER to a docker ID if such a container is running; empty
# string means "use local pg_* clients". Matches by container name or ID so CI
# can pass a bare `docker ps -q` ID.
PG_CID=""
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  PG_CID="$(docker ps --format '{{.ID}} {{.Names}}' | awk -v t="$PG_CONTAINER" '$1 == t || $2 == t { print $1; exit }')"
fi

# run_psql <database> <sql> — one-shot query, results on stdout (-At).
run_psql() {
  local db="$1" sql="$2"
  if [ -n "$PG_CID" ]; then
    docker exec "$PG_CID" psql -U "$PG_USER" -d "$db" -At -c "$sql"
  else
    psql -h "${PGHOST:-localhost}" -p "${PGPORT:-5432}" -U "$PG_USER" -d "$db" -At -c "$sql"
  fi
}

# run_psql_stdin <database> <sql-file-or-dash> — loads stdin when arg is "-".
run_psql_stdin() {
  local db="$1"
  if [ -n "$PG_CID" ]; then
    docker exec -i "$PG_CID" psql -U "$PG_USER" -d "$db" -v ON_ERROR_STOP=1 -q
  else
    psql -h "${PGHOST:-localhost}" -p "${PGPORT:-5432}" -U "$PG_USER" -d "$db" -v ON_ERROR_STOP=1 -q
  fi
}

# dump_database — full plain-SQL dump of $PG_DATABASE to stdout.
dump_database() {
  if [ -n "$PG_CID" ]; then
    docker exec "$PG_CID" pg_dump -U "$PG_USER" -d "$PG_DATABASE" --no-owner
  else
    pg_dump -h "${PGHOST:-localhost}" -p "${PGPORT:-5432}" -U "$PG_USER" -d "$PG_DATABASE" --no-owner
  fi
}

# data_fingerprint <database> — "table<TAB>count" lines for every public
# table of THAT database, ordered; empty output means no tables (empty
# database). The union SQL is built from the same database's catalog, so
# source and restored fingerprints are directly comparable.
data_fingerprint() {
  local db="$1"
  local union
  union="$(run_psql "$db" "SELECT string_agg(format('SELECT %L AS tbl, count(*) FROM public.%I', tablename, tablename), ' UNION ALL ') FROM pg_tables WHERE schemaname = 'public'")"
  if [ -z "$union" ]; then
    return 0
  fi
  run_psql "$db" "$union ORDER BY 1"
}

# table_list <database> — one public table name per line, ordered.
table_list() {
  run_psql "$1" "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1"
}
