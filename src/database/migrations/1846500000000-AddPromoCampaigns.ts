import { MigrationInterface, QueryRunner } from 'typeorm';

const AUDIT_ACTIONS = [
  'promo_campaign_created',
  'promo_campaign_updated',
  'promo_campaign_redeemed',
];

/**
 * Aktionen: Nachlass ueber Partner-Links. Drei neue Tabellen und drei
 * Aktionen im Admin-Protokoll; bestehende Tabellen bleiben unveraendert.
 */
export class AddPromoCampaigns1846500000000 implements MigrationInterface {
  name = 'AddPromoCampaigns1846500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS promo_campaigns (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(120) NOT NULL,
        partner_name varchar(120) NOT NULL,
        code varchar(40) NOT NULL,
        percent integer NOT NULL,
        duration_months integer NOT NULL,
        redeemable_until date,
        max_redemptions integer,
        is_active boolean NOT NULL DEFAULT true,
        new_customers_only boolean NOT NULL DEFAULT true,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        updated_at timestamp with time zone NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_promo_campaigns_code" UNIQUE (code),
        CONSTRAINT "CHK_promo_campaigns_code" CHECK (code = lower(code)),
        CONSTRAINT "CHK_promo_campaigns_percent" CHECK (percent BETWEEN 1 AND 100),
        CONSTRAINT "CHK_promo_campaigns_duration" CHECK (duration_months > 0),
        CONSTRAINT "CHK_promo_campaigns_max" CHECK (max_redemptions > 0)
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS promo_redemptions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        campaign_id uuid NOT NULL REFERENCES promo_campaigns(id) ON DELETE RESTRICT,
        organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        percent integer NOT NULL,
        valid_until date NOT NULL,
        revoked_at timestamp with time zone,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_promo_redemptions_organization" UNIQUE (organization_id)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_promo_redemptions_campaign"
        ON promo_redemptions (campaign_id, created_at)
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS promo_pending_codes (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        campaign_id uuid NOT NULL REFERENCES promo_campaigns(id) ON DELETE CASCADE,
        organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
    for (const action of AUDIT_ACTIONS) {
      await queryRunner.query(
        `ALTER TYPE "admin_action" ADD VALUE IF NOT EXISTS '${action}'`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS promo_pending_codes`);
    await queryRunner.query(`DROP TABLE IF EXISTS promo_redemptions`);
    await queryRunner.query(`DROP TABLE IF EXISTS promo_campaigns`);
    // Postgres kann Enum-Werte nicht entfernen; sie stoeren nicht.
  }
}
