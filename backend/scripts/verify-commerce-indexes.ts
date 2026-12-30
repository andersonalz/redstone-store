import dataSource from '../src/data-source';
import {
  COMMERCE_INDEX_DEFINITION_QUERY,
  COMMERCE_MOVEMENT_INDEXES,
  type ActualIndexDefinition,
  validateCommerceIndexDefinitions,
} from '../src/orders/commerce-index-definitions';

async function main(): Promise<void> {
  await dataSource.initialize();
  try {
    const rows = await dataSource.query(COMMERCE_INDEX_DEFINITION_QUERY, [
      COMMERCE_MOVEMENT_INDEXES.map((value) => value.name),
    ]) as ActualIndexDefinition[];
    const errors = validateCommerceIndexDefinitions(rows);
    if (errors.length) throw new Error(`COMMERCE_INDEX_DEFINITION_INVALID: ${errors.join(', ')}`);
    process.stdout.write('Commerce index definitions verified.\n');
  } finally {
    await dataSource.destroy().catch(() => undefined);
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Index verification failed'}\n`);
  process.exitCode = 1;
});
