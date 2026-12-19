import { Injectable, Logger, Optional } from '@nestjs/common';
import { EmailService } from '../email/email.service';
import { PlatformSettingsService } from '../platform-settings/platform-settings.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ContactRequest } from '../../database/entities';
import { CreateContactRequestDto } from './dto';
import {
  TARGET_LIMITS,
  TargetLimitService,
} from '../../common/rate-limit/target-limit.service';
import { SupportDeliveryService } from '../support/support-delivery.service';
import {
  buildArticleBody,
  buildTicketTitle,
  REFERENCE_LABEL,
} from '../support/support-ticket-content';

export const CONTACT_TYPE_LABELS: Record<
  CreateContactRequestDto['type'],
  string
> = {
  demo: 'Demo-Anfrage',
  contact: 'Kontaktanfrage',
  feedback: 'Rückmeldung',
  feature: 'Funktionswunsch',
};

// Anfragen mit weniger Zeit zwischen Formular-Laden und Absenden gelten als
// automatisiert (Bots füllen Formulare i.d.R. sofort aus).
const MIN_FILL_TIME_MS = 3000;

/**
 * Öffentlicher, nicht-authentifizierter Endpunkt für Demo-/Kontaktanfragen
 * von der Marketing-Website. Ablage in der Datenbank, Benachrichtigung per
 * E-Mail über den eigenen Mailserver, spam-geschützt
 * (Honeypot + Zeit-Gate + Rate-Limit).
 */
@Injectable()
export class ContactService {
  private readonly logger = new Logger(ContactService.name);

  constructor(
    @InjectRepository(ContactRequest)
    private readonly contactRequestRepository: Repository<ContactRequest>,
    private readonly emailService: EmailService,
    private readonly platformSettingsService: PlatformSettingsService,
    @Optional() private readonly targetLimits?: TargetLimitService,
    @Optional() private readonly supportDelivery?: SupportDeliveryService,
  ) {}

