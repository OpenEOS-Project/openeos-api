import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Res,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import type { Response, Request } from 'express';
import { ConfigService } from '@nestjs/config';
import { OrganizationLimitsService } from '../../common/services/organization-limits.service';
import { OrganizationViewService } from '../organizations/organization-view.service';
import { AuthService, SessionClient } from './auth.service';
import { LegalService } from '../legal/legal.service';
import {
  TwoFactorService,
  isWellFormedTrustedDeviceToken,
} from './two-factor.service';
import {
  RegisterDto,
  LoginDto,
  RefreshTokenDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  ChangePasswordDto,
  VerifyEmailDto,
  ResendVerificationDto,
  LoginResponseDto,
  RegisterResponseDto,
  RefreshResponseDto,
  MessageResponseDto,
  CurrentUserResponseDto,
  VerifyTotpSetupDto,
  VerifyEmailOtpSetupDto,
  Verify2FADto,
  Disable2FADto,
  RegenerateRecoveryCodesDto,
  TotpSetupResponseDto,
  RecoveryCodesResponseDto,
  TwoFactorStatusResponseDto,
  TrustedDeviceResponseDto,
  RequestMagicLinkDto,
  VerifyMagicLinkDto,
} from './dto';
import {
  Public,
  CurrentUser,
  AllowPendingTwoFactor,
} from '../../common/decorators';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { User } from '../../database/entities';
import { TwoFactorMethod } from '../../database/entities/user.entity';

// Parses JWT_ACCESS_TOKEN_EXPIRATION-style durations ("30m", "7d", "45s",
// "2h") into a millisecond cookie maxAge. Only the units actually used by
// jwt.config.ts's default/examples are supported; falls back to 30 minutes
// on anything unrecognized rather than issuing a cookie with no expiry.
function parseDurationToMs(duration: string): number {
  const match = /^(\d+)(s|m|h|d)$/.exec(duration.trim());
  if (!match) {
    return 30 * 60 * 1000;
  }
  const value = Number(match[1]);
  const unitMs: Record<'s' | 'm' | 'h' | 'd', number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return value * unitMs[match[2] as 's' | 'm' | 'h' | 'd'];
}

/** cookie-parser typt die Cookies als Record<string, any>. */
type Cookies = Record<string, string | undefined>;

