#!/bin/sh
set -eu

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
backend_dir="$(dirname "$script_dir")"
cd "$backend_dir"

if [ -f dist/release/migrate-production.js ]; then
  exec node dist/release/migrate-production.js
fi

[ -x node_modules/.bin/ts-node ] || {
  printf '%s\n' 'ERROR: Build output or ts-node is required.' >&2
  exit 1
}
exec node -r ts-node/register src/release/migrate-production.ts
