#!/bin/sh
set -eu
umask 077

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
. "$script_dir/lib/release-common.sh"

release_require_env RESTORE_TEST_DATABASE_URL
release_require_command psql
release_require_command pg_restore
backup_file="${BACKUP_FILE:-${1:-}}"
[ -n "$backup_file" ] || release_die 'BACKUP_FILE or the first argument is required.'
[ -f "$backup_file" ] || release_die 'Backup file does not exist.'
hash_file="${BACKUP_HASH_FILE:-$backup_file.sha256}"
counts_file="${BACKUP_COUNTS_FILE:-$backup_file.counts.tsv}"
[ -f "$hash_file" ] || release_die 'Backup hash sidecar does not exist.'
[ -f "$counts_file" ] || release_die 'Backup counts sidecar does not exist.'

expected_hash="$(awk 'NR==1 { print $1 }' "$hash_file")"
actual_hash="$(release_sha256 "$backup_file")"
[ "$expected_hash" = "$actual_hash" ] || release_die 'Backup SHA-256 verification failed.'

marker="${RESTORE_TEST_DATABASE_MARKER:-restore_test}"
database_name="$(release_assert_test_database "$RESTORE_TEST_DATABASE_URL" "$marker")"
psql "$RESTORE_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -c \
  'DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION CURRENT_USER;' >/dev/null
pg_restore \
  --exit-on-error \
  --no-owner \
  --no-acl \
  --dbname="$RESTORE_TEST_DATABASE_URL" \
  "$backup_file"

actual_counts="$(mktemp "${TMPDIR:-/tmp}/redstone-restore-counts.XXXXXX")"
trap 'rm -f "$actual_counts"' EXIT HUP INT TERM
release_capture_counts "$RESTORE_TEST_DATABASE_URL" "$actual_counts"
release_compare_counts "$counts_file" "$actual_counts"
restored_migration_version="$(release_migration_version "$RESTORE_TEST_DATABASE_URL")"
printf 'RESTORE_TEST=passed\nDATABASE_NAME=%s\nBACKUP_SHA256=%s\nMIGRATION_VERSION=%s\n' \
  "$database_name" "$actual_hash" "$restored_migration_version"
