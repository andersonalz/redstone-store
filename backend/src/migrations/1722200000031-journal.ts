import type { MigrationInterface, QueryRunner } from 'typeorm';
import { initialArticles } from '../journal/initial-articles';
export class Journal1722200000031 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE journal_articles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),slug varchar(160) NOT NULL UNIQUE,title varchar(200) NOT NULL,excerpt varchar(2000) NOT NULL,category varchar(80) NOT NULL,author_name varchar(80) NOT NULL,read_minutes integer NOT NULL CHECK(read_minutes BETWEEN 1 AND 180),cover_url varchar(2000) NOT NULL DEFAULT '',content jsonb NOT NULL,status varchar(20) NOT NULL CHECK(status IN ('draft','published')),version integer NOT NULL DEFAULT 1,published_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),updated_by uuid REFERENCES users(id) ON DELETE SET NULL)`);
    await q.query('CREATE INDEX idx_journal_public ON journal_articles(status,published_at DESC,id)');
    for(const article of initialArticles) {
      const latin=article.readTime.replace(/[۰-۹]/g,char=>String(char.charCodeAt(0)-1776));
      await q.query(`INSERT INTO journal_articles(slug,title,excerpt,category,author_name,read_minutes,content,status,published_at) VALUES($1,$2,$3,$4,'رداستون',$5,$6::jsonb,'published',now())`,[article.slug,article.title,article.excerpt,article.category,parseInt(latin,10),JSON.stringify(article.content)]);
    }
  }
  async down(q:QueryRunner):Promise<void>{await q.query('DROP TABLE journal_articles');}
}
