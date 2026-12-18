import { ConfigService } from '@nestjs/config';

import { EmailService } from './email.service';

jest.mock('uuid', () => ({
  v4: () => jest.requireActual<typeof import('crypto')>('crypto').randomUUID(),
}));

function send(
  elster: Parameters<
    EmailService['sendEventBookingConfirmationEmail']
  >[0]['elster'],
) {
  const config = { get: () => undefined } as unknown as ConfigService;
  const service = new EmailService(config);
  const sendEmail = jest.spyOn(service, 'sendEmail').mockResolvedValue(true);
  return service
    .sendEventBookingConfirmationEmail({
      to: 'a@b.de',
      organizationName: 'MV Harmonie e.V.',
      eventName: 'Sommerfest',
      startDate: new Date('2026-12-12T15:00:00Z'),
      endDate: new Date('2026-12-12T23:00:00Z'),
      timeZone: 'Europe/Berlin',
      days: 1,
      tseIncluded: true,
      amount: 25,
      currency: 'EUR',
      paymentMethod: 'stripe',
      invoiceNumber: null,
      bookedAt: new Date('2026-12-01T10:00:00Z'),
      documents: [],
      elster,
    })
    .then(() => sendEmail.mock.calls[0][0].html ?? '');
}

const facts = {
  softwareName: 'OpenEOS',
  manufacturer: 'LUXCODE by Lukas Lukic-Spitznagel',
  softwareVersion: '2.0.0',
  registerSerial: 'OEOS-1',
};
const tse = {
  serialNumber: 'abc',
  certificationId: 'BSI-K-TR-0000-2026',
  certificateExpiresAt: null,
  activatedAt: null,
};

describe('booking confirmation: tax office notification text', () => {
  it('manual (no automatic Kassenmeldung or no mandate): notify yourself via Mein ELSTER', async () => {
    for (const elster of [
      { ...facts, tse },
      { ...facts, tse, automatic: false },
    ]) {
      const html = await send(elster);
      expect(html).toContain('über „Mein ELSTER“');
      expect(html).not.toContain('in deinem Auftrag');
    }
    const later = await send({ ...facts, tse: null, automatic: false });
    expect(later).toContain('frühestens im Monat des Veranstaltungsbeginns');
    expect(later).not.toContain('in deinem Auftrag');
  });

  it('automatic with mandate: OpenEOS submits it, status under Rechtliches → Kassenmeldung', async () => {
    const html = await send({ ...facts, tse, automatic: true });
    expect(html).toContain(
      'übermittelt LUXCODE by Lukas Lukic-Spitznagel (Betreiber von OpenEOS) in deinem Auftrag',
    );
    expect(html).toContain('„Rechtliches“ → „Kassenmeldung“');
    expect(html).not.toContain('über „Mein ELSTER“');
    const later = await send({ ...facts, tse: null, automatic: true });
    expect(later).toContain('frühestens im Monat des Veranstaltungsbeginns');
    expect(later).toContain(
      'übermittelt LUXCODE by Lukas Lukic-Spitznagel (Betreiber von OpenEOS) in deinem Auftrag',
    );
  });
});
