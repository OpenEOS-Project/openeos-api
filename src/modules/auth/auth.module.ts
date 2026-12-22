import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginBackoffService } from './login-backoff.service';
import { TwoFactorService } from './two-factor.service';
import { JwtStrategy, LocalStrategy } from './strategies';
import { EncryptionService } from '../../common/services/encryption.service';
import { OrganizationViewModule } from '../organizations/organization-view.module';
import { MailDomainService } from '../../common/mail-domain/mail-domain.service';
import { LegalModule } from '../legal/legal.module';
import { PromoCampaignsModule } from '../promo-campaigns/promo-campaigns.module';
import {
  User,
  Organization,
  UserOrganization,
  RefreshToken,
  Invitation,
  TrustedDevice,
  TwoFactorChallenge,
  EmailOtp,
  LoginMagicLink,
} from '../../database/entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      Organization,
      UserOrganization,
      RefreshToken,
      Invitation,
      TrustedDevice,
      TwoFactorChallenge,
      EmailOtp,
      LoginMagicLink,
    ]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    OrganizationViewModule,
    LegalModule,
    PromoCampaignsModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('jwt.secret'),
        signOptions: {
          expiresIn: (configService.get<string>('jwt.expiresIn') ||
            '30m') as `${number}${'s' | 'm' | 'h' | 'd'}`,
        },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    TwoFactorService,
    EncryptionService,
    JwtStrategy,
    LocalStrategy,
    LoginBackoffService,
    MailDomainService,
  ],
  exports: [AuthService, TwoFactorService, JwtModule],
})
export class AuthModule {}
