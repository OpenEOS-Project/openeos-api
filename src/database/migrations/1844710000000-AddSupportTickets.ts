import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Support requests as Zammad tickets: the mapping ticket ↔ organization
 * (the only authority on who may read which ticket) and an outbox that
 * buffers writes while Zammad is unreachable.
 */
export class AddSupportTickets1844710000000 implements MigrationInterface {
  name = 'AddSupportTickets1844710000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS support_tickets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
        contact_request_id uuid NULL REFERENCES contact_requests(id) ON DELETE CASCADE,
        source varchar(20) NOT NULL,
        title varchar(255) NOT NULL,
        customer_email varchar(255) NOT NULL,
        zammad_ticket_id integer NULL,
        zammad_number varchar(40) NULL,
        delivery_status varchar(20) NOT NULL,
        state varchar(40) NULL,
        last_activity_at timestamptz NOT NULL DEFAULT now(),
        state_checked_at timestamptz NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_support_tickets_org_activity"
        ON support_tickets (organization_id, last_activity_at)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_support_tickets_zammad_ticket_id"
        ON support_tickets (zammad_ticket_id) WHERE zammad_ticket_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS support_outbox (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        kind varchar(10) NOT NULL,
        payload jsonb NOT NULL,
        user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
        status varchar(10) NOT NULL DEFAULT 'pending',
        attempts integer NOT NULL DEFAULT 0,
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        locked_until timestamptz NULL,
        uncertain boolean NOT NULL DEFAULT false,
        article_done boolean NOT NULL DEFAULT false,
        zammad_article_id integer NULL,
        first_attempt_at timestamptz NULL,
        last_error text NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_support_outbox_status_next"
        ON support_outbox (status, next_attempt_at)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_support_outbox_ticket"
        ON support_outbox (ticket_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS support_outbox`);
    await queryRunner.query(`DROP TABLE IF EXISTS support_tickets`);
  }
}
