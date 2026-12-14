import { ConflictException, ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env';
import { ApiRequestDto } from '../common/api-request.dto';
import { TenantAccessService } from '../common/tenant-access.service';
import { GoogleCalendarAuthorizationDto, GoogleCalendarStatusDto, GoogleMeetLinkDto, GoogleTaskMeetLinkDto, ScheduledGoogleMeetDto } from './google-calendar.dto';
import { GoogleCalendarCryptoService } from './google-calendar-crypto.service';
import { GoogleCalendarRepository } from './google-calendar.repository';
import { AuditRepository } from '../audit/audit.repository';
import { z } from 'zod';
import { OpportunitiesService } from '../opportunities/opportunities.service';
import { LeadsService } from '../leads/leads.service';

const GOOGLE_MEET_SCOPE = 'https://www.googleapis.com/auth/meetings.space.created';
const GOOGLE_CALENDAR_EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned';
const LEGACY_GOOGLE_CALENDAR_EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const GOOGLE_SCOPES = ['openid', 'email', GOOGLE_MEET_SCOPE, GOOGLE_CALENDAR_EVENTS_SCOPE] as const;
const hasCalendarEventsScope = (scopes: string[]) => scopes.includes(GOOGLE_CALENDAR_EVENTS_SCOPE) || scopes.includes(LEGACY_GOOGLE_CALENDAR_EVENTS_SCOPE);
const tokenResponseSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), scope: z.string().optional(), token_type: z.string(), expires_in: z.number().positive() });
const profileSchema = z.object({ sub: z.string().min(1), email: z.string().email(), email_verified: z.boolean() });
const meetSpaceSchema = z.object({ name: z.string().min(1), meetingUri: z.string().url() }).passthrough();

@Injectable()
export class GoogleCalendarService {
  private readonly logger = new Logger(GoogleCalendarService.name);
  constructor(private readonly tenantAccess: TenantAccessService, private readonly repository: GoogleCalendarRepository, private readonly crypto: GoogleCalendarCryptoService, private readonly audit: AuditRepository, private readonly opportunities: OpportunitiesService, private readonly leads: LeadsService) {}

