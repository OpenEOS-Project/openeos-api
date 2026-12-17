import {
  addMonths,
  canonicalJson,
  decide,
  invalidCertificationIds,
  planNotifications,
  resendHashOf,
  type PlannerInput,
  type PlannerUnit,
} from './notification-planner';
import { TAX_OFFICE_NOTIFICATION_POLICY as POLICY } from './tax-office-notification.policy';

const NOW = new Date('2026-12-04T12:00:00Z');
const TSE_A = 'a'.repeat(64);
const TSE_B = 'b'.repeat(64);

function unit(over: Partial<PlannerUnit> = {}): PlannerUnit {
  return {
    serialNumber: TSE_A,
    state: 'active',
    activatedAt: new Date('2026-11-06T08:00:00Z'),
    deactivatedAt: null,
    certificationId: 'BSI-K-TR-0490-2021',
    certificateExpiresAt: new Date('2028-12-31T00:00:00Z'),
    ...over,
  };
}

function input(over: Partial<PlannerInput> = {}): PlannerInput {
  return {
    now: NOW,
    policy: POLICY,
    organization: {
      id: '11111111-2222-3333-4444-555555555555',
      createdAt: new Date('2026-01-10T10:00:00Z'),
      legalName: 'TSV Musterhausen e.V.',
      legalForm: 'registered_association',
      taxNumber: '198/113/10010',
      taxState: 'BY',
      vatId: null,
      wIdNr: null,
      street: 'Hauptstraße 12a',
      zip: '80331',
      city: 'München',
      country: 'DE',
      tseIntegrationEnabled: true,
    },
    software: {
      manufacturer: 'LUXCODE',
      version: '1.7.0',
      serialNumber: 'OEOS-111111112222',
    },
    events: [
      {
        id: 'e1',
        name: 'Herbstfest',
        startDate: new Date('2026-11-07T10:00:00Z'),
        endDate: new Date('2026-11-08T22:00:00Z'),
        venue: null,
      },
    ],
    units: [unit()],
    ...over,
  };
}

describe('planNotifications', () => {
  it('plans one registration for the organization address', () => {
    const [plan, ...rest] = planNotifications(input());
    expect(rest).toHaveLength(0);
    expect(plan.payload.establishment).toMatchObject({
      kind: 'organization',
      street: 'Hauptstraße 12a',
      zip: '80331',
      city: 'München',
    });
    const [system] = plan.payload.systems;
    expect(system).toMatchObject({
      kind: 'tablet',
      software: 'OpenEOS',
      serialNumber: 'OEOS-111111112222',
      model: 'OpenEOS Cloud-Kasse',
      acquiredOn: '2026-11-06',
      commissionedOn: '2026-11-07',
      decommissionedOn: null,
      tse: { serialNumber: TSE_A, kind: 'cloud', commissionedOn: '2026-11-06' },
    });
    expect(plan.decommissioned).toBe(false);
  });

  it('plans nothing without TSE or before the first event starts', () => {
    expect(planNotifications(input({ units: [] }))).toEqual([]);
    const future = input({
      events: [
        {
          id: 'e2',
          name: 'Winter',
          startDate: new Date('2026-12-20T10:00:00Z'),
          endDate: null,
          venue: null,
        },
      ],
    });
    expect(planNotifications(future)).toEqual([]);
  });

  it('separates a venue into its own establishment and closes it after the last event', () => {
    const plans = planNotifications(
      input({
        events: [
          ...input().events,
          {
            id: 'e3',
            name: 'Dorffest',
            startDate: new Date('2026-11-20T10:00:00Z'),
            endDate: new Date('2026-11-21T23:00:00Z'),
            venue: {
              name: 'Festplatz',
              street: 'Am Anger 1',
              zip: '80331',
              city: 'München',
            },
          },
        ],
      }),
    );
    expect(plans).toHaveLength(2);
    const venue = plans.find((p) => p.payload.establishment.kind === 'venue')!;
    expect(venue.payload.establishment.name).toBe('Festplatz');
    expect(venue.payload.systems[0].commissionedOn).toBe('2026-11-20');
    expect(venue.payload.systems[0].decommissionedOn).toBe('2026-11-22');
    expect(venue.decommissioned).toBe(true);
  });

  it('keeps everything at the organization address when venues are disabled', () => {
    const plans = planNotifications(
      input({
        policy: { ...POLICY, venueEstablishments: false },
        events: [
          {
            ...input().events[0],
            venue: { name: 'X', street: 'Y 1', zip: '80331', city: 'M' },
          },
        ],
      }),
    );
    expect(plans).toHaveLength(1);
    expect(plans[0].payload.establishment.kind).toBe('organization');
  });

  it('decommissions when the TSE integration is off and no TSE runs', () => {
    const [plan] = planNotifications(
      input({
        organization: { ...input().organization, tseIntegrationEnabled: false },
        units: [
          unit({
            state: 'deactivated',
            deactivatedAt: new Date('2026-11-30T19:00:00Z'),
          }),
        ],
      }),
    );
    expect(plan.payload.systems[0].decommissionedOn).toBe('2026-11-30');
    expect(plan.payload.systems[0].decommissionReason).toMatch(/beendet/);
  });

  it('does not decommission on a monthly TSE change', () => {
    const [plan] = planNotifications(
      input({
        units: [
          unit({
            state: 'deactivated',
            deactivatedAt: new Date('2026-11-30T19:00:00Z'),
          }),
        ],
      }),
    );
    expect(plan.decommissioned).toBe(false);
  });

  it('uses the organization creation date when configured', () => {
    const [plan] = planNotifications(
      input({ policy: { ...POLICY, acquisitionDate: 'organization_created' } }),
    );
    expect(plan.payload.systems[0].acquiredOn).toBe('2026-01-10');
  });

  it('ignores TSE changes and software versions in the semantic hash', () => {
    const [a] = planNotifications(input());
    const [b] = planNotifications(
      input({
        software: { ...input().software, version: '1.8.0' },
        units: [
          unit({
            state: 'deactivated',
            deactivatedAt: new Date('2026-11-30T19:00:00Z'),
          }),
          unit({
            serialNumber: TSE_B,
            activatedAt: new Date('2026-12-01T08:00:00Z'),
          }),
        ],
        events: [
          ...input().events,
          {
            id: 'e4',
            name: 'Advent',
            startDate: new Date('2026-12-02T10:00:00Z'),
            endDate: null,
            venue: null,
          },
        ],
      }),
    );
    expect(b.payload.systems[0].tse?.serialNumber).toBe(TSE_B);
    expect(a.payloadHash).not.toBe(b.payloadHash);
    expect(a.semanticHash).toBe(b.semanticHash);
  });
});

