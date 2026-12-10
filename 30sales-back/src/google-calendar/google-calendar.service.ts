import { ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env';
import { ApiRequestDto } from '../common/api-request.dto';
import { TenantAccessService } from '../leads/tenant-access.service';
import { GoogleCalendarAuthorizationDto, GoogleCalendarStatusDto } from './google-calendar.dto';
import { GoogleCalendarCryptoService } from './google-calendar-crypto.service';
import { GoogleCalendarRepository } from './google-calendar.repository';
import { z } from 'zod';

const GOOGLE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'] as const;
const tokenResponseSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), scope: z.string().optional(), token_type: z.string(), expires_in: z.number().positive() });
const profileSchema = z.object({ sub: z.string().min(1), email: z.string().email(), email_verified: z.boolean() });

@Injectable()
export class GoogleCalendarService {
  private readonly logger = new Logger(GoogleCalendarService.name);
  constructor(private readonly tenantAccess: TenantAccessService, private readonly repository: GoogleCalendarRepository, private readonly crypto: GoogleCalendarCryptoService) {}

  async status(request: ApiRequestDto): Promise<GoogleCalendarStatusDto> {
    const context = await this.tenantAccess.require(request, 'read', 'integrations');
    const connected = await this.repository.status(context.organizationId, context.userId);
    return new GoogleCalendarStatusDto(this.isConfigured(), Boolean(connected), connected?.email ?? null, connected?.connectedAt.toISOString() ?? null);
  }

  async authorization(request: ApiRequestDto): Promise<GoogleCalendarAuthorizationDto> {
    const context = await this.tenantAccess.require(request, 'manage', 'integrations');
    this.assertConfigured();
    const state = randomBytes(32).toString('base64url');
    await this.repository.addState(createHash('sha256').update(state).digest('hex'), context.organizationId, context.userId, new Date(Date.now() + 10 * 60_000));
    const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorizationUrl.search = new URLSearchParams({ client_id: env.GOOGLE_OAUTH_CLIENT_ID!, redirect_uri: this.redirectUri(), response_type: 'code', scope: GOOGLE_SCOPES.join(' '), state, access_type: 'offline', include_granted_scopes: 'true', prompt: 'consent' }).toString();
    return new GoogleCalendarAuthorizationDto(authorizationUrl.toString());
  }

  async callback(request: ApiRequestDto, state: string, code?: string, providerError?: string): Promise<string> {
    const context = await this.tenantAccess.require(request, 'manage', 'integrations');
    const consumed = await this.repository.consumeState(createHash('sha256').update(state).digest('hex'), context.organizationId, context.userId);
    if (!consumed) throw new ForbiddenException({ code: 'GOOGLE_OAUTH_STATE_INVALID', message: 'Google authorization expired or does not match the active user and organization.' });
    if (providerError || !code) return this.frontendResult('failed');
    this.assertConfigured();
    const tokens = await this.exchangeCode(code);
    if (!tokens.refresh_token) throw new ServiceUnavailableException({ code: 'GOOGLE_REFRESH_TOKEN_MISSING', message: 'Google did not grant offline access. Reconnect the account and approve calendar access.' });
    const profile = await this.googleProfile(tokens.access_token);
    if (!profile.email_verified) throw new ForbiddenException({ code: 'GOOGLE_EMAIL_UNVERIFIED', message: 'The Google account email must be verified.' });
    const encrypted = this.crypto.encrypt(context.organizationId, context.userId, tokens.refresh_token);
    await this.repository.saveConnection({ organizationId: context.organizationId, userId: context.userId, googleSubject: profile.sub, googleEmail: profile.email, ciphertext: encrypted.ciphertext, iv: encrypted.iv, authTag: encrypted.authTag, scopes: tokens.scope ?? GOOGLE_SCOPES.join(' ') });
    return this.frontendResult('connected');
  }

  async disconnect(request: ApiRequestDto): Promise<{ connected: false }> {
    const context = await this.tenantAccess.require(request, 'manage', 'integrations');
    const encrypted = await this.repository.connectionSecret(context.organizationId, context.userId);
    if (encrypted) {
      try {
        const token = this.crypto.decrypt(context.organizationId, context.userId, encrypted);
        await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8_000) });
      } catch {
        this.logger.warn(JSON.stringify({ event: 'google_calendar_revoke_failed', organizationId: context.organizationId, userId: context.userId }));
      }
    }
    await this.repository.removeConnection(context.organizationId, context.userId);
    return { connected: false };
  }

  private async exchangeCode(code: string) {
    const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!, redirect_uri: this.redirectUri(), grant_type: 'authorization_code' }), signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new ServiceUnavailableException({ code: 'GOOGLE_OAUTH_EXCHANGE_FAILED', message: 'Google authorization could not be completed. Try connecting the account again.' });
    const result = tokenResponseSchema.safeParse(await response.json());
    if (!result.success) throw new ServiceUnavailableException({ code: 'GOOGLE_OAUTH_RESPONSE_INVALID', message: 'Google returned an invalid authorization response.' });
    return result.data;
  }

  private async googleProfile(accessToken: string) {
    const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new ServiceUnavailableException({ code: 'GOOGLE_PROFILE_UNAVAILABLE', message: 'Google account details could not be verified.' });
    const result = profileSchema.safeParse(await response.json());
    if (!result.success) throw new ServiceUnavailableException({ code: 'GOOGLE_PROFILE_INVALID', message: 'Google returned invalid account details.' });
    return result.data;
  }

  private isConfigured() { return Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET); }
  private assertConfigured() { if (!this.isConfigured()) throw new ServiceUnavailableException({ code: 'GOOGLE_INTEGRATION_NOT_CONFIGURED', message: 'Google Calendar integration is not configured.' }); }
  private redirectUri() { return env.GOOGLE_OAUTH_REDIRECT_URI ?? `${env.BETTER_AUTH_URL.replace(/\/$/, '')}/api/v1/integrations/google/callback`; }
  private frontendResult(result: 'connected' | 'failed') { return `${env.FRONTEND_URL}/#/profile?googleIntegration=${result}`; }
}
