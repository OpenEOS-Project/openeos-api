import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Support tickets, second step:
 * - what the app shows without asking Zammad (who wrote last, newest
 *   support article) and what the creator was mailed about (idempotency
 *   of the reply notification),
 * - per user and ticket the newest support article seen (unread badge),
 * - files attached by customers until Zammad has them.
 *
 * Only new columns and tables (expand): older instances keep working
 * during a rolling deploy.
 */
export class AddSupportNotifications1846295000000 implements MigrationInterface {
  name = 'AddSupportNotifications1846295000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE support_tickets
        ADD COLUMN IF NOT EXISTS remote_updated_at timestamptz NULL,
        ADD COLUMN IF NOT EXISTS last_public_sender varchar(10) NULL,
        ADD COLUMN IF NOT EXISTS last_agent_article_id integer NULL,
        ADD COLUMN IF NOT EXISTS notified_article_id integer NULL
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS support_ticket_reads (
        ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        last_seen_article_id integer NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (ticket_id, user_id)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_support_ticket_reads_user"
        ON support_ticket_reads (user_id)
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS support_attachments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        outbox_id uuid NOT NULL REFERENCES support_outbox(id) ON DELETE CASCADE,
        filename varchar(255) NOT NULL,
        content_type varchar(120) NOT NULL,
        size integer NOT NULL,
        data bytea NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_support_attachments_outbox"
        ON support_attachments (outbox_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS support_attachments`);
    await queryRunner.query(`DROP TABLE IF EXISTS support_ticket_reads`);
    await queryRunner.query(`
      ALTER TABLE support_tickets
        DROP COLUMN IF EXISTS notified_article_id,
        DROP COLUMN IF EXISTS last_agent_article_id,
        DROP COLUMN IF EXISTS last_public_sender,
        DROP COLUMN IF EXISTS remote_updated_at
    `);
  }
}