describe('decide', () => {
  const [plan] = planNotifications(input());

  it('registers when nothing was submitted, due one month after commissioning', () => {
    const d = decide(plan, null, POLICY, NOW)!;
    expect(d.kind).toBe('registration');
    expect(d.dueAt.toISOString().slice(0, 10)).toBe('2026-12-07');
  });

  it('does nothing when the submitted state matches', () => {
    expect(
      decide(
        plan,
        { semanticHash: plan.semanticHash, payload: plan.payload },
        POLICY,
        NOW,
      ),
    ).toBeNull();
  });

  it('reports a change with the changed parts', () => {
    const [moved] = planNotifications(
      input({
        organization: { ...input().organization, street: 'Neue Straße 1' },
      }),
    );
    const d = decide(
      moved,
      { semanticHash: plan.semanticHash, payload: plan.payload },
      POLICY,
      NOW,
    )!;
    expect(d.kind).toBe('change');
    expect(d.reasons).toEqual(
      expect.arrayContaining(['taxpayer_changed', 'establishment_changed']),
    );
  });

  it('deregisters when the system is decommissioned', () => {
    const [off] = planNotifications(
      input({
        organization: { ...input().organization, tseIntegrationEnabled: false },
        units: [
          unit({
            state: 'deactivated',
            deactivatedAt: new Date('2026-11-30T19:00:00Z'),
          }),
        ],
      }),
    );
    const d = decide(
      off,
      { semanticHash: plan.semanticHash, payload: plan.payload },
      POLICY,
      NOW,
    )!;
    expect(d.kind).toBe('deregistration');
    expect(d.dueAt.toISOString().slice(0, 10)).toBe('2026-12-30');
  });
});

describe('helpers', () => {
  it('adds months without overflowing into the next month', () => {
    expect(
      addMonths(new Date('2026-01-31T12:00:00Z'), 1).toISOString().slice(0, 10),
    ).toBe('2026-02-28');
  });

  it('serialises canonically', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: null }] })).toBe(
      '{"a":[{"c":null,"d":2}],"b":1}',
    );
  });
});

describe('certification id and resend hash', () => {
  it.each(['BSI-K-TR-0612-2024', 'BSI-K-TR-0911-2026'])(
    'accepts %s',
    (certificationId) => {
      const [plan] = planNotifications(
        input({ units: [unit({ certificationId })] }),
      );
      expect(invalidCertificationIds(plan.payload)).toEqual([]);
    },
  );

  it.each(['--- NOT CERTIFIED DEV TSE ---', '', null, 'BSI-K-TR-612-2024'])(
    'rejects %p',
    (certificationId) => {
      const [plan] = planNotifications(
        input({ units: [unit({ certificationId })] }),
      );
      expect(invalidCertificationIds(plan.payload)).toEqual([
        { serialNumber: TSE_A, certificationId },
      ]);
    },
  );

  it('ignores the software version, not the TSE or the address', () => {
    const [a] = planNotifications(input());
    const [b] = planNotifications(
      input({ software: { ...input().software, version: '2.0.0' } }),
    );
    expect(a.payloadHash).not.toBe(b.payloadHash);
    expect(resendHashOf(a.payload)).toBe(resendHashOf(b.payload));
    const [c] = planNotifications(
      input({ units: [unit({ serialNumber: TSE_B })] }),
    );
    expect(resendHashOf(c.payload)).not.toBe(resendHashOf(a.payload));
  });
});
