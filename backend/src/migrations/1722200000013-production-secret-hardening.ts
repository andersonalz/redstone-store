import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * V1 integration credentials are environment-only. Dropping this legacy table
 * removes plaintext values written by older Admin builds and prevents reuse.
 */
export class ProductionSecretHardening1722200000013
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM sessions;
      DROP TABLE IF EXISTS secure_settings;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS secure_settings (
        key varchar PRIMARY KEY,
        encrypted_value text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
  }
}
