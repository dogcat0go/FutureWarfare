#!/bin/sh
set -e
cd "$(dirname "$0")/.."
export PORT="${PORT:-2567}"
export TICK_HZ="${TICK_HZ:-20}"
export SNAPSHOT_HZ="${SNAPSHOT_HZ:-10}"
export RECONNECT_MS="${RECONNECT_MS:-20000}"
exec node packages/server/dist/index.js
