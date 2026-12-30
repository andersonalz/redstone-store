import type { MigrationInterface, QueryRunner } from 'typeorm';
import { initialSiteContent } from '../site-content/defaults';
export class SiteContent1722200000030 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE site_content (id integer PRIMARY KEY CHECK(id=1),content jsonb NOT NULL,version integer NOT NULL DEFAULT 1,updated_at timestamptz NOT NULL DEFAULT now(),updated_by uuid REFERENCES users(id) ON DELETE SET NULL)`);
    await q.query('INSERT INTO site_content(id,content) VALUES(1,$1::jsonb)',[JSON.stringify(initialSiteContent)]);
  }
  async down(q: QueryRunner): Promise<void> { await q.query('DROP TABLE site_content'); }
}