/** Cookie mit den Geheimnissen vertrauter Geraete (siehe TwoFactorService). */
export const TRUSTED_DEVICE_COOKIE = 'trustedDevice';
const MAX_TRUSTED_DEVICE_COOKIE_ENTRIES = 5;
const TRUSTED_DEVICE_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly twoFactorService: TwoFactorService,
    private readonly configService: ConfigService,
    private readonly limits: OrganizationLimitsService,
    private readonly organizationView: OrganizationViewService,
    private readonly legal: LegalService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post('register')
  @ApiOperation({
    summary: 'Register a new user',
    description:
      'Creates an account. Without a password the account is used via login links, and one is sent straight away. The response is the same if the address already has an account; that account stays unchanged and gets a notice by email.',
  })
  @ApiResponse({
    status: 201,
    description: 'Request accepted; further steps by email',
    type: RegisterResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid input data. `reason` EMAIL_DOMAIN_WITHOUT_MAIL: the mail domain accepts no mail (hosted only); REGISTRATION_TOO_FAST: submitted within two seconds. Neither depends on existing accounts.',
  })
  async register(@Body() registerDto: RegisterDto, @Req() request: Request) {
    const result = await this.authService.register(
      registerDto,
      this.getClientInfo(request),
    );

    return {
      requiresEmailVerification: result.requiresEmailVerification,
      magicLinkSent: result.magicLinkSent,
      // Ohne Passwort fuehrt der zugesandte Link direkt hinein; die
      // Bestaetigung passiert dabei mit.
      message: result.magicLinkSent
        ? 'Wir haben dir einen Anmeldelink geschickt. Damit geht es direkt los.'
        : 'Bitte bestätige deine E-Mail-Adresse. Wir haben dir einen Link geschickt.',
    };
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify email address',
    description:
      "Verify a user's email using the token from the verification email",
  })
  @ApiResponse({
    status: 200,
    description: 'Email verified successfully',
    type: MessageResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  async verifyEmail(@Body() verifyEmailDto: VerifyEmailDto) {
    await this.authService.verifyEmail(verifyEmailDto.token);

    return {
      message: 'E-Mail-Adresse wurde erfolgreich bestätigt',
    };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resend verification email',
    description:
      'Resend the email verification link if the account exists and is unverified',
  })
  @ApiResponse({
    status: 200,
    description: 'Verification email sent if applicable',
    type: MessageResponseDto,
  })
  resendVerification(@Body() resendVerificationDto: ResendVerificationDto) {
    this.authService.runAfterResponse('Verification mail', () =>
      this.authService.resendVerificationEmail(resendVerificationDto.email),
    );

    return {
      message:
        'Falls ein Konto mit dieser E-Mail existiert und noch nicht bestätigt wurde, wurde eine neue Bestätigungs-E-Mail gesendet',
    };
  }

  @Public()
  @UseGuards(AuthGuard('local'))
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Login user',
    description: 'Authenticate user with email and password',
  })
  @ApiResponse({
    status: 200,
    description: 'Login successful',
    type: LoginResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Sign-in not possible (INVALID_CREDENTIALS). The answer never says why.',
  })
  async login(
    @Body() loginDto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const user = request.user as User;

    /* Zweiter Faktor vor der Sitzung, nicht danach. Frueher lieferte der
       Login sofort volle Token und die Code-Abfrage kam obendrauf — wer
       die API direkt ansprach, war mit dem Passwort allein drin. */
    if (
      await this.authService.needsTwoFactor(
        user,
        this.readTrustedDeviceTokens(request),
      )
    ) {
      const twoFactorToken = await this.authService.issueTwoFactorToken(user);

      // Beim Mail-Verfahren muss der Code erst unterwegs sein, bevor
      // jemand danach gefragt wird.
      if (user.twoFactorMethod === TwoFactorMethod.EMAIL) {
        await this.twoFactorService.sendLoginOtp(user.id);
      }

      return {
        twoFactorRequired: true,
        twoFactorToken,
        twoFactorMethod: user.twoFactorMethod,
      };
    }

    const result = await this.authService.login(
      user,
      this.getClientInfo(request),
    );

    // Set refresh token as httpOnly cookie
    this.setRefreshTokenCookie(response, result.refreshToken);
    // Also set access token as httpOnly cookie so the frontend no longer
    // needs to keep it in localStorage (XSS-readable). The JSON body still
    // carries it too, for non-browser API consumers that can't rely on cookies.
    this.setAccessTokenCookie(response, result.accessToken);

    return {
      user: await this.sessionUser(result.user),
      accessToken: result.accessToken,
    };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Refresh access token',
    description: 'Get a new access token using refresh token',
  })
  @ApiResponse({
    status: 200,
    description: 'New access token generated',
    type: RefreshResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
  async refresh(
    @Body() refreshTokenDto: RefreshTokenDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    // Try to get refresh token from cookie first, then from body
    const refreshToken =
      (request.cookies as Cookies | undefined)?.refreshToken ||
      refreshTokenDto.refreshToken;

    if (!refreshToken) {
      return {
        statusCode: HttpStatus.UNAUTHORIZED,
        message: 'Refresh-Token nicht gefunden',
      };
    }

    const tokens = await this.authService.refreshTokens(
      refreshToken,
      this.getClientInfo(request),
    );

    // Set new refresh token as httpOnly cookie
    this.setRefreshTokenCookie(response, tokens.refreshToken);
    this.setAccessTokenCookie(response, tokens.accessToken);

    return {
      accessToken: tokens.accessToken,
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Logout user',
    description: 'Invalidate refresh token and clear cookie',
  })
  @ApiResponse({
    status: 200,
    description: 'Logout successful',
    type: MessageResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async logout(
    @CurrentUser() user: User,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = (request.cookies as Cookies | undefined)?.refreshToken;
    /* Derselbe Token, mit dem diese Anfrage hereinkam — genau der wird
       gesperrt. Beide Quellen, weil Browser das Cookie schicken und
       Geraete den Kopfzeileneintrag. */
    const accessToken =
      request.headers.authorization?.replace(/^Bearer /i, '') ||
      (request.cookies as Cookies | undefined)?.accessToken;
    await this.authService.logout(user.id, refreshToken, accessToken);

    // Clear refresh token cookie
    response.clearCookie('refreshToken', {
      httpOnly: true,
      secure: this.configService.get('nodeEnv') === 'production',
      sameSite: 'lax',
      path: '/',
    });
    response.clearCookie('accessToken', {
      httpOnly: true,
      secure: this.configService.get('nodeEnv') === 'production',
      sameSite: 'lax',
      path: '/',
    });

    return {
      message: 'Erfolgreich abgemeldet',
    };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request password reset',
    description: 'Send password reset email if account exists',
  })
  @ApiResponse({
    status: 200,
    description: 'Reset email sent if account exists',
    type: MessageResponseDto,
  })
  forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
    this.authService.runAfterResponse('Password reset mail', () =>
      this.authService.forgotPassword(forgotPasswordDto),
    );

    return {
      message:
        'Falls ein Konto mit dieser E-Mail existiert, wurde eine Anleitung zum Zurücksetzen des Passworts gesendet',
    };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 900000 } })
  @Post('magic-link/request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request a login link',
    description:
      'Sends a one-time login link if the account exists. Always returns 200.',
  })
  @ApiResponse({
    status: 200,
    description: 'Link sent if account exists',
    type: MessageResponseDto,
  })
  requestMagicLink(@Body() dto: RequestMagicLinkDto, @Req() request: Request) {
    const ip = request.ip || request.socket.remoteAddress;
    this.authService.runAfterResponse('Login link', () =>
      this.authService.requestLoginMagicLink(dto.email, ip),
    );

    // Immer dieselbe Antwort — sonst waere sie eine Auskunft darueber,
    // welche Adressen ein Konto haben.
    return {
      message:
        'Falls ein Konto mit dieser E-Mail existiert, wurde ein Anmeldelink gesendet',
    };
  }

  @Public()
  @Post('magic-link/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Redeem a login link',
    description: 'Exchanges a one-time login token for a session.',
  })
  @ApiResponse({
    status: 200,
    description: 'Login successful',
    type: LoginResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Invalid or expired link' })
  async verifyMagicLink(
    @Body() dto: VerifyMagicLinkDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const user = await this.authService.consumeLoginMagicLink(dto.token);

    // Ein Link ersetzt das Passwort, nicht den zweiten Faktor.
    if (await this.authService.needsTwoFactor(user)) {
      const twoFactorToken = await this.authService.issueTwoFactorToken(user);
      if (user.twoFactorMethod === TwoFactorMethod.EMAIL) {
        await this.twoFactorService.sendLoginOtp(user.id);
      }
      return {
        twoFactorRequired: true,
        twoFactorToken,
        twoFactorMethod: user.twoFactorMethod,
      };
    }

    const result = await this.authService.login(
      user,
      this.getClientInfo(request),
    );

    // Gleiche Sitzungsbehandlung wie beim Passwort-Login: derselbe
    // Zustand danach, egal welcher Weg hineinfuehrte.
    this.setRefreshTokenCookie(response, result.refreshToken);
    this.setAccessTokenCookie(response, result.accessToken);

    return {
      user: await this.sessionUser(result.user),
      accessToken: result.accessToken,
    };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset password',
    description: 'Reset password using token from email',
  })
  @ApiResponse({
    status: 200,
    description: 'Password reset successful',
    type: MessageResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    await this.authService.resetPassword(resetPasswordDto);

    return {
      message: 'Passwort wurde erfolgreich zurückgesetzt',
    };
  }

  @Patch('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Change password',
    description:
      'Change password for authenticated user. Ends all other sessions of the user; the current session stays signed in.',
  })
  @ApiResponse({
    status: 200,
    description: 'Password changed successfully',
    type: MessageResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid current password' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async changePassword(
    @CurrentUser() user: User,
    @Body() changePasswordDto: ChangePasswordDto,
    @CurrentUser('sessionId') sessionId?: string | null,
  ) {
    await this.authService.changePassword(
      user.id,
      changePasswordDto,
      sessionId,
    );

    return {
      message: 'Passwort wurde erfolgreich geändert',
    };
  }

  @Post('password-hint/dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Dismiss the request to set a new password',
    description:
      'Clears `passwordHint` of the signed-in user. Setting a password clears it as well.',
  })
  @ApiResponse({
    status: 200,
    description: 'Hint dismissed',
    type: MessageResponseDto,
  })
  async dismissPasswordHint(@CurrentUser() user: User) {
    await this.authService.dismissPasswordHint(user.id);
    return { message: 'Hinweis ausgeblendet' };
  }

  @Get('me')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get current user',
    description: 'Get profile of authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'User profile',
    type: CurrentUserResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getCurrentUser(@CurrentUser() user: User) {
    const fullUser = await this.authService.getCurrentUser(user.id);

    /* `organizationLimit` ist hier die wirksame Schranke (eigener Wert oder
       Standard, 0 = unbegrenzt), `organizationCount` zaehlt alle
       Mitgliedschaften — die Oberflaeche blendet damit "Neue Organisation"
       aus, bevor die API 403 ORGANIZATION_LIMIT_REACHED antworten muesste. */
    return {
      user: {
        ...this.sanitizeUser(
          await this.organizationView.forMemberships(fullUser),
        ),
        organizationLimit: this.limits.effectiveOrganizationLimit(fullUser),
        organizationCount: fullUser.userOrganizations?.length ?? 0,
        /* Admin ohne Annahme der aktuellen AGB-/AVV-Fassung: die
           Oberflaeche fragt vor dem Weiterarbeiten erneut. */
        legalReacceptanceRequired: await this.legal.isReacceptanceRequired(
          fullUser.id,
        ),
      },
    };
  }

  @Get('me/invitations')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get pending invitations',
    description:
      'Get all pending organization invitations for the current user',
  })
  @ApiResponse({ status: 200, description: 'List of pending invitations' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getPendingInvitations(@CurrentUser() user: User) {
    const invitations = await this.authService.getPendingInvitations(user.id);

    // Filter expired invitations
    const validInvitations = invitations.filter(
      (inv) => inv.expiresAt > new Date(),
    );

    return {
      data: validInvitations,
    };
  }

  // ==========================================
  // 2FA Endpoints
  // ==========================================

  @Get('2fa/status')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get 2FA status',
    description: 'Get the current 2FA status for the user',
  })
  @ApiResponse({
    status: 200,
    description: '2FA status',
    type: TwoFactorStatusResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async get2FAStatus(
    @CurrentUser() user: User,
  ): Promise<TwoFactorStatusResponseDto> {
    return this.twoFactorService.get2FAStatus(user.id);
  }

  @Post('2fa/setup/totp')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Start TOTP setup',
    description: 'Generate QR code and secret for TOTP authentication',
  })
  @ApiResponse({
    status: 201,
    description: 'TOTP setup data',
    type: TotpSetupResponseDto,
  })
  @ApiResponse({ status: 400, description: '2FA already enabled' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async setupTotp(@CurrentUser() user: User): Promise<TotpSetupResponseDto> {
    return this.twoFactorService.setupTotp(user.id);
  }

  @Post('2fa/setup/totp/verify')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Verify TOTP setup',
    description: 'Verify TOTP code and enable 2FA',
  })
  @ApiResponse({
    status: 200,
    description: 'Recovery codes',
    type: RecoveryCodesResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid code or 2FA already enabled',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async verifyTotpSetup(
    @CurrentUser() user: User,
    @Body() dto: VerifyTotpSetupDto,
  ): Promise<RecoveryCodesResponseDto> {
    return this.twoFactorService.verifyTotpSetup(user.id, dto.token);
  }

  @Post('2fa/setup/email')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Start Email OTP setup',
    description: 'Send verification code to email for 2FA setup',
  })
  @ApiResponse({
    status: 201,
    description: 'OTP sent',
    type: MessageResponseDto,
  })
  @ApiResponse({ status: 400, description: '2FA already enabled' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async setupEmailOtp(@CurrentUser() user: User): Promise<{ message: string }> {
    await this.twoFactorService.setupEmailOtp(user.id);
    return { message: 'Verifizierungscode wurde per E-Mail gesendet' };
  }

  @Post('2fa/setup/email/verify')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Verify Email OTP setup',
    description: 'Verify email code and enable 2FA',
  })
  @ApiResponse({
    status: 200,
    description: 'Recovery codes',
    type: RecoveryCodesResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid code or 2FA already enabled',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async verifyEmailOtpSetup(
    @CurrentUser() user: User,
    @Body() dto: VerifyEmailOtpSetupDto,
  ): Promise<RecoveryCodesResponseDto> {
    return this.twoFactorService.verifyEmailOtpSetup(user.id, dto.code);
  }

  @AllowPendingTwoFactor()
  @Post('2fa/verify')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Verify 2FA code',
    description:
      'Second login step: exchanges the pending token for a session.',
  })
  @ApiResponse({
    status: 200,
    description: 'Login complete',
    type: LoginResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Invalid code' })
  async verify2FA(
    @CurrentUser() user: RequestUser,
    @Body() dto: Verify2FADto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const ip = request.ip || request.socket.remoteAddress;
    /* Nur der Ausweis aus Schritt eins traegt eine offene Anmeldung
       (`twoFactorChallengeId`); ein voller Zugangstoken hat keine und
       wird hier abgewiesen. */
    const { trustedDeviceToken } = await this.twoFactorService.verify2FA(
      user.id,
      user.pending2fa ? user.twoFactorChallengeId : null,
      dto.code,
      dto.trustDevice,
      {
        name: dto.deviceName,
        browser: dto.browser,
        os: dto.os,
        ip,
      },
    );
    if (trustedDeviceToken) {
      this.setTrustedDeviceCookie(request, response, trustedDeviceToken);
    }

    /* Erst hier entsteht die Sitzung. Der Ausweis aus Schritt eins taugte
       nur fuer diesen Aufruf und ist mit der Antwort erledigt. */
    const result = await this.authService.login(
      user as User,
      this.getClientInfo(request),
    );
    this.setRefreshTokenCookie(response, result.refreshToken);
    this.setAccessTokenCookie(response, result.accessToken);

    return {
      user: await this.sessionUser(result.user),
      accessToken: result.accessToken,
    };
  }

  @Post('2fa/disable')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Disable 2FA',
    description: 'Disable 2FA for the user',
  })
  @ApiResponse({
    status: 200,
    description: '2FA disabled',
    type: MessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: '2FA not enabled',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized or invalid second-factor code',
  })
  async disable2FA(
    @CurrentUser() user: User,
    @Body() dto: Disable2FADto,
  ): Promise<{ message: string }> {
    await this.twoFactorService.disable2FA(user.id, dto.code);
    return { message: '2FA wurde deaktiviert' };
  }

  @Post('2fa/recovery/generate')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Generate new recovery codes',
    description: 'Generate new recovery codes (invalidates old ones)',
  })
  @ApiResponse({
    status: 201,
    description: 'New recovery codes',
    type: RecoveryCodesResponseDto,
  })
  @ApiResponse({ status: 400, description: '2FA not enabled' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized or invalid second-factor code',
  })
  async regenerateRecoveryCodes(
    @CurrentUser() user: User,
    @Body() dto: RegenerateRecoveryCodesDto,
  ): Promise<RecoveryCodesResponseDto> {
    return this.twoFactorService.regenerateRecoveryCodes(user.id, dto.code);
  }

  @Get('2fa/trusted-devices')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get trusted devices',
    description: 'Get list of trusted devices for 2FA',
  })
  @ApiResponse({
    status: 200,
    description: 'List of trusted devices',
    type: [TrustedDeviceResponseDto],
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getTrustedDevices(@CurrentUser() user: User) {
    const devices = await this.twoFactorService.getTrustedDevices(user.id);
    return { data: devices };
  }

  @Delete('2fa/trusted-devices/:id')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Remove trusted device',
    description: 'Remove a trusted device',
  })
  @ApiResponse({
    status: 200,
    description: 'Device removed',
    type: MessageResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Device not found' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async removeTrustedDevice(
    @CurrentUser() user: User,
    @Param('id') deviceId: string,
  ): Promise<{ message: string }> {
    await this.twoFactorService.removeTrustedDevice(user.id, deviceId);
    return { message: 'Gerät wurde entfernt' };
  }

  @AllowPendingTwoFactor()
  @Post('2fa/send-login-otp')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Send login OTP',
    description: 'Send OTP code to email for 2FA login',
  })
  @ApiResponse({
    status: 200,
    description: 'OTP sent',
    type: MessageResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Email 2FA not enabled' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async sendLoginOtp(
    @CurrentUser() user: RequestUser,
  ): Promise<{ message: string }> {
    await this.twoFactorService.assertChallengeOpen(
      user.id,
      user.pending2fa ? user.twoFactorChallengeId : null,
    );
    await this.twoFactorService.sendLoginOtp(user.id);
    return { message: 'Verifizierungscode wurde per E-Mail gesendet' };
  }

  /** Geraet und Adresse fuer die Sitzungsliste, wie in AdminController. */
  private getClientInfo(request: Request): SessionClient {
    const userAgent = request.headers['user-agent'];
    return {
      ip: request.ip || request.socket?.remoteAddress,
      userAgent: typeof userAgent === 'string' ? userAgent : undefined,
    };
  }

  /**
   * Geheimnisse vertrauter Geraete aus dem Cookie `trustedDevice`.
   * Ein Browser kann fuer mehrere Konten vertraut sein (Vereinslaptop);
   * die Geheimnisse stehen dann durch Punkte getrennt hintereinander.
   */
  private readTrustedDeviceTokens(request: Request): string[] {
    const raw = (request.cookies as Cookies | undefined)?.[
      TRUSTED_DEVICE_COOKIE
    ];
    if (!raw) return [];
    return raw
      .split('.')
      .filter(isWellFormedTrustedDeviceToken)
      .slice(0, MAX_TRUSTED_DEVICE_COOKIE_ENTRIES);
  }

  /**
   * Setzt das Geheimnis eines neu vertrauten Geraets — httpOnly, nur an
   * die Anmelde-Endpunkte, SameSite=Strict, in Produktion nur ueber HTTPS.
   * Laeuft mit dem Eintrag in `trusted_devices` ab.
   */
  private setTrustedDeviceCookie(
    request: Request,
    response: Response,
    token: string,
  ): void {
    const isProduction = this.configService.get('nodeEnv') === 'production';
    const value = [
      token,
      ...this.readTrustedDeviceTokens(request).filter((t) => t !== token),
    ]
      .slice(0, MAX_TRUSTED_DEVICE_COOKIE_ENTRIES)
      .join('.');
    response.cookie(TRUSTED_DEVICE_COOKIE, value, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      path: this.authCookiePath(),
      maxAge: TRUSTED_DEVICE_COOKIE_MAX_AGE_MS,
    });
  }

  private authCookiePath(): string {
    const prefix = (
      this.configService.get<string>('apiPrefix') || 'api'
    ).replace(/^\/+|\/+$/g, '');
    return prefix ? `/${prefix}/auth` : '/auth';
  }

  private setRefreshTokenCookie(response: Response, token: string): void {
    const isProduction = this.configService.get('nodeEnv') === 'production';
    const maxAge = 7 * 24 * 60 * 60 * 1000; // 7 days

    response.cookie('refreshToken', token, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge,
    });
  }

  private setAccessTokenCookie(response: Response, token: string): void {
    const isProduction = this.configService.get('nodeEnv') === 'production';
    const expiration =
      this.configService.get<string>('jwt.accessTokenExpiration') || '30m';

    response.cookie('accessToken', token, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: parseDurationToMs(expiration),
    });
  }

  /**
   * Benutzer in der Antwort einer frisch angelegten Sitzung (Passwort,
   * Anmeldelink, zweiter Faktor). Traegt wie `/auth/me` das Flag
   * `legalReacceptanceRequired` — die Oberflaeche spart sich damit direkt
   * nach der Anmeldung den Extra-Aufruf von `/legal/status`.
   */
  private async sessionUser(user: User) {
    return {
      ...this.sanitizeUser(await this.organizationView.forMemberships(user)),
      legalReacceptanceRequired: await this.legal.isReacceptanceRequired(
        user.id,
      ),
    };
  }

  private sanitizeUser(
    user: User,
  ): Partial<User> & { hasPassword: boolean; passwordHint: boolean } {
    const {
      passwordHash,
      passwordResetToken,
      passwordResetExpiresAt,
      emailVerificationToken,
      emailVerificationExpiresAt,
      failedLoginAttempts,
      lockedUntil,
      twoFactorSecretEncrypted,
      twoFactorBackupCodesHash,
      pendingEmailToken,
      passwordDroppedAt,
      ...sanitized
    } = user;
    /* Konten ohne Passwort (nur Anmeldelink) brauchen beim Aendern von
       Passwort und E-Mail-Adresse kein aktuelles Passwort; die Oberflaeche
       blendet das Feld danach aus. */
    return {
      ...sanitized,
      hasPassword: !!passwordHash,
      // Beim ersten Anmeldelink entfallen und noch kein neues gesetzt.
      passwordHint: !!passwordDroppedAt && !passwordHash,
    };
  }
}
