import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { DataSource } from 'typeorm';
import { MoveEventRemindersToUserPreferences1846260000000 } from '../../database/migrations/1846260000000-MoveEventRemindersToUserPreferences';

/**
 * Umzug der Erinnerungs-Schalter von der Organisation zu den Admins gegen
 * ein echtes Postgres: ausgeschaltete Mails bleiben aus, nichts wird still
 * wieder eingeschaltet, Mitglieder und andere Organisationen bleiben
 * unberuehrt.
 *
 *   TEST_ORDERS_DATABASE_URL=postgres://openeos@127.0.0.1:5432/openeos_x_scratch pnpm test event-reminder-migration.db
 */
const TEST_DB = process.env.TEST_ORDERS_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

type StoredPreferences = Record<string, unknown> & {
  notifications: { email?: boolean; reminders?: Record<string, boolean> };
};

const ALL_OFF = {
  weekBefore: false,
  dayBefore: false,
  afterEvent: false,
  notBooked: false,
};

describeWithDb('MoveEventRemindersToUserPreferences against Postgres', () => {
  let ds: DataSource;
  const orgIds: string[] = [];
  const userIds: string[] = [];
  const migration = new MoveEventRemindersToUserPreferences1846260000000();

  beforeAll(async () => {
    const name = new URL(TEST_DB!).pathname.replace(/^\//, '');
    if (!/_(test|scratch)$/.test(name)) {
      throw new Error(`Database "${name}" does not end in _test/_scratch`);
    }
    ds = new DataSource({
      invalidWhereValuesBehavior: INVALID_WHERE_VALUES_BEHAVIOR,
      type: 'postgres',
      url: TEST_DB,
      entities: [path.join(__dirname, '../../database/entities/*.entity.ts')],
      migrations: [path.join(__dirname, '../../database/migrations/*.ts')],
      migrationsRun: true,
      logging: false,
    });
    await ds.initialize();
  }, 120_000);

  afterAll(async () => {
    if (ds?.isInitialized) {
      await ds.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [
        orgIds,
      ]);
      await ds.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
      await ds.destroy();
    }
  });

  async function user(preferences: unknown): Promise<string> {
    const id = randomUUID();
    userIds.push(id);
    await ds.query(
      `INSERT INTO users (id, email, first_name, last_name, preferences)
       VALUES ($1, $2, 'Erika', 'Muster', $3)`,
      [id, `mig-${id}@example.org`, JSON.stringify(preferences)],
    );
    return id;
  }

  async function org(
    settings: object,
    members: [string, 'admin' | 'member'][],
  ): Promise<string> {
    const id = randomUUID();
    orgIds.push(id);
    await ds.query(
      `INSERT INTO organizations (id, name, slug, support_pin, settings, country)
       VALUES ($1, 'Verein', $2, '123456', $3, 'DE')`,
      [id, `mig-${id}`, JSON.stringify(settings)],
    );
    for (const [userId, role] of members) {
      await ds.query(
        `INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, $3)`,
        [userId, id, role],
      );
    }
    return id;
  }

  async function prefs(id: string) {
    const [row] = await ds.query<{ preferences: StoredPreferences }[]>(
      `SELECT preferences FROM users WHERE id = $1`,
      [id],
    );
    return row.preferences;
  }

  // Nur `up`: `down` gilt fuer alle Nutzer und stoerte parallel laufende
  // Datenbank-Tests.
  async function run() {
    const runner = ds.createQueryRunner();
    try {
      await migration.up(runner);
    } finally {
      await runner.release();
    }
  }

  it('uebertraegt ausgeschaltete Mails und schaltet nichts wieder ein', async () => {
    const defaults = {
      theme: 'dark',
      locale: 'en',
      notifications: { email: true, push: true },
    };
    const admin = await user(defaults);
    const otherAdmin = await user({
      ...defaults,
      notifications: {
        email: true,
        push: false,
        reminders: { afterEvent: false },
      },
    });
    const member = await user(defaults);
    const emailOff = await user({
      ...defaults,
      notifications: { email: false, push: true },
    });
    const remindersOff = await user({
      ...defaults,
      notifications: { email: true, push: true, eventReminders: false },
    });
    const untouched = await user(defaults);

    await org(
      {
        eventReminders: {
          weekBefore: false,
          notBooked: false,
          dayBefore: true,
        },
      },
      [
        [admin, 'admin'],
        [otherAdmin, 'admin'],
        [member, 'member'],
      ],
    );
    await org({ eventReminders: {} }, [[untouched, 'admin']]);
    await org({}, [
      [emailOff, 'admin'],
      [remindersOff, 'member'],
    ]);

    await run();
    // Mehrfach ausfuehrbar
    await run();

    expect(await prefs(admin)).toEqual({
      theme: 'dark',
      locale: 'en',
      notifications: {
        email: true,
        push: true,
        reminders: { weekBefore: false, notBooked: false },
      },
    });
    expect((await prefs(otherAdmin)).notifications.reminders).toEqual({
      weekBefore: false,
      notBooked: false,
      afterEvent: false,
    });
    expect(await prefs(member)).toEqual(defaults);
    expect(await prefs(untouched)).toEqual(defaults);
    expect((await prefs(emailOff)).notifications.reminders).toEqual(ALL_OFF);
    expect((await prefs(remindersOff)).notifications.reminders).toEqual(
      ALL_OFF,
    );
    // Alte Werte bleiben stehen (Zurueckrollen)
    expect((await prefs(emailOff)).notifications.email).toBe(false);
  });

  it('kommt mit fehlenden Einstellungen zurecht', async () => {
    const id = randomUUID();
    userIds.push(id);
    await ds.query(
      `INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'Max', 'Muster')`,
      [id, `mig-${id}@example.org`],
    );
    await ds.query(
      `UPDATE users SET preferences = '{"theme":"light"}' WHERE id = $1`,
      [id],
    );
    await org({ eventReminders: { afterEvent: false } }, [[id, 'admin']]);
    await run();
    expect(await prefs(id)).toEqual({
      theme: 'light',
      notifications: { reminders: { afterEvent: false } },
    });
  });
});
