import dataSource from '../data-source';
import { InventoryLedgerIntegrityService } from '../orders/inventory-ledger-integrity.service';

async function main(): Promise<void> {
  await dataSource.initialize();
  try {
    const report = await new InventoryLedgerIntegrityService(dataSource).inspect();
    process.stdout.write(`${JSON.stringify(report)}\n`);
    if (!report.healthy) {
      throw new Error(
        `INVENTORY_LEDGER_INCONSISTENT: ${report.issues.length} issue(s) require review.`,
      );
    }
  } finally {
    await dataSource.destroy().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Inventory integrity check failed.'}\n`,
  );
  process.exitCode = 1;
});
