import type { MigrationInterface, QueryRunner } from 'typeorm';
export class CartReminderHistory1722200000029 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE cart_reminder_deliveries ADD COLUMN subject varchar(160), ADD COLUMN body varchar(4000)`);
    await q.query(`UPDATE cart_reminder_deliveries d SET subject=m.subject,body=m.body FROM support_messages m WHERE m.id=d.message_id`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE cart_reminder_deliveries DROP COLUMN subject, DROP COLUMN body');
  }
}
