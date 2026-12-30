#!/bin/sh
set -eu

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
. "$script_dir/lib/release-common.sh"

release_require_env RELEASE_MANIFEST_FILE
release_require_env ROLLBACK_DATABASE_URL
[ "${ROLLBACK_CONFIRM:-}" = 'RESTORE_ROLLBACK_DATABASE' ] ||
  release_die 'ROLLBACK_CONFIRM=RESTORE_ROLLBACK_DATABASE is required.'
[ -f "$RELEASE_MANIFEST_FILE" ] || release_die 'Release manifest does not exist.'
manifest_value() {
  key="$1"
  awk -F= -v key="$key" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "$RELEASE_MANIFEST_FILE"
}
backup_file="$(manifest_value BACKUP_FILE)"
backup_hash="$(manifest_value PRE_MIGRATION_BACKUP_SHA256)"
previous_backend="$(manifest_value PREVIOUS_BACKEND_IMAGE)"
previous_frontend="$(manifest_value PREVIOUS_FRONTEND_IMAGE)"
previous_migration="$(manifest_value PREVIOUS_MIGRATION_VERSION)"
[ -f "$backup_file" ] || release_die 'Rollback backup file does not exist.'
[ "$(release_sha256 "$backup_file")" = "$backup_hash" ] ||
  release_die 'Rollback backup hash verification failed.'

RESTORE_TEST_DATABASE_URL="$ROLLBACK_DATABASE_URL" \
RESTORE_TEST_DATABASE_MARKER=rollback \
BACKUP_FILE="$backup_file" \
  sh "$script_dir/restore-test.sh"
printf 'ROLLBACK_DATABASE=restored\nPREVIOUS_BACKEND_IMAGE=%s\nPREVIOUS_FRONTEND_IMAGE=%s\nPREVIOUS_MIGRATION_VERSION=%s\n' \
  "$previous_backend" "$previous_frontend" "$previous_migration"
