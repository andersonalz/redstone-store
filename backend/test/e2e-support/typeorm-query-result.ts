export function normalizeTypeOrmRows<T extends Record<string, unknown>>(
  result: unknown,
): T[] {
  // TypeORM's PostgreSQL driver returns [rows, affected] for UPDATE/DELETE,
  // while SELECT returns rows directly. Keep the E2E adapter contract stable
  // across both command families and across PostgreSQL/PGlite runtimes.
  if (
    Array.isArray(result) &&
    result.length === 2 &&
    Array.isArray(result[0]) &&
    (typeof result[1] === 'number' || result[1] === null)
  ) {
    return result[0] as T[];
  }
  return Array.isArray(result) ? (result as T[]) : [];
}
