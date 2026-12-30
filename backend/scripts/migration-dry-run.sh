#!/bin/sh
set -eu
umask 077

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
. "$script_dir/lib/release-common.sh"

release_require_env DATABASE_URL
release_require_env MIGRATION_DRY_RUN_DATABASE_URL
[ "$DATABASE_URL" != "$MIGRATION_DRY_RUN_DATABASE_URL" ] ||
  release_die 'Dry-run database must differ from the source database.'
release_assert_test_database "$MIGRATION_DRY_RUN_DATABASE_URL" dry_run >/dev/null

artifact_dir="${DRY_RUN_ARTIFACT_DIR:-${TMPDIR:-/tmp}/redstone-migration-dry-run}"
mkdir -p "$artifact_dir"
backup_path_file="$(mktemp "${TMPDIR:-/tmp}/redstone-dry-run-backup.XXXXXX")"
before_counts="$(mktemp "${TMPDIR:-/tmp}/redstone-dry-run-before.XXXXXX")"
after_counts="$(mktemp "${TMPDIR:-/tmp}/redstone-dry-run-after.XXXXXX")"
trap 'rm -f "$backup_path_file" "$before_counts" "$after_counts"' EXIT HUP INT TERM

release_capture_counts "$DATABASE_URL" "$before_counts"
BACKUP_DIR="$artifact_dir" \
BACKUP_OUTPUT_FILE="$backup_path_file" \
RELEASE_ID="${RELEASE_ID:-migration-dry-run}" \
DATABASE_URL="$DATABASE_URL" \
  sh "$script_dir/backup-postgres.sh" >/dev/null
backup_file="$(sed -n '1p' "$backup_path_file")"

RESTORE_TEST_DATABASE_URL="$MIGRATION_DRY_RUN_DATABASE_URL" \
RESTORE_TEST_DATABASE_MARKER=dry_run \
BACKUP_FILE="$backup_file" \
  sh "$script_dir/restore-test.sh" >/dev/null

DATABASE_URL="$MIGRATION_DRY_RUN_DATABASE_URL" \
NODE_ENV=test \
MIGRATION_DRY_RUN=true \
MIGRATION_CONFIRM=APPLY_DRY_RUN \
  pnpm run migration:commerce-indexes

DATABASE_URL="$MIGRATION_DRY_RUN_DATABASE_URL" \
NODE_ENV=test \
MIGRATION_DRY_RUN=true \
MIGRATION_CONFIRM=APPLY_DRY_RUN \
MIGRATION_TARGET_TIMESTAMP="${MIGRATION_TARGET_TIMESTAMP:-latest}" \
  sh "$script_dir/migrate-production.sh"
release_capture_counts "$MIGRATION_DRY_RUN_DATABASE_URL" "$after_counts"
release_compare_counts "$before_counts" "$after_counts"
printf 'MIGRATION_DRY_RUN=passed\nBACKUP_FILE=%s\nTARGET_DATABASE=%s\n' \
  "$backup_file" "$(release_database_name "$MIGRATION_DRY_RUN_DATABASE_URL")"
