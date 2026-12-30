import type { MigrationInterface, QueryRunner } from 'typeorm';

export class SupportMessages1722200000025 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE support_messages (
      id uuid PRIMARY KEY,
      sender_id uuid NOT NULL REFERENCES users(id),
      recipient_id uuid NOT NULL REFERENCES users(id),
      subject varchar(160) NOT NULL,
      body text NOT NULL,
      read_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE INDEX support_messages_recipient_created ON support_messages(recipient_id, created_at DESC)`);
    await queryRunner.query(`CREATE INDEX support_messages_created ON support_messages(created_at DESC)`);
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE support_messages');
  }
}