  async submit(
    dto: CreateContactRequestDto,
    meta: { ip?: string | null } = {},
  ): Promise<{ message: string }> {
    const successResponse = { message: 'Vielen Dank! Wir melden uns zeitnah.' };

    const website = dto.website?.trim();
    if (website) {
      this.logger.debug('Kontaktanfrage verworfen: Honeypot-Feld befüllt');
      return successResponse;
    }

    if (Date.now() - dto.startedAt < MIN_FILL_TIME_MS) {
      this.logger.debug(
        'Kontaktanfrage verworfen: Formular zu schnell abgesendet',
      );
      return successResponse;
    }

    const name = dto.name.trim();
    const email = dto.email.trim();
    const organization = dto.organization?.trim() || undefined;
    const message = dto.message.trim();

    /* Zuerst ablegen, dann benachrichtigen. Andersherum haenge die
       Zuschrift daran, dass eine Mail rausgeht — ist keine Adresse
       hinterlegt, war sie weg, waehrend der Absender eine Bestaetigung
       las. Schlaegt sogar das Speichern fehl, wird das laut protokolliert
       und der Versand trotzdem versucht. */
    let gespeichert: ContactRequest | null = null;
    try {
      gespeichert = await this.contactRequestRepository.save(
        this.contactRequestRepository.create({
          type: dto.type,
          name,
          email,
          organization: organization ?? null,
          message,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Kontaktanfrage konnte nicht gespeichert werden: ${(error as Error).message}`,
      );
    }

    /* Viele Zuschriften derselben Adresse (oder insgesamt) in kurzer Zeit:
       gespeichert werden sie weiter, benachrichtigt wird nur bis zur Grenze. */
    if (!(await this.notificationAllowed(email))) {
      this.logger.log('Kontaktanfrage gespeichert, ohne Benachrichtigung');
      return successResponse;
    }

    await this.sendReceipt(dto, email, meta.ip);

    /* Mit Ticketsystem wird die Zuschrift ein Ticket (Zammad benachrichtigt
       das Team selbst) — keine zusaetzliche Admin-Mail. Ist Zammad nicht
       erreichbar, puffert der Postausgang und schickt notfalls eine Mail. */
    if (this.supportDelivery?.enabled) {
      try {
        await this.createTicket(dto, gespeichert, {
          name,
          email,
          organization,
          message,
        });
        if (gespeichert) {
          await this.contactRequestRepository.update(
            { id: gespeichert.id },
            { notifiedAt: new Date() },
          );
        }
        return successResponse;
      } catch (error) {
        this.logger.error(
          `Kontaktanfrage konnte nicht als Ticket abgelegt werden, Mail statt dessen: ${(error as Error).message}`,
        );
      }
    }

    try {
      const notifyEmail =
        await this.platformSettingsService.resolveNotificationTarget(
          'contactRequest',
        );
      if (notifyEmail) {
        await this.emailService.sendAdminContactRequestNotification({
          to: notifyEmail,
          type: dto.type,
          name,
          email,
          organization,
          message,
        });
        if (gespeichert) {
          await this.contactRequestRepository.update(
            { id: gespeichert.id },
            { notifiedAt: new Date() },
          );
        }
      } else {
        this.logger.warn(
          'Keine Empfängeradresse für Kontaktanfragen hinterlegt — die Zuschrift liegt nur in der Datenbank.',
        );
      }
    } catch (error) {
      this.logger.warn(
        `E-Mail-Benachrichtigung (Kontaktanfrage) fehlgeschlagen: ${(error as Error).message}`,
      );
    }

    return successResponse;
  }

  private async createTicket(
    dto: CreateContactRequestDto,
    gespeichert: ContactRequest | null,
    fields: {
      name: string;
      email: string;
      organization?: string;
      message: string;
    },
  ): Promise<void> {
    const delivery = this.supportDelivery!;
    const typeLabel = CONTACT_TYPE_LABELS[dto.type];
    /* Zammad legt den Kunden per `guess:` nur mit der Adresse an — einen
       Namen nimmt POST /tickets nicht, und /users ist ueber den Proxy
       nicht freigegeben. Der Name steht deshalb im Titel (und im Kontext). */
    const title = buildTicketTitle(
      [
        typeLabel,
        fields.organization
          ? `${fields.name} (${fields.organization})`
          : fields.name,
      ],
      fields.message,
    );
    await delivery.createTicket({
      organizationId: null,
      userId: null,
      contactRequestId: gespeichert?.id ?? null,
      source: 'website',
      title,
      customerEmail: fields.email,
      buildPayload: (ticketId) => ({
        title,
        group: delivery.group,
        customer_id: `guess:${fields.email}`,
        tags: delivery.formTag,
        article: {
          subject: title,
          body: buildArticleBody(fields.message, [
            ['Quelle', `Website-Formular (${typeLabel})`],
            ['Name', fields.name],
            ['E-Mail', fields.email],
            ['Verein', fields.organization],
            ['Seite', dto.pageUrl],
            ['Sprache', dto.locale],
            ['Hinweis', 'nicht angemeldet, Absender nicht verifiziert'],
            [REFERENCE_LABEL, ticketId],
          ]),
          content_type: 'text/plain',
          type: 'web',
          sender: 'Customer',
          internal: false,
        },
      }),
    });
  }

  /**
   * Eingangsbestaetigung an den Absender. Die Adresse ist nicht geprueft,
   * deshalb: kein Text aus dem Formular in der Mail, hoechstens zwei je
   * Adresse und fuenf je IP am Tag. Fehler aendern nichts an der Antwort.
   */
  private async sendReceipt(
    dto: CreateContactRequestDto,
    email: string,
    ip: string | null | undefined,
  ): Promise<void> {
    try {
      if (this.targetLimits) {
        const allowed =
          (await this.targetLimits.allow(
            'contact-receipt',
            email,
            TARGET_LIMITS.contactReceipt,
          )) &&
          (!ip ||
            (await this.targetLimits.allow(
              'contact-receipt-ip',
              ip,
              TARGET_LIMITS.contactReceiptIp,
            ))) &&
          (await this.targetLimits.allow(
            'contact-receipt-total',
            'all',
            TARGET_LIMITS.contactReceiptTotal,
          ));
        if (!allowed) return;
      }
      await this.emailService.sendContactRequestReceipt({
        to: email,
        locale: dto.locale?.toLowerCase().startsWith('en') ? 'en' : 'de',
        kind: dto.type,
      });
    } catch (error) {
      this.logger.warn(
        `Eingangsbestätigung (Kontaktanfrage) fehlgeschlagen: ${(error as Error).message}`,
      );
    }
  }

  private async notificationAllowed(email: string): Promise<boolean> {
    if (!this.targetLimits) return true;
    return (
      (await this.targetLimits.allow(
        'contact-sender',
        email,
        TARGET_LIMITS.contactSender,
      )) &&
      (await this.targetLimits.allow(
        'contact-total',
        'all',
        TARGET_LIMITS.contactTotal,
      ))
    );
  }
}
