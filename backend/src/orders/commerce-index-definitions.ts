export interface CommerceIndexDefinition {
  name: string;
  schema: string;
  table: string;
  method: 'btree';
  unique: boolean;
  columns: readonly string[];
  predicate: string;
  createSql: string;
}

export const COMMERCE_MOVEMENT_INDEXES: readonly CommerceIndexDefinition[] = [
  {
    name: 'ux_inventory_movement_terminal_transition', schema: 'public',
    table: 'inventory_movements', method: 'btree', unique: true,
    columns: ['reservation_line_id'],
    predicate: `reservation_line_id IS NOT NULL AND type IN ('commit', 'release')`,
    createSql: `CREATE UNIQUE INDEX CONCURRENTLY ux_inventory_movement_terminal_transition ON public.inventory_movements USING btree (reservation_line_id) WHERE reservation_line_id IS NOT NULL AND type IN ('commit', 'release')`,
  },
  {
    name: 'ux_inventory_movement_reserve', schema: 'public',
    table: 'inventory_movements', method: 'btree', unique: true,
    columns: ['reservation_line_id'], predicate: `reservation_line_id IS NOT NULL AND type = 'reserve'`,
    createSql: `CREATE UNIQUE INDEX CONCURRENTLY ux_inventory_movement_reserve ON public.inventory_movements USING btree (reservation_line_id) WHERE reservation_line_id IS NOT NULL AND type = 'reserve'`,
  },
] as const;

export const COMMERCE_INDEX_DEFINITION_QUERY = `
  SELECT
    ns.nspname AS schema_name,
    tbl.relname AS table_name,
    idx.relname AS index_name,
    am.amname AS index_method,
    i.indisunique AS is_unique,
    pg_get_indexdef(i.indexrelid) AS index_definition,
    pg_get_expr(i.indpred, i.indrelid) AS predicate,
    ARRAY(
      SELECT att.attname
      FROM unnest(i.indkey) WITH ORDINALITY AS key(attnum, ordinality)
      JOIN pg_attribute att ON att.attrelid=i.indrelid AND att.attnum=key.attnum
      WHERE key.attnum > 0
      ORDER BY key.ordinality
    ) AS columns
  FROM pg_index i
  JOIN pg_class idx ON idx.oid=i.indexrelid
  JOIN pg_class tbl ON tbl.oid=i.indrelid
  JOIN pg_namespace ns ON ns.oid=tbl.relnamespace
  JOIN pg_am am ON am.oid=idx.relam
  WHERE idx.relname = ANY($1::text[])
`;

export interface ActualIndexDefinition {
  schema_name: string;
  table_name: string;
  index_name: string;
  index_method: string;
  is_unique: boolean;
  index_definition: string;
  predicate: string | null;
  columns: string[];
}

const normalize = (value: string | null): string =>
  (value ?? '').replace(/::[a-z_ ]+/gi, '').replace(/[()\s]+/g, ' ').trim().toLowerCase();

export function validateCommerceIndexDefinitions(
  rows: ActualIndexDefinition[],
): string[] {
  const errors: string[] = [];
  for (const expected of COMMERCE_MOVEMENT_INDEXES) {
    const actual = rows.find((row) => row.index_name === expected.name);
    if (!actual) { errors.push(`${expected.name}: missing`); continue; }
    if (actual.schema_name !== expected.schema) errors.push(`${expected.name}: schema`);
    if (actual.table_name !== expected.table) errors.push(`${expected.name}: table`);
    if (actual.index_method !== expected.method) errors.push(`${expected.name}: method`);
    if (actual.is_unique !== expected.unique) errors.push(`${expected.name}: unique`);
    if (actual.columns.join(',') !== expected.columns.join(',')) errors.push(`${expected.name}: columns`);
    const predicate = normalize(actual.predicate);
    for (const required of expected.name.includes('terminal')
      ? ['reservation_line_id is not null', "type = any", 'commit', 'release']
      : ['reservation_line_id is not null', 'type =', 'reserve']) {
      if (!predicate.includes(required)) errors.push(`${expected.name}: predicate:${required}`);
    }
  }
  return errors;
}
