#!/bin/sh

release_die() {
  printf '%s\n' "ERROR: $*" >&2
  exit 1
}

release_require_env() {
  name="$1"
  eval "value=\${$name:-}"
  [ -n "$value" ] || release_die "$name is required."
}

release_require_command() {
  command -v "$1" >/dev/null 2>&1 || release_die "$1 is required."
}

release_database_name() {
  database_url="$1"
  psql "$database_url" -XAt -v ON_ERROR_STOP=1 -c 'SELECT current_database()'
}

release_assert_test_database() {
  database_url="$1"
  marker="$2"
  database_name="$(release_database_name "$database_url")"
  case "$database_name" in
    postgres|template0|template1) release_die "Refusing maintenance database $database_name." ;;
  esac
  case "$database_name" in
    *"$marker"*) ;;
    *)
      [ "${ALLOW_DESTRUCTIVE_TEST_DATABASE:-}" = 'YES' ] ||
        release_die "Test database name must contain $marker."
      ;;
  esac
  printf '%s\n' "$database_name"
}

release_capture_counts() {
  database_url="$1"
  destination="$2"
  : >"$destination"
  for table in users products orders payment_transactions; do
    count="$(psql "$database_url" -XAt -v ON_ERROR_STOP=1 \
      -c "SELECT COUNT(*)::bigint FROM public.$table")"
    printf '%s\t%s\n' "$table" "$count" >>"$destination"
  done
}

release_compare_counts() {
  expected="$1"
  actual="$2"
  if ! diff -u "$expected" "$actual"; then
    release_die 'Restored row counts do not match the source backup.'
  fi
}

release_migration_version() {
  database_url="$1"
  psql "$database_url" -XAt -v ON_ERROR_STOP=1 -c \
    "SELECT COALESCE(MAX(timestamp), 0)::bigint FROM public.migrations"
}

release_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    release_die 'sha256sum or shasum is required.'
  fi
}
