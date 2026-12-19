import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import {
  NewsletterSubscriber,
  NewsletterTopicConsent,
  User,
} from '../../database/entities';
import { NewsletterAccountService } from './newsletter-account.service';
import {
  NewsletterController,
  NewsletterPublicController,
} from './newsletter.controller';
import { NewsletterSubscriptionService } from './newsletter-subscription.service';

/** Newsletter: Themen je Konto, Anmeldung auf der Website, Abmeldelinks. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      NewsletterTopicConsent,
      NewsletterSubscriber,
    ]),
  ],
  controllers: [NewsletterController, NewsletterPublicController],
  providers: [NewsletterAccountService, NewsletterSubscriptionService],
  exports: [NewsletterAccountService, NewsletterSubscriptionService],
})
export class NewsletterModule {}
