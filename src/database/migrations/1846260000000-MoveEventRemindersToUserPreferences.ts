import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Erinnerungen zu Veranstaltungen: von der Organisation zum einzelnen Admin.
 *
 * Bisher gab es zwei Ebenen: Schalter je Mail fuer alle Admins einer
 * Organisation (`organizations.settings.eventReminders.<key>`) und die
 * persoenlichen Hauptschalter `notifications.email` /
 * `notifications.eventReminders`. Jetzt schaltet jeder Admin jede Mail
 * selbst (`users.preferences.notifications.reminders.<key>`).
 *
 * Niemand soll dabei still wieder Mails bekommen, die er abgeschaltet hatte:
 *
 * 1. Persoenlicher Hauptschalter aus (`email` oder `eventReminders` false)
 *    → alle vier Erinnerungen fuer diese Person aus.
 * 2. In einer Organisation eine Mail aus (`eventReminders.<key>` false)
 *    → dieselbe Mail fuer alle derzeitigen Admins dieser Organisation aus
 *    (auch wenn sie noch in anderen Organisationen Admin sind: lieber eine
 *    Mail zu wenig als eine ungewollte).
 *
 * Die alten Werte bleiben stehen (werden nur nicht mehr gelesen), damit ein
 * Zurueckrollen der API das alte Verhalten unveraendert vorfindet. Mehrfach
 * ausfuehrbar: es werden nur Schalter auf false gesetzt.
 *
 * Down entfernt `notifications.reminders` wieder; die alte API liest dann
 * wie vorher die Schalter der Organisation und die Hauptschalter.
 */
export class MoveEventRemindersToUserPreferences1846260000000 implements MigrationInterface {
  name = 'MoveEventRemindersToUserPreferences1846260000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Fehlende oder kaputte Einstellungen (NULL, kein Objekt) wie die
    // Vorgabe der Spalte behandeln, damit theme/locale nicht verloren gehen.
    const base = `CASE WHEN jsonb_typeof(u.preferences) = 'object' THEN u.preferences
      ELSE '{"theme":"system","locale":"de","notifications":{"email":true,"push":true}}'::jsonb END`;
    const withReminders = (patch: string) => `jsonb_set(
        jsonb_set(${base}, '{notifications}',
          CASE WHEN jsonb_typeof((${base}) -> 'notifications') = 'object'
               THEN (${base}) -> 'notifications' ELSE '{}'::jsonb END, true),
        '{notifications,reminders}',
        CASE WHEN jsonb_typeof((${base}) -> 'notifications' -> 'reminders') = 'object'
             THEN (${base}) -> 'notifications' -> 'reminders' ELSE '{}'::jsonb END
          || ${patch},
        true)`;

    // 1. Persoenliche Hauptschalter
    await queryRunner.query(
      `UPDATE users u
          SET preferences = ${withReminders(
            `'{"weekBefore":false,"dayBefore":false,"afterEvent":false,"notBooked":false}'::jsonb`,
          )}
        WHERE jsonb_typeof(u.preferences -> 'notifications') = 'object'
          AND (u.preferences -> 'notifications' -> 'email' = 'false'::jsonb
               OR u.preferences -> 'notifications' -> 'eventReminders' = 'false'::jsonb)`,
    );

    // 2. Schalter der Organisation → alle derzeitigen Admins
    for (const key of ['weekBefore', 'dayBefore', 'afterEvent', 'notBooked']) {
      await queryRunner.query(
        `UPDATE users u
            SET preferences = ${withReminders(`jsonb_build_object($1::text, false)`)}
          WHERE u.id IN (
                SELECT uo.user_id
                  FROM user_organizations uo
                  JOIN organizations o ON o.id = uo.organization_id
                 WHERE uo.role = 'admin'
                   AND o.deleted_at IS NULL
                   AND jsonb_typeof(o.settings -> 'eventReminders') = 'object'
                   AND o.settings -> 'eventReminders' -> $1::text = 'false'::jsonb)`,
        [key],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE users
          SET preferences = preferences #- '{notifications,reminders}'
        WHERE jsonb_typeof(preferences -> 'notifications' -> 'reminders') IS NOT NULL`,
    );
  }
}
