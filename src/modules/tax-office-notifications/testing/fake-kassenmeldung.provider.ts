import { createHash, randomUUID } from 'crypto';

import {
  KassenmeldungPluginError,
  type KassenmeldungProvider,
  type PluginHealth,
  type PluginNotice,
  type PluginSubmission,
  type PluginTaxNumberCheck,
  type PluginValidation,
} from '../kassenmeldung-plugin.client';
import type { NotificationPayload } from '../notification-planner';

/**
 * Kassenmeldungs-Anbieter fuer Tests (kein Netz): nimmt alles an, merkt
 * sich Uebermittlungen, wiederholt die Antwort je Idempotency-Key und
 * kann Fehler vorspielen (`failNext`).
 */
export class FakeKassenmeldungProvider implements KassenmeldungProvider {
  ready = true;
  submissions: {
    key: string;
    notification: NotificationPayload;
    result: PluginSubmission;
  }[] = [];
  receipts = new Map<string, Buffer>();
  failNext: KassenmeldungPluginError[] = [];
  noticeList: PluginNotice[] = [
    {
      id: 'privacy',
      version: '1',
      title: 'Datenschutz',
      format: 'markdown',
      body: 'Text',
      bodySha256: createHash('sha256').update('Text').digest('hex'),
      requiresAcknowledgement: true,
      url: null,
    },
    {
      id: 'logs',
      version: '1',
      title: 'Protokolle',
      format: 'markdown',
      body: 'Logs',
      bodySha256: createHash('sha256').update('Logs').digest('hex'),
      requiresAcknowledgement: false,
      url: null,
    },
  ];

  health(): Promise<PluginHealth> {
    return Promise.resolve({
      name: 'fake',
      kind: 'kassenmeldung',
      version: '0',
      protocol: 1,
      capabilities: ['notices', 'receipt_pdf'],
      ready: this.ready,
      checks: {},
      testMode: true,
    });
  }

  notices(): Promise<PluginNotice[]> {
    return Promise.resolve(this.noticeList);
  }

  checkTaxNumber(taxNumber: string): Promise<PluginTaxNumberCheck> {
    return Promise.resolve({
      valid: true,
      elster: taxNumber,
      state: 'BY',
      taxOffice: {
        number: taxNumber.slice(0, 4),
        name: 'Testfinanzamt',
        test: true,
      },
      problem: null,
    });
  }

  validate(): Promise<PluginValidation> {
    return Promise.resolve({
      valid: true,
      issues: [],
      derived: {},
      testMode: true,
    });
  }

  preview(): Promise<Buffer> {
    return Promise.resolve(Buffer.from('%PDF-preview'));
  }

  submit(
    notification: NotificationPayload,
    key: string,
  ): Promise<PluginSubmission> {
    const failure = this.failNext.shift();
    if (failure) return Promise.reject(failure);
    const existing = this.submissions.find((s) => s.key === key);
    if (existing) return Promise.resolve(existing.result);
    const submissionId = randomUUID();
    const pdf = Buffer.from(`%PDF-fake ${submissionId}`);
    this.receipts.set(submissionId, pdf);
    const result: PluginSubmission = {
      submissionId,
      status: 'accepted',
      providerReference: `tt${this.submissions.length + 1}`.padEnd(32, '0'),
      submittedAt: new Date().toISOString(),
      receivedAt: null,
      testMode: true,
      payloadSha256: createHash('sha256')
        .update(JSON.stringify(notification))
        .digest('hex'),
      taxOffice: { number: '9198', name: 'Testfinanzamt', test: true },
      server: { code: '0', text: 'Daten wurden erfolgreich angenommen.' },
      issues: [],
      receipt: {
        contentType: 'application/pdf',
        size: pdf.length,
        sha256: createHash('sha256').update(pdf).digest('hex'),
        filename: 'protokoll.pdf',
      },
    };
    this.submissions.push({ key, notification, result });
    return Promise.resolve(result);
  }

  receipt(
    submissionId: string,
  ): Promise<{ data: Buffer; sha256: string | null }> {
    const data = this.receipts.get(submissionId);
    if (!data) {
      return Promise.reject(
        new KassenmeldungPluginError(
          'E_NOT_FOUND',
          'not_found',
          'gone',
          false,
          404,
        ),
      );
    }
    return Promise.resolve({
      data,
      sha256: createHash('sha256').update(data).digest('hex'),
    });
  }

  deleteReceipt(submissionId: string): Promise<void> {
    this.receipts.delete(submissionId);
    return Promise.resolve();
  }
}
