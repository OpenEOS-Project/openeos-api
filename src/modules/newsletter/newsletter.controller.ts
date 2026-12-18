import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { CurrentUser, Public } from '../../common/decorators';
import { SaasOnly } from '../../common/decorators/saas-only.decorator';
import type { User } from '../../database/entities';
import {
  NewsletterConfirmDto,
  NewsletterSubscribeDto,
  NewsletterUnsubscribeDto,
  UpdateNewsletterDto,
} from './dto';
import { NewsletterAccountService } from './newsletter-account.service';
import { NewsletterSubscriptionService } from './newsletter-subscription.service';
import { verifyNewsletterToken } from './newsletter-token';
import {
  isNewsletterTopic,
  NEWSLETTER_TOPICS,
  normalizeTopics,
  type NewsletterTopic,
} from './newsletter-topics';
import { ConfigService } from '@nestjs/config';

@ApiTags('Users')
@ApiBearerAuth('JWT-auth')
@Controller('users/me/newsletter')
export class NewsletterController {
  constructor(private readonly newsletter: NewsletterAccountService) {}

  @Get()
  @ApiOperation({
    summary:
      'Newsletter consent of the current user per topic, plus whether the one-time prompt is due',
  })
  async get(@CurrentUser() user: User) {
    return { data: await this.newsletter.get(user.id) };
  }

  @Put()
  @ApiOperation({
    summary:
      'Give or withdraw the newsletter consent per topic (timestamps and source are kept as proof)',
  })
  async set(@CurrentUser() user: User, @Body() dto: UpdateNewsletterDto) {
    const wanted: Partial<Record<NewsletterTopic, boolean>> = {};
    if (dto.topics) {
      for (const topic of NEWSLETTER_TOPICS) {
        const value = dto.topics[topic];
        if (typeof value === 'boolean') wanted[topic] = value;
      }
    } else if (typeof dto.subscribed === 'boolean') {
      for (const topic of NEWSLETTER_TOPICS) wanted[topic] = dto.subscribed;
    }
    return {
      data: await this.newsletter.set(
        user.id,
        wanted,
        dto.source ?? 'settings',
      ),
    };
  }

  @Post('prompt/dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Dismiss the one-time newsletter prompt (it never shows again)',
  })
  async dismissPrompt(@CurrentUser() user: User) {
    return { data: await this.newsletter.dismissPrompt(user.id) };
  }
}

/**
 * Oeffentliche Newsletter-Endpunkte: Abmeldelink aus Mails (auch RFC 8058
 * „One-Click“: POST an die Adresse aus `List-Unsubscribe` mit Token und
 * Thema als Query-Parameter) sowie Anmeldung und Bestaetigung auf der
 * Website.
 */
@ApiTags('Public')
@Controller('public/newsletter')
export class NewsletterPublicController {
  constructor(
    private readonly accounts: NewsletterAccountService,
    private readonly subscriptions: NewsletterSubscriptionService,
    private readonly configService: ConfigService,
  ) {}

  private recipient(token: unknown) {
    const recipient = verifyNewsletterToken(
      token,
      this.configService.get<string>('jwt.secret') ?? '',
    );
    if (!recipient) throw NewsletterAccountService.invalidToken();
    return recipient;
  }

  @Public()
  @Get('subscription')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Topics behind an unsubscribe link' })
  @ApiQuery({ name: 'token', required: true, type: String })
  async subscription(@Query('token') token?: unknown) {
    const recipient = this.recipient(token);
    const topics =
      recipient.kind === 'account'
        ? await this.accounts.publicTopics(recipient.id)
        : await this.subscriptions.topicsOf(recipient.id);
    return { data: { kind: recipient.kind, topics } };
  }

  @Public()
  @Post('unsubscribe')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({
    summary:
      'Withdraw the newsletter consent via signed link (single topics or all)',
  })
  @ApiQuery({
    name: 'token',
    required: false,
    type: String,
    description: 'Token aus dem Abmeldelink (RFC 8058 One-Click)',
  })
  @ApiQuery({
    name: 'topic',
    required: false,
    enum: NEWSLETTER_TOPICS,
    description: 'Nur dieses Thema (One-Click aus einer Themen-Mail)',
  })
  async unsubscribe(
    @Body() dto: NewsletterUnsubscribeDto,
    @Query('token') queryToken?: unknown,
    @Query('topic') queryTopic?: unknown,
  ) {
    const recipient = this.recipient(dto?.token ?? queryToken);
    let topics: NewsletterTopic[] = [...NEWSLETTER_TOPICS];
    if (dto?.topics && dto.topics.length > 0) {
      topics = normalizeTopics(dto.topics);
    } else if (isNewsletterTopic(queryTopic)) {
      topics = [queryTopic];
    }
    const state =
      recipient.kind === 'account'
        ? await this.accounts.unsubscribe(recipient.id, topics)
        : await this.subscriptions.unsubscribe(recipient.id, topics);
    return {
      data: { unsubscribed: true, topics: state },
      message:
        topics.length === NEWSLETTER_TOPICS.length
          ? 'Du bekommst keinen Newsletter mehr per E-Mail.'
          : 'Abbestellt.',
    };
  }

  @Public()
  @SaasOnly()
  @Post('subscribe')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 3600000 } })
  @ApiOperation({
    summary:
      'Newsletter signup from the website (double opt-in; same answer for every address)',
  })
  async subscribe(@Body() dto: NewsletterSubscribeDto) {
    await this.subscriptions.subscribe(dto);
    return {
      data: { ok: true },
      message: NewsletterSubscriptionService.accepted.message,
    };
  }

  @Public()
  @SaasOnly()
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Confirm a website newsletter signup' })
  async confirm(@Body() dto: NewsletterConfirmDto) {
    return { data: await this.subscriptions.confirm(dto.token) };
  }
}
