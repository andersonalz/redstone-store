import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Expand operation identities without rewriting historical SEP payments. */
export class MultiplePaymentProviders1722200000024 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    for (const operation of ['token', 'verify', 'reverse']) {
      await queryRunner.query(`
        ALTER TABLE payment_transactions DROP CONSTRAINT IF EXISTS chk_payment_${operation}_operation_key;
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_payment_${operation}_operation_key
          CHECK (${operation}_operation_key IS NULL OR ${operation}_operation_key ~ '^(sep|zarinpal):${operation}:[0-9a-f-]{36}:[1-9][0-9]*$');
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Refuse rollback while Zarinpal operation identities exist. Restoring the
    // old constraint must never rewrite or discard a financial audit trail.
    for (const operation of ['token', 'verify', 'reverse']) {
      await queryRunner.query(`
        ALTER TABLE payment_transactions DROP CONSTRAINT IF EXISTS chk_payment_${operation}_operation_key;
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_payment_${operation}_operation_key
          CHECK (${operation}_operation_key IS NULL OR ${operation}_operation_key ~ '^sep:${operation}:[0-9a-f-]{36}:[1-9][0-9]*$');
      `);
    }
  }
}
