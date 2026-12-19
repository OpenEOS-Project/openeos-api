import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Newsletter nach Themen statt eines einzigen Schalters, Anmeldung auf der
 * Website mit Double-Opt-in und der einmalige Hinweis nach der Anmeldung.
 *
 * - `newsletter_subscribers`: Anmeldungen ohne Konto (openeos.de). Keine
 *   IP-Adresse, kein Browser; Nachweis ist die Bestaetigung per Link.
 * - `newsletter_topic_consents`: Einwilligung und Widerruf je Thema mit
 *   Zeitpunkt und Herkunft, fuer Konten und Website-Anmeldungen.
 * - `users.newsletter_prompt_dismissed_at`: Hinweis beantwortet/weggeklickt.
 *
 * Altbestand: Die bisherige Einwilligung lautete „gelegentlich Neuigkeiten
 * zu OpenEOS“ (Registrierung, Kontoeinstellungen, Datenschutzerklaerung
 * 4.5). Das deckt neue Funktionen und Versionen, aber weder Ratgeber-
 * Artikel noch Saison-Erinnerungen — eine Einwilligung gilt nur fuer den
 * bestimmten Fall (Art. 4 Nr. 11, Art. 7 DSGVO). Uebernommen wird sie
 * deshalb nur fuer `releases`, mit dem urspruenglichen Zeitpunkt. Herkunft:
 * innerhalb von fuenf Minuten nach Anlage des Kontos die Registrierung,
 * sonst die Kontoeinstellungen; die Herkunft eines alten Widerrufs ist
 * unbekannt (NULL). Die alten Spalten bleiben fuers Ausrollen stehen und
 * werden nicht mehr geschrieben.
 */
export class AddNewsletterTopics1846200000000 implements MigrationInterface {
  name = 'AddNewsletterTopics1846200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS newsletter_subscribers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email varchar(255) NOT NULL,
        locale varchar(5) NOT NULL DEFAULT 'de',
        status varchar(16) NOT NULL DEFAULT 'pending',
        confirm_token_hash varchar(64),
        confirm_token_expires_at timestamp with time zone,
        requested_at timestamp with time zone,
        confirmed_at timestamp with time zone,
        unsubscribed_at timestamp with time zone,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        updated_at timestamp with time zone NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_newsletter_subscribers_email" UNIQUE (email),
        CONSTRAINT "CHK_newsletter_subscribers_email_lower" CHECK (email = lower(email)),
        CONSTRAINT "CHK_newsletter_subscribers_status"
          CHECK (status IN ('pending', 'confirmed', 'unsubscribed')),
        CONSTRAINT "CHK_newsletter_subscribers_locale" CHECK (locale IN ('de', 'en'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_newsletter_subscribers_confirm_token"
        ON newsletter_subscribers (confirm_token_hash)
        WHERE confirm_token_hash IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS newsletter_topic_consents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES users(id) ON DELETE CASCADE,
        subscriber_id uuid REFERENCES newsletter_subscribers(id) ON DELETE CASCADE,
        topic varchar(32) NOT NULL,
        requested_at timestamp with time zone,
        opted_in_at timestamp with time zone,
        opt_in_source varchar(20),
        opted_out_at timestamp with time zone,
        opt_out_source varchar(20),
        updated_at timestamp with time zone NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_newsletter_topic_consents_owner"
          CHECK ((user_id IS NULL) <> (subscriber_id IS NULL)),
        CONSTRAINT "CHK_newsletter_topic_consents_topic"
          CHECK (topic IN ('releases', 'tips', 'seasonal')),
        CONSTRAINT "CHK_newsletter_topic_consents_in_source"
          CHECK (opt_in_source IS NULL OR opt_in_source IN
            ('registration', 'settings', 'prompt', 'website', 'unsubscribe_link')),
        CONSTRAINT "CHK_newsletter_topic_consents_out_source"
          CHECK (opt_out_source IS NULL OR opt_out_source IN
            ('registration', 'settings', 'prompt', 'website', 'unsubscribe_link'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_newsletter_topic_consents_user_topic"
        ON newsletter_topic_consents (user_id, topic) WHERE user_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_newsletter_topic_consents_subscriber_topic"
        ON newsletter_topic_consents (subscriber_id, topic) WHERE subscriber_id IS NOT NULL
    `);

    await queryRunner.query(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS newsletter_prompt_dismissed_at timestamp with time zone NULL`,
    );

    await queryRunner.query(`
      INSERT INTO newsletter_topic_consents
        (user_id, topic, opted_in_at, opt_in_source, opted_out_at, opt_out_source)
      SELECT u.id, 'releases', u.newsletter_opt_in_at,
             CASE WHEN u.newsletter_opt_in_at <= u.created_at + interval '5 minutes'
                  THEN 'registration' ELSE 'settings' END,
             u.newsletter_opt_out_at, NULL
        FROM users u
       WHERE u.newsletter_opt_in_at IS NOT NULL
      ON CONFLICT DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Stand von `releases` zurueck in die alten Spalten, dann weg damit.
    await queryRunner.query(`
      UPDATE users u
         SET newsletter_opt_in_at = c.opted_in_at,
             newsletter_opt_out_at = c.opted_out_at
        FROM newsletter_topic_consents c
       WHERE c.user_id = u.id AND c.topic = 'releases'
    `);
    await queryRunner.query(
      `ALTER TABLE users DROP COLUMN IF EXISTS newsletter_prompt_dismissed_at`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS newsletter_topic_consents`);
    await queryRunner.query(`DROP TABLE IF EXISTS newsletter_subscribers`);
  }
}
