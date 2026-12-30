#!/bin/sh
set -eu
umask 077

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
. "$script_dir/lib/release-common.sh"

release_require_env DATABASE_URL
release_require_env RELEASE_ID
release_require_command psql
release_require_command pg_dump
release_require_command pg_restore

safe_release_id="$(printf '%s' "$RELEASE_ID" | tr -cd 'A-Za-z0-9._-')"
[ -n "$safe_release_id" ] || release_die 'RELEASE_ID contains no safe filename characters.'
backup_dir="${BACKUP_DIR:-$script_dir/../backups}"
mkdir -p "$backup_dir"
timestamp="$(date -u '+%Y%m%dT%H%M%SZ')"
backup_file="$backup_dir/redstone-${safe_release_id}-${timestamp}.dump"
counts_file="$backup_file.counts.tsv"
hash_file="$backup_file.sha256"
metadata_file="$backup_file.metadata.json"

[ ! -e "$backup_file" ] || release_die "Backup already exists: $backup_file"
database_name="$(release_database_name "$DATABASE_URL")"
case "$database_name" in
  postgres|template0|template1) release_die "Refusing maintenance database $database_name." ;;
esac

release_capture_counts "$DATABASE_URL" "$counts_file"
pg_dump "$DATABASE_URL" \
  --format=custom \
  --compress=6 \
  --no-owner \
  --no-acl \
  --serializable-deferrable \
  --file="$backup_file"
pg_restore --list "$backup_file" >/dev/null
backup_sha256="$(release_sha256 "$backup_file")"
printf '%s  %s\n' "$backup_sha256" "$(basename "$backup_file")" >"$hash_file"
migration_version="$(release_migration_version "$DATABASE_URL")"
printf '{\n  "releaseId": "%s",\n  "createdAtUtc": "%s",\n  "databaseName": "%s",\n  "migrationVersion": "%s",\n  "sha256": "%s"\n}\n' \
  "$safe_release_id" "$timestamp" "$database_name" "$migration_version" "$backup_sha256" \
  >"$metadata_file"
chmod 600 "$backup_file" "$counts_file" "$hash_file" "$metadata_file"

if [ -n "${BACKUP_OUTPUT_FILE:-}" ]; then
  printf '%s\n' "$backup_file" >"$BACKUP_OUTPUT_FILE"
fi
printf 'BACKUP_FILE=%s\nBACKUP_SHA256=%s\nMIGRATION_VERSION=%s\n' \
  "$backup_file" "$backup_sha256" "$migration_version"
