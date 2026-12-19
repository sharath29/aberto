#!/usr/bin/env bash
# Starts the production build on :3100 with a throwaway database. Usage: scripts/serve-smoke.sh [fresh]
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
# The throwaway database must never sync to the hosted one that .env may point at.
export LOKI_TURSO_URL= LOKI_TURSO_TOKEN=
if [ "$1" = "fresh" ]; then rm -f data/smoke.db data/smoke.db-wal data/smoke.db-shm data/smoke-ck.db data/smoke-ck.db-wal data/smoke-ck.db-shm; fi
pkill -f "next start -p 3100" 2>/dev/null
PORT=3100 LOKI_DB_PATH=data/smoke.db LOKI_CHECKPOINT_PATH=data/smoke-ck.db LOKI_HEARTBEAT_SECONDS=${LOKI_HEARTBEAT_SECONDS:-15} exec npx next start -p 3100 > .superpowers/server.log 2>&1
