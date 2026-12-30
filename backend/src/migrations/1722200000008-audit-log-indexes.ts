import { MigrationInterface, QueryRunner } from 'typeorm';

export class AuditLogIndexes1722200000008 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created_at ON audit_logs (action, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_created_at ON audit_logs (entity_type, entity_id, created_at DESC);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS idx_audit_logs_action_created_at; DROP INDEX IF EXISTS idx_audit_logs_entity_created_at;');
  }
}
