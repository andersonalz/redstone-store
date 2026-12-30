import * as bcrypt from 'bcrypt';
import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Creates the configured first production administrator. */
export class BootstrapAdmin1722200000023 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    const email = (process.env.ADMIN_BOOTSTRAP_EMAIL ?? '').trim().toLowerCase();
    const password = process.env.ADMIN_BOOTSTRAP_PASSWORD ?? '';
    if (!email || !password) {
      throw new Error('ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD must be provided for the first administrator migration.');
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('ADMIN_BOOTSTRAP_EMAIL must be a valid email.');
    if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      throw new Error('ADMIN_BOOTSTRAP_PASSWORD must be at least 12 characters and contain upper/lowercase letters and a number.');
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const existing = await queryRunner.query(`SELECT id FROM users WHERE email = $1 LIMIT 1`, [email]);
    let targetId: string;
    if (existing.length > 0) {
      targetId = existing[0].id;
      await queryRunner.query(`UPDATE users SET full_name = $2, password_hash = $3, role = 'admin', status = 'active', updated_at = now() WHERE id = $1`, [targetId, 'مدیر رداستون', passwordHash]);
    } else {
      const inserted = await queryRunner.query(`INSERT INTO users (email, full_name, phone, password_hash, role, status) VALUES ($1, $2, NULL, $3, 'admin', 'active') RETURNING id`, [email, 'مدیر رداستون', passwordHash]);
      targetId = inserted[0].id;
    }
    await queryRunner.query(`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role = 'admin' AND id <> $1)`, [targetId]);
    // Existing admins may own immutable orders. Preserve those audit/history
    // references while removing their administrator privileges.
    await queryRunner.query(
      `UPDATE users SET role = 'customer', updated_at = now() WHERE role = 'admin' AND id <> $1`,
      [targetId],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const email = (process.env.ADMIN_BOOTSTRAP_EMAIL ?? '').trim().toLowerCase();
    if (!email) throw new Error('ADMIN_BOOTSTRAP_EMAIL must be provided to revert the administrator migration.');
    await queryRunner.query(`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = $1)`, [email]);
    await queryRunner.query(`DELETE FROM users WHERE email = $1 AND role = 'admin'`, [email]);
  }
}