  async status(request: ApiRequestDto): Promise<GoogleCalendarStatusDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    const connected = await this.repository.status(context.organizationId, context.userId);
    const grantedScopes = connected?.scopes.split(' ') ?? [];
    return new GoogleCalendarStatusDto(this.isConfigured(), Boolean(connected), grantedScopes.includes(GOOGLE_MEET_SCOPE), hasCalendarEventsScope(grantedScopes), connected?.email ?? null, connected?.connectedAt.toISOString() ?? null);
  }

  async authorization(request: ApiRequestDto): Promise<GoogleCalendarAuthorizationDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.assertConfigured();
    const state = randomBytes(32).toString('base64url');
    await this.repository.addState(createHash('sha256').update(state).digest('hex'), context.organizationId, context.userId, new Date(Date.now() + 10 * 60_000));
    const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorizationUrl.search = new URLSearchParams({ client_id: env.GOOGLE_OAUTH_CLIENT_ID!, redirect_uri: this.redirectUri(), response_type: 'code', scope: GOOGLE_SCOPES.join(' '), state, access_type: 'offline', include_granted_scopes: 'true', prompt: 'consent' }).toString();
    return new GoogleCalendarAuthorizationDto(authorizationUrl.toString());
  }

  async callback(request: ApiRequestDto, state: string, code?: string, providerError?: string): Promise<string> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    const consumed = await this.repository.consumeState(createHash('sha256').update(state).digest('hex'), context.organizationId, context.userId);
    if (!consumed) throw new ForbiddenException({ code: 'GOOGLE_OAUTH_STATE_INVALID', message: 'Google authorization expired or does not match the active user and organization.' });
    if (providerError || !code) return this.frontendResult('failed');
    this.assertConfigured();
    const tokens = await this.exchangeCode(code);
    if (!tokens.scope?.split(' ').includes(GOOGLE_MEET_SCOPE)) throw new ForbiddenException({ code: 'GOOGLE_MEET_SCOPE_MISSING', message: 'Google did not grant Meet access. Reconnect and approve the requested permission.' });
    const existingConnection = tokens.refresh_token ? null : await this.repository.connectionSecret(context.organizationId, context.userId);
    const refreshToken = tokens.refresh_token ?? (existingConnection ? this.crypto.decrypt(context.organizationId, context.userId, existingConnection) : null);
    if (!refreshToken) throw new ServiceUnavailableException({ code: 'GOOGLE_REFRESH_TOKEN_MISSING', message: 'Google did not grant offline access. Reconnect the account and approve calendar access.' });
    const profile = await this.googleProfile(tokens.access_token);
    if (!profile.email_verified) throw new ForbiddenException({ code: 'GOOGLE_EMAIL_UNVERIFIED', message: 'The Google account email must be verified.' });
    const encrypted = this.crypto.encrypt(context.organizationId, context.userId, refreshToken);
    await this.repository.saveConnection({ organizationId: context.organizationId, userId: context.userId, googleSubject: profile.sub, googleEmail: profile.email, ciphertext: encrypted.ciphertext, iv: encrypted.iv, authTag: encrypted.authTag, scopes: tokens.scope ?? GOOGLE_SCOPES.join(' ') });
    await this.audit.record({ organizationId: context.organizationId, actorUserId: context.userId, action: 'google_calendar.connected', entityType: 'google_calendar_connection', entityId: context.userId, correlationId: request.correlationId, afterState: { connected: true } });
    return this.frontendResult('connected');
  }

  async disconnect(request: ApiRequestDto): Promise<{ connected: false }> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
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
    await this.audit.record({ organizationId: context.organizationId, actorUserId: context.userId, action: 'google_calendar.disconnected', entityType: 'google_calendar_connection', entityId: context.userId, correlationId: request.correlationId, afterState: { connected: false } });
    return { connected: false };
  }

  async createMeeting(request: ApiRequestDto, opportunityId: string): Promise<GoogleMeetLinkDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    await this.opportunities.history(request, opportunityId);
    const space = await this.createMeetSpace(context.organizationId, context.userId);
    const saved = await this.repository.saveMeetLink({ organizationId: context.organizationId, opportunityId, userId: context.userId, spaceName: space.name, meetingUri: space.meetingUri });
    await this.audit.record({ organizationId: context.organizationId, actorUserId: context.userId, action: 'google_meet.created', entityType: 'opportunity', entityId: opportunityId, correlationId: request.correlationId, afterState: { provider: 'google_meet', meetingLinkId: saved.id, created: true } });
    return new GoogleMeetLinkDto(saved.id, opportunityId, saved.meetingUri, saved.createdAt);
  }

  async createTaskMeeting(request: ApiRequestDto, taskId: string): Promise<GoogleTaskMeetLinkDto> {
    const context = await this.tenantAccess.require(request, 'create', 'activities');
    await this.leads.assertGoogleMeetTaskAccess(request, taskId);
    const existing = await this.repository.taskMeetLink(context.organizationId, taskId);
    if (existing) return new GoogleTaskMeetLinkDto(existing.id, taskId, existing.meetingUri, existing.createdAt);
    const connection = await this.repository.connectionSecret(context.organizationId, context.userId);
    if (!connection) throw new ConflictException({ code: 'GOOGLE_MEET_ACCOUNT_NOT_CONNECTED', message: 'Connect a Google account in your profile before creating a Meet link.' });
    if (!connection.scopes.split(' ').includes(GOOGLE_MEET_SCOPE)) throw new ConflictException({ code: 'GOOGLE_MEET_REAUTHORIZATION_REQUIRED', message: 'Reconnect your Google account and approve the Google Meet permission.' });
    const space = await this.createMeetSpace(context.organizationId, context.userId);
    const saved = await this.repository.saveTaskMeetLink({ organizationId: context.organizationId, taskId, userId: context.userId, spaceName: space.name, meetingUri: space.meetingUri });
    if (!saved) throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_LINK_PERSIST_FAILED', message: 'Google Meet was created, but its link could not be saved to the task. Try again.' });
    if (saved.created) await this.audit.record({ organizationId: context.organizationId, actorUserId: context.userId, action: 'google_meet.created', entityType: 'task', entityId: taskId, correlationId: request.correlationId, afterState: { provider: 'google_meet', meetingLinkId: saved.row.id, created: true } });
    return new GoogleTaskMeetLinkDto(saved.row.id, taskId, saved.row.meetingUri, saved.row.createdAt);
  }

  private async createMeetSpace(organizationId: string, userId: string): Promise<{ name: string; meetingUri: string }> {
    const connection = await this.repository.connectionSecret(organizationId, userId);
    if (!connection) throw new ConflictException({ code: 'GOOGLE_MEET_ACCOUNT_NOT_CONNECTED', message: 'Connect a Google account in your profile before creating a Meet link.' });
    if (!connection.scopes.split(' ').includes(GOOGLE_MEET_SCOPE)) throw new ConflictException({ code: 'GOOGLE_MEET_REAUTHORIZATION_REQUIRED', message: 'Reconnect your Google account and approve the Google Meet permission.' });
    const accessToken = await this.refreshAccessToken(this.crypto.decrypt(organizationId, userId, connection));
    let response: Response;
    try {
      response = await fetch('https://meet.googleapis.com/v2/spaces', { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' }, body: '{}', signal: AbortSignal.timeout(10_000) });
    } catch {
      this.logger.warn(JSON.stringify({ event: 'google_meet_space_create_unavailable', organizationId, userId }));
      throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_CREATE_UNAVAILABLE', message: 'Não foi possível conectar ao Google Meet. Tente gerar o link novamente.' });
    }
    if (!response.ok) {
      this.logger.warn(JSON.stringify({ event: 'google_meet_space_create_failed', organizationId, userId, status: response.status }));
      throw new ServiceUnavailableException({ code: response.status === 401 || response.status === 403 ? 'GOOGLE_MEET_ACCESS_REJECTED' : 'GOOGLE_MEET_CREATE_FAILED', message: response.status === 401 || response.status === 403 ? 'Google rejected Meet access. Reconnect your Google account and try again.' : 'Google Meet could not create a meeting link. Try again.' });
    }
    let payload: string;
    try { payload = await response.text(); } catch { throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_RESPONSE_UNAVAILABLE', message: 'O Google Meet encerrou a resposta antes de confirmar o link. Tente novamente.' }); }
    if (payload.length > 65_536) throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_RESPONSE_INVALID', message: 'Google returned an invalid meeting response.' });
    let decoded: unknown;
    try { decoded = JSON.parse(payload); } catch { throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_RESPONSE_INVALID', message: 'Google returned an invalid meeting response.' }); }
    const space = meetSpaceSchema.safeParse(decoded);
    if (!space.success || !space.data.meetingUri.startsWith('https://meet.google.com/')) throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_RESPONSE_INVALID', message: 'Google returned an invalid meeting link.' });
    return { name: space.data.name, meetingUri: space.data.meetingUri };
  }

  async scheduleMeeting(request: ApiRequestDto, input: { opportunityId: string; idempotencyKey: string; startAt: string; endAt: string; timeZone: string }): Promise<ScheduledGoogleMeetDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    await this.opportunities.history(request, input.opportunityId);
    const existing = await this.repository.scheduledMeetingByKey(context.organizationId, context.userId, input.idempotencyKey);
    if (existing) return this.toScheduledDto(existing);
    const connection = await this.repository.connectionSecret(context.organizationId, context.userId);
    if (!connection) throw new ConflictException({ code: 'GOOGLE_MEET_ACCOUNT_NOT_CONNECTED', message: 'Connect a Google account in your profile before scheduling a meeting.' });
    if (!hasCalendarEventsScope(connection.scopes.split(' '))) throw new ConflictException({ code: 'GOOGLE_CALENDAR_REAUTHORIZATION_REQUIRED', message: 'Reconnect your Google account and approve Calendar event access to schedule a meeting.' });
    const refreshToken = this.crypto.decrypt(context.organizationId, context.userId, connection);
    const accessToken = await this.refreshAccessToken(refreshToken);
    const eventId = input.idempotencyKey.replaceAll('-', '');
    const eventUrl = `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`;
    let response: Response;
    try {
      response = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1', { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ id: eventId, summary: 'Reunião comercial', start: { dateTime: new Date(input.startAt).toISOString(), timeZone: input.timeZone }, end: { dateTime: new Date(input.endAt).toISOString(), timeZone: input.timeZone }, conferenceData: { createRequest: { requestId: input.idempotencyKey, conferenceSolutionKey: { type: 'hangoutsMeet' } } } }), signal: AbortSignal.timeout(12_000) });
    } catch {
      throw new ServiceUnavailableException({ code: 'GOOGLE_CALENDAR_EVENT_UNAVAILABLE', message: 'Não foi possível conectar ao Google Calendar para agendar a reunião. Tente novamente.' });
    }
    if (response.status === 409) {
      try { response = await fetch(eventUrl, { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' }, signal: AbortSignal.timeout(8_000) }); }
      catch { throw new ServiceUnavailableException({ code: 'GOOGLE_CALENDAR_EVENT_UNAVAILABLE', message: 'Não foi possível recuperar a reunião já criada no Google. Tente novamente.' }); }
    }
    if (!response.ok) {
      this.logger.warn(JSON.stringify({ event: 'google_calendar_event_create_failed', organizationId: context.organizationId, userId: context.userId, status: response.status }));
      throw new ServiceUnavailableException({ code: response.status === 401 || response.status === 403 ? 'GOOGLE_CALENDAR_ACCESS_REJECTED' : 'GOOGLE_CALENDAR_EVENT_CREATE_FAILED', message: response.status === 401 || response.status === 403 ? 'O Google recusou o acesso ao calendário. Reconecte sua conta e tente novamente.' : 'Não foi possível agendar a reunião no Google Calendar. Confira os horários e tente novamente.' });
    }
    const createdEvent = await this.readCalendarEvent(response);
    let calendarEvent = createdEvent;
    for (let attempt = 0; !calendarEvent.meetingUri && attempt < 5; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      try {
        const polled = await fetch(eventUrl, { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' }, signal: AbortSignal.timeout(5_000) });
        if (polled.ok) calendarEvent = await this.readCalendarEvent(polled);
      } catch { /* A later retry can retrieve the event using the same idempotency key. */ }
    }
    if (!calendarEvent.meetingUri) throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_CONFERENCE_PENDING', message: 'O Google criou o evento, mas o link do Meet ainda está sendo preparado. Tente novamente em alguns segundos.' });
    const saved = await this.repository.saveScheduledMeet({ organizationId: context.organizationId, opportunityId: input.opportunityId, userId: context.userId, spaceName: `calendar/events/${eventId}`, meetingUri: calendarEvent.meetingUri, calendarEventId: eventId, scheduledStartAt: calendarEvent.scheduledStartAt, scheduledEndAt: calendarEvent.scheduledEndAt, timeZone: calendarEvent.timeZone ?? input.timeZone, idempotencyKey: input.idempotencyKey });
    if (!saved) throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_PERSIST_FAILED', message: 'A reunião foi criada no Google, mas não foi possível salvá-la na oportunidade. Tente novamente para recuperar o mesmo evento.' });
    await this.audit.record({ organizationId: context.organizationId, actorUserId: context.userId, action: 'google_meet.scheduled', entityType: 'opportunity', entityId: input.opportunityId, correlationId: request.correlationId, afterState: { provider: 'google_calendar', meetingLinkId: saved.id, calendarEventId: eventId, scheduledStartAt: saved.scheduledStartAt?.toISOString() ?? input.startAt, scheduledEndAt: saved.scheduledEndAt?.toISOString() ?? input.endAt, timeZone: saved.timeZone ?? input.timeZone } });
    return this.toScheduledDto(saved);
  }

  async listMeetings(request: ApiRequestDto, opportunityId: string) {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    await this.opportunities.history(request, opportunityId);
    return this.repository.meetLinks(context.organizationId, opportunityId);
  }

  private toScheduledDto(row: { id: string; opportunityId: string | null; meetingUri: string; calendarEventId: string | null; scheduledStartAt: Date | null; scheduledEndAt: Date | null; timeZone: string | null; createdAt: Date }) {
    if (!row.opportunityId || !row.calendarEventId || !row.scheduledStartAt || !row.scheduledEndAt || !row.timeZone) throw new ServiceUnavailableException({ code: 'GOOGLE_MEET_RECORD_INVALID', message: 'Os dados da reunião agendada estão incompletos.' });
    return new ScheduledGoogleMeetDto(row.id, row.opportunityId, row.meetingUri, row.calendarEventId, row.scheduledStartAt.toISOString(), row.scheduledEndAt.toISOString(), row.timeZone, row.createdAt.toISOString());
  }

  private async readCalendarEvent(response: Response): Promise<{ meetingUri: string | null; scheduledStartAt: Date; scheduledEndAt: Date; timeZone: string | null }> {
    const body = await this.readJson(response, 65_536, 'GOOGLE_CALENDAR_EVENT_RESPONSE_INVALID', 'O Google retornou dados inválidos para a reunião.');
    const event = z.object({ start: z.object({ dateTime: z.string().datetime({ offset: true }), timeZone: z.string().optional() }), end: z.object({ dateTime: z.string().datetime({ offset: true }), timeZone: z.string().optional() }), conferenceData: z.object({ entryPoints: z.array(z.object({ entryPointType: z.string(), uri: z.string().url() }).passthrough()).optional() }).passthrough().optional() }).passthrough().safeParse(body);
    if (!event.success) throw new ServiceUnavailableException({ code: 'GOOGLE_CALENDAR_EVENT_RESPONSE_INVALID', message: 'O Google retornou dados inválidos para a reunião.' });
    const meetingUri = event.data.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === 'video')?.uri ?? null;
    if (meetingUri && !meetingUri.startsWith('https://meet.google.com/')) throw new ServiceUnavailableException({ code: 'GOOGLE_CALENDAR_EVENT_RESPONSE_INVALID', message: 'O Google retornou um link de reunião inválido.' });
    const scheduledStartAt = new Date(event.data.start.dateTime); const scheduledEndAt = new Date(event.data.end.dateTime);
    if (scheduledEndAt <= scheduledStartAt) throw new ServiceUnavailableException({ code: 'GOOGLE_CALENDAR_EVENT_RESPONSE_INVALID', message: 'O Google retornou horários inválidos para a reunião.' });
    return { meetingUri, scheduledStartAt, scheduledEndAt, timeZone: event.data.start.timeZone ?? event.data.end.timeZone ?? null };
  }

  private async exchangeCode(code: string) {
    let response: Response;
    try {
      response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!, redirect_uri: this.redirectUri(), grant_type: 'authorization_code' }), signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new ServiceUnavailableException({ code: 'GOOGLE_OAUTH_EXCHANGE_UNAVAILABLE', message: 'Não foi possível conectar ao Google para concluir a autorização. Tente novamente.' });
    }
    if (!response.ok) throw new ServiceUnavailableException({ code: 'GOOGLE_OAUTH_EXCHANGE_FAILED', message: 'Google authorization could not be completed. Try connecting the account again.' });
    const body = await this.readJson(response, 16_384, 'GOOGLE_OAUTH_RESPONSE_INVALID', 'Google returned an invalid authorization response.');
    const result = tokenResponseSchema.safeParse(body);
    if (!result.success) throw new ServiceUnavailableException({ code: 'GOOGLE_OAUTH_RESPONSE_INVALID', message: 'Google returned an invalid authorization response.' });
    return result.data;
  }

  private async refreshAccessToken(refreshToken: string): Promise<string> {
    let response: Response;
    try {
      response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ refresh_token: refreshToken, client_id: env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(8_000) });
    } catch {
      throw new ServiceUnavailableException({ code: 'GOOGLE_TOKEN_REFRESH_UNAVAILABLE', message: 'Google could not be reached. Try creating the Meet link again.' });
    }
    if (!response.ok) throw new ConflictException({ code: 'GOOGLE_MEET_REAUTHORIZATION_REQUIRED', message: 'Reconnect your Google account and approve the Google Meet permission.' });
    const payload = await response.text();
    if (payload.length > 16_384) throw new ServiceUnavailableException({ code: 'GOOGLE_TOKEN_RESPONSE_INVALID', message: 'Google returned an invalid authorization response.' });
    let decoded: unknown;
    try { decoded = JSON.parse(payload); } catch { throw new ServiceUnavailableException({ code: 'GOOGLE_TOKEN_RESPONSE_INVALID', message: 'Google returned an invalid authorization response.' }); }
    const result = tokenResponseSchema.safeParse(decoded);
    if (!result.success) throw new ServiceUnavailableException({ code: 'GOOGLE_TOKEN_RESPONSE_INVALID', message: 'Google returned an invalid authorization response.' });
    return result.data.access_token;
  }

  private async googleProfile(accessToken: string) {
    let response: Response;
    try { response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8_000) }); }
    catch { throw new ServiceUnavailableException({ code: 'GOOGLE_PROFILE_UNAVAILABLE', message: 'Não foi possível confirmar a conta Google. Tente conectar novamente.' }); }
    if (!response.ok) throw new ServiceUnavailableException({ code: 'GOOGLE_PROFILE_UNAVAILABLE', message: 'Google account details could not be verified.' });
    const result = profileSchema.safeParse(await this.readJson(response, 16_384, 'GOOGLE_PROFILE_INVALID', 'Google returned invalid account details.'));
    if (!result.success) throw new ServiceUnavailableException({ code: 'GOOGLE_PROFILE_INVALID', message: 'Google returned invalid account details.' });
    return result.data;
  }

  private isConfigured() { return Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET && env.CHANNEL_CREDENTIALS_ENCRYPTION_KEY); }
  private assertConfigured() { if (!this.isConfigured()) throw new ServiceUnavailableException({ code: 'GOOGLE_INTEGRATION_NOT_CONFIGURED', message: 'Google Calendar integration is not configured.' }); }
  private async readJson(response: Response, maxBytes: number, code: string, message: string): Promise<unknown> {
    let payload: string;
    try { payload = await response.text(); } catch { throw new ServiceUnavailableException({ code, message }); }
    if (Buffer.byteLength(payload, 'utf8') > maxBytes) throw new ServiceUnavailableException({ code, message });
    try { return JSON.parse(payload) as unknown; } catch { throw new ServiceUnavailableException({ code, message }); }
  }
  private redirectUri() { return env.GOOGLE_OAUTH_REDIRECT_URI ?? `${env.BETTER_AUTH_URL.replace(/\/$/, '')}/api/v1/integrations/google/calendar/callback`; }
  private frontendResult(result: 'connected' | 'failed') { return `${env.FRONTEND_URL}/#/settings/profile?googleIntegration=${result}`; }
}
