import dataSource from '../src/data-source';

async function main(): Promise<void> {
  try {
    await dataSource.initialize();
    const executed = await dataSource.runMigrations();
    console.log(`E2E migrations complete: ${executed.length} migration(s) executed.`);
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
