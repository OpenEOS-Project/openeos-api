import {
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request } from 'express';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { Public } from '../../common/decorators/public.decorator';
import { ZAMMAD_CONFIG, type ZammadConfig } from '../zammad/zammad.config';
import {
  SupportTicketsService,
  type ZammadWebhookPayload,
} from './support-tickets.service';

/**
 * Checks Zammad's `X-Hub-Signature` (`sha1=<hex>`, HMAC-SHA1 of the raw
 * body with the webhook's signature token). `sha256=` is accepted as well.
 */
export function verifyZammadSignature(
  secret: string,
  rawBody: Buffer,
  header: string | undefined,
): boolean {
  if (!secret || !header) return false;
  const match = /^(sha1|sha256)=([0-9a-f]+)$/i.exec(header.trim());
  if (!match) return false;
  const algorithm = match[1].toLowerCase();
  const expected = createHmac(algorithm, secret).update(rawBody).digest();
  const given = Buffer.from(match[2].toLowerCase(), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Zammad tells OpenEOS about new articles (trigger "article created,
 * sender Agent, not internal, group OpenEOS" → webhook, see
 * server-ops/zammad-setup.md). Public, protected only by the signature;
 * without ZAMMAD_WEBHOOK_SECRET it does not exist (404). Answers 200 for
 * everything signed correctly — also for articles it ignores — so Zammad
 * does not retry them.
 */
@ApiExcludeController()
@Controller('integrations/zammad')
@Public()
@SkipThrottle()
export class ZammadWebhookController {
  private readonly logger = new Logger(ZammadWebhookController.name);

  constructor(
    @Inject(ZAMMAD_CONFIG) private readonly config: ZammadConfig,
    private readonly tickets: SupportTicketsService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-hub-signature') signature?: string,
  ) {
    if (!this.config.enabled || !this.config.webhookSecret) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.ZAMMAD_WEBHOOK_DISABLED,
        message: 'Not found',
      });
    }
    if (
      !request.rawBody ||
      !verifyZammadSignature(
        this.config.webhookSecret,
        request.rawBody,
        signature,
      )
    ) {
      this.logger.warn('Zammad webhook rejected: invalid signature');
      throw new ForbiddenException({
        code: ErrorCodes.FORBIDDEN,
        reason: ErrorReasons.ZAMMAD_WEBHOOK_SIGNATURE_INVALID,
        message: 'Invalid signature',
      });
    }
    const result = await this.tickets.handleWebhook(
      (request.body ?? {}) as ZammadWebhookPayload,
    );
    if (!result.handled) {
      this.logger.debug(`Zammad webhook ignored: ${result.reason}`);
    }
    return { received: true };
  }
}
