import { Injectable, Logger } from '@nestjs/common';
import { evolutionFetch } from '../common/evolution-http-client';
import { assertPublicEvolutionTarget, UnsafeExternalTargetError } from '../common/assert-public-evolution-target';
import { readLimitedJsonResponse } from '../common/read-limited-json-response';
import { CHANNEL_PROVIDER } from '../channels/channels.constants';
import type { ChannelCredentialsDto } from '../channels/channels.dto';
import { OUTBOUND_MEDIA_TYPE } from './outbound-media.constants';
import type { PreparedOutboundMedia } from './outbound-media';
import { z } from 'zod';
import type { ChannelMessagingAdapter, ContactMessageFields, InteractiveMessageFields, LocationMessageFields, PollMessageFields, GroupParticipant, GroupParticipantsResult, MessagingAdapterContext, ProviderMutationResult, ProviderSendResult, QuotedMessage } from './channel-messaging-adapter';

const MAX_PROVIDER_RESPONSE_BYTES = 16 * 1024;
const MAX_GROUP_PARTICIPANTS_RESPONSE_BYTES = 256 * 1024;
const EVOLUTION_AUDIO_MESSAGE_ENDPOINT = 'sendWhatsAppAudio';
const EVOLUTION_AUDIO_FORM_FIELD = { number: 'number', audio: 'audio', file: 'file' } as const;
const EVOLUTION_TEXT_PRESENCE = 'composing';
const EVOLUTION_TEXT_PRESENCE_DELAY_MS = 1_000;
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
const groupParticipantSchema = z.object({ id: z.string().max(250).optional(), jid: z.string().max(250).optional(), phoneNumber: z.string().max(80).optional(), name: z.string().max(160).nullish(), pushName: z.string().max(160).nullish(), notify: z.string().max(160).nullish(), admin: z.union([z.string(), z.boolean()]).nullish(), isAdmin: z.boolean().nullish() }).passthrough();
const groupParticipantsSchema = z.union([
  z.array(groupParticipantSchema).max(1000),
  z.object({ participants: z.array(groupParticipantSchema).max(1000) }).passthrough(),
  z.object({ data: z.array(groupParticipantSchema).max(1000) }).passthrough(),
  z.object({ participants: z.object({ participants: z.array(groupParticipantSchema).max(1000) }) }).passthrough(),
]);

@Injectable()
export class EvolutionMessagingAdapter implements ChannelMessagingAdapter {
  private readonly logger = new Logger(EvolutionMessagingAdapter.name);
  readonly provider = CHANNEL_PROVIDER.evolution;
  readonly capabilities = { directMessages: true, groupReplies: true, groupParticipants: true, reactions: true, quotedReplies: true, media: true, contactCards: true, locationMessages: true, stickerMessages: true, polls: true, interactiveMessages: true } as const;

  async sendText(input: MessagingAdapterContext & { bodyText: string; targetMessage: QuotedMessage | null; mode: 'reply' | 'reaction' }): Promise<ProviderSendResult> {
    const credentials = this.credentials(input.credentials);
    const endpoint = input.mode === 'reaction' ? 'sendReaction' : 'sendText';
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/message/${endpoint}/${encodeURIComponent(input.providerChannelId)}`;
    const body = input.mode === 'reaction'
      ? input.targetMessage ? { key: this.messageKey(input.recipientPhone, input.targetMessage), reaction: input.bodyText } : null
      : { number: input.recipientPhone, text: input.bodyText, presence: EVOLUTION_TEXT_PRESENCE, delay: EVOLUTION_TEXT_PRESENCE_DELAY_MS, ...(input.targetMessage ? { quoted: { key: this.messageKey(input.recipientPhone, input.targetMessage), message: { conversation: input.targetMessage.bodyText ?? '' } } } : {}) };
    return this.post(url, body, { apikey: credentials.apiKey }, 15_000, input);
  }

  async sendMedia(input: MessagingAdapterContext & { bodyText: string; media: import('./outbound-media').PreparedOutboundMedia }): Promise<ProviderSendResult> {
    const credentials = this.credentials(input.credentials);
    const { metadata, content } = input.media;
    const audio = metadata.mediaType === OUTBOUND_MEDIA_TYPE.audio;
    const endpoint = audio ? EVOLUTION_AUDIO_MESSAGE_ENDPOINT : 'sendMedia';
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/message/${endpoint}/${encodeURIComponent(input.providerChannelId)}`;
    if (audio) {
      const form = new FormData();
      form.set(EVOLUTION_AUDIO_FORM_FIELD.number, input.recipientPhone);
      form.set(EVOLUTION_AUDIO_FORM_FIELD.audio, content.toString('base64'));
      form.set(EVOLUTION_AUDIO_FORM_FIELD.file, new Blob([Uint8Array.from(content)], { type: metadata.mimeType }), metadata.fileName);
      return this.postForm(url, form, { apikey: credentials.apiKey }, 30_000, input);
    }
    const body = { number: input.recipientPhone, mediatype: metadata.mediaType, mimetype: metadata.mimeType, caption: input.bodyText, media: content.toString('base64'), fileName: metadata.fileName };
    return this.post(url, body, { apikey: credentials.apiKey }, 30_000, input);
  }

  async sendContact(input: MessagingAdapterContext & { contact: ContactMessageFields }): Promise<ProviderSendResult> {
    const credentials = this.credentials(input.credentials);
    const digits = input.contact.phoneNumber.replace(/\D/g, '');
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/message/sendContact/${encodeURIComponent(input.providerChannelId)}`;
    const body = { number: input.recipientPhone, contact: [{ fullName: input.contact.fullName, wuid: `${digits}@s.whatsapp.net`, phoneNumber: `+${digits}`,
      ...(input.contact.organization ? { organization: input.contact.organization } : {}), ...(input.contact.email ? { email: input.contact.email } : {}), ...(input.contact.url ? { url: input.contact.url } : {}) }] };
    return this.post(url, body, { apikey: credentials.apiKey }, 30_000, input);
  }

  async sendLocation(input: MessagingAdapterContext & { location: LocationMessageFields }): Promise<ProviderSendResult> {
    const credentials = this.credentials(input.credentials);
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/message/sendLocation/${encodeURIComponent(input.providerChannelId)}`;
    const body = {
      number: input.recipientPhone,
      location: {
        latitude: input.location.latitude,
        longitude: input.location.longitude,
        ...(input.location.name ? { name: input.location.name } : {}),
        ...(input.location.address ? { address: input.location.address } : {}),
      },
    };
    return this.post(url, body, { apikey: credentials.apiKey }, 15_000, input);
  }

  async sendSticker(input: MessagingAdapterContext & { media: PreparedOutboundMedia }): Promise<ProviderSendResult> {
    const credentials = this.credentials(input.credentials);
    const { metadata, content } = input.media;
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/message/sendSticker/${encodeURIComponent(input.providerChannelId)}`;
    const body = { number: input.recipientPhone, sticker: content.toString('base64'), mimeType: metadata.mimeType };
    return this.post(url, body, { apikey: credentials.apiKey }, 30_000, input);
  }

  async sendPoll(input: MessagingAdapterContext & { poll: PollMessageFields }): Promise<ProviderSendResult> {
    const credentials = this.credentials(input.credentials);
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/message/sendPoll/${encodeURIComponent(input.providerChannelId)}`;
    const body = { number: input.recipientPhone, pollMessage: { name: input.poll.title, selectableCount: input.poll.selectableCount, values: input.poll.options } };
    return this.post(url, body, { apikey: credentials.apiKey }, 15_000, input);
  }

  async sendInteractive(input: MessagingAdapterContext & { interactive: InteractiveMessageFields }): Promise<ProviderSendResult> {
    const credentials = this.credentials(input.credentials);
    if (input.interactive.kind === 'buttons') {
      const url = `${credentials.baseUrl.replace(/\/+$/, '')}/message/sendButtons/${encodeURIComponent(input.providerChannelId)}`;
      const body: Record<string, unknown> = {
        number: input.recipientPhone,
        description: input.interactive.bodyText,
        buttons: input.interactive.buttons.map((label, i) => ({ type: 'reply', displayText: label, id: String(i + 1) })),
      };
      if (input.interactive.footer) body.footer = input.interactive.footer;
      return this.post(url, body, { apikey: credentials.apiKey }, 15_000, input);
    } else {
      const url = `${credentials.baseUrl.replace(/\/+$/, '')}/message/sendList/${encodeURIComponent(input.providerChannelId)}`;
      const body: Record<string, unknown> = {
        number: input.recipientPhone,
        description: input.interactive.bodyText,
        buttonText: input.interactive.buttonText,
        sections: input.interactive.sections.map((section, si) => ({
          ...(section.title ? { title: section.title } : {}),
          rows: section.rows.map((row, ri) => ({
            title: row.title,
            rowId: `${si + 1}_${ri + 1}`,
            ...(row.description ? { description: row.description } : {}),
          })),
        })),
      };
      if (input.interactive.footer) body.footer = input.interactive.footer;
      return this.post(url, body, { apikey: credentials.apiKey }, 15_000, input);
    }
  }

  async editMessage(input: MessagingAdapterContext & { targetMessage: QuotedMessage; bodyText: string }): Promise<ProviderMutationResult> {
    const credentials = this.credentials(input.credentials);
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/chat/updateMessage/${encodeURIComponent(input.providerChannelId)}`;
    return this.mutate(url, { number: input.recipientPhone, text: input.bodyText, key: this.messageKey(input.recipientPhone, input.targetMessage) }, credentials.apiKey, input);
  }

  async deleteMessageForEveryone(input: MessagingAdapterContext & { targetMessage: QuotedMessage }): Promise<ProviderMutationResult> {
    const credentials = this.credentials(input.credentials);
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/chat/deleteMessageForEveryone/${encodeURIComponent(input.providerChannelId)}`;
    return this.mutate(url, this.messageKey(input.recipientPhone, input.targetMessage), credentials.apiKey, input, 'DELETE');
  }

  async sendPresence(input: MessagingAdapterContext & { state: 'composing' | 'paused' }): Promise<void> {
    const credentials = this.credentials(input.credentials);
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/chat/sendPresence/${encodeURIComponent(input.providerChannelId)}`;
    try { await assertPublicEvolutionTarget(url); } catch { throw new Error('EVOLUTION_PRESENCE_TARGET_INVALID'); }
    let response: Response;
    try {
      response = await evolutionFetch(url, { method: 'POST', headers: { apikey: credentials.apiKey, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ number: input.recipientPhone, options: { presence: input.state } }), signal: AbortSignal.timeout(5_000), redirect: 'error' });
    } catch { throw new Error('EVOLUTION_PRESENCE_REQUEST_FAILED'); }
    await response.body?.cancel();
    if (!response.ok) throw new Error('EVOLUTION_PRESENCE_REJECTED');
  }

  async sendReadReceipt(input: { providerChannelId: string; externalConversationId: string; externalMessageId: string; credentials: ChannelCredentialsDto }): Promise<void> {
    const credentials = this.credentials(input.credentials);
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/chat/markMessageAsRead/${encodeURIComponent(input.providerChannelId)}`;
    try { await assertPublicEvolutionTarget(url); } catch { return; }
    try {
      const rawJid = input.externalConversationId.slice(input.externalConversationId.indexOf(':') + 1);
      const remoteJid = rawJid.includes('@') ? rawJid : `${rawJid}@s.whatsapp.net`;
      const response = await evolutionFetch(url, { method: 'PUT', headers: { apikey: credentials.apiKey, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ readMessages: [{ key: { remoteJid, fromMe: false, id: input.externalMessageId } }] }), signal: AbortSignal.timeout(8_000), redirect: 'error' });
      await response.body?.cancel();
    } catch { /* fire-and-forget */ }
  }

  async listGroupParticipants(input: { providerChannelId: string; groupJid: string; credentials: ChannelCredentialsDto }): Promise<GroupParticipantsResult> {
    const credentials = this.credentials(input.credentials);
    if (!input.groupJid.endsWith('@g.us') || input.groupJid.length > 250) throw new Error('GROUP_IDENTIFIER_INVALID');
    const url = new URL(`${credentials.baseUrl.replace(/\/+$/, '')}/group/participants/${encodeURIComponent(input.providerChannelId)}`);
    url.searchParams.set('groupJid', input.groupJid);
    await assertPublicEvolutionTarget(url.toString());
    let response: Response;
    try { response = await evolutionFetch(url, { headers: { apikey: credentials.apiKey, accept: 'application/json' }, signal: AbortSignal.timeout(15_000), redirect: 'error' }); }
    catch { throw new Error('GROUP_PARTICIPANTS_UNAVAILABLE'); }
    if (!response.ok) throw new Error('GROUP_PARTICIPANTS_UNAVAILABLE');
    const result = await readLimitedJsonResponse(response, MAX_GROUP_PARTICIPANTS_RESPONSE_BYTES);
    const parsed = result.ok ? groupParticipantsSchema.safeParse(result.payload) : null;
    if (!parsed?.success) throw new Error('GROUP_PARTICIPANTS_RESPONSE_INVALID');
    const records: Array<z.infer<typeof groupParticipantSchema>> = Array.isArray(parsed.data) ? parsed.data : 'participants' in parsed.data ? Array.isArray(parsed.data.participants) ? parsed.data.participants : (parsed.data.participants as { participants: Array<z.infer<typeof groupParticipantSchema>> }).participants : parsed.data.data;
    const participants: GroupParticipant[] = records.flatMap((participant) => {
      const id = participant.id ?? participant.jid ?? participant.phoneNumber;
      if (!id) return [];
      const digits = id.split('@')[0].split(':')[0].replace(/\D/g, '');
      const phone = digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
      const name = participant.name?.trim() || participant.pushName?.trim() || participant.notify?.trim() || null;
      return [{ id, phone, name, isAdmin: participant.isAdmin === true || participant.admin === 'admin' || participant.admin === true || participant.admin === 'superadmin' }];
    });
    return { supported: true, participants };
  }

  private credentials(credentials: ChannelCredentialsDto): Extract<ChannelCredentialsDto, { provider: 'evolution' }> {
    if (credentials.provider !== CHANNEL_PROVIDER.evolution) throw new Error('Channel provider configuration does not match its credentials.');
    return credentials;
  }

  private messageKey(recipient: string, target: QuotedMessage) {
    const remoteJid = target.remoteJid ?? recipient;
    return { remoteJid: remoteJid.includes('@') ? remoteJid : `${remoteJid}@s.whatsapp.net`, fromMe: target.fromMe, id: target.externalMessageId, participant: target.participant ?? '' };
  }

  private async post(url: string, body: unknown, headers: Record<string, string>, timeout = 15_000, context?: MessagingAdapterContext): Promise<ProviderSendResult> {
    if (!body) return { deliveryState: 'failed', externalMessageId: null };
    try { await assertPublicEvolutionTarget(url); } catch (error) {
      this.logTargetPreflightFailure(url, context, error);
      return { deliveryState: 'failed', externalMessageId: null };
    }
    let response: Response;
    try { response = await evolutionFetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout), redirect: 'error' }); }
    catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'whatsapp_provider_transport_failure',
        provider: this.provider,
        endpoint: this.endpointName(url),
        errorCode: this.safeErrorCode(error),
        organizationId: context?.organizationId,
        channelId: context?.channelId,
        messageId: context?.messageId,
        correlationId: context?.correlationId,
      }));
      return { deliveryState: 'unknown', externalMessageId: null };
    }
    if (!response.ok) {
      await this.logProviderRejection(response, url, context);
      return { deliveryState: response.status >= 500 ? 'unknown' : 'failed', externalMessageId: null, providerRejected: response.status < 500 };
    }
    const result = await readLimitedJsonResponse(response, MAX_PROVIDER_RESPONSE_BYTES);
    const externalMessageId = result.ok ? this.readMessageId(result.payload) : null;
    return externalMessageId ? { deliveryState: 'accepted', externalMessageId } : { deliveryState: 'unknown', externalMessageId: null };
  }

  private async postForm(url: string, body: FormData, headers: Record<string, string>, timeout: number, context?: MessagingAdapterContext): Promise<ProviderSendResult> {
    try { await assertPublicEvolutionTarget(url); } catch (error) {
      this.logTargetPreflightFailure(url, context, error);
      return { deliveryState: 'failed', externalMessageId: null };
    }
    let response: Response;
    try { response = await evolutionFetch(url, { method: 'POST', headers: { ...headers, accept: 'application/json' }, body, signal: AbortSignal.timeout(timeout), redirect: 'error' }); }
    catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'whatsapp_provider_transport_failure',
        provider: this.provider,
        endpoint: this.endpointName(url),
        errorCode: this.safeErrorCode(error),
        organizationId: context?.organizationId,
        channelId: context?.channelId,
        messageId: context?.messageId,
        correlationId: context?.correlationId,
      }));
      return { deliveryState: 'unknown', externalMessageId: null };
    }
    if (!response.ok) {
      await this.logProviderRejection(response, url, context);
      return { deliveryState: response.status >= 500 ? 'unknown' : 'failed', externalMessageId: null, providerRejected: response.status < 500 };
    }
    const result = await readLimitedJsonResponse(response, MAX_PROVIDER_RESPONSE_BYTES);
    const externalMessageId = result.ok ? this.readMessageId(result.payload) : null;
    return externalMessageId ? { deliveryState: 'accepted', externalMessageId } : { deliveryState: 'unknown', externalMessageId: null };
  }

  private readMessageId(payload: unknown): string | null {
    if (typeof payload !== 'object' || payload === null || !('key' in payload) || typeof payload.key !== 'object' || payload.key === null || !('id' in payload.key) || typeof payload.key.id !== 'string') return null;
    return payload.key.id;
  }

  private async mutate(url: string, body: unknown, apiKey: string, context: MessagingAdapterContext, method: 'POST' | 'DELETE' = 'POST'): Promise<ProviderMutationResult> {
    try { await assertPublicEvolutionTarget(url); } catch (error) {
      this.logTargetPreflightFailure(url, context, error);
      return 'failed';
    }
    let response: Response;
    try {
      response = await evolutionFetch(url, { method, headers: { apikey: apiKey, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000), redirect: 'error' });
    } catch (error) {
      this.logger.warn(JSON.stringify({ event: 'whatsapp_provider_mutation_transport_failure', provider: this.provider, endpoint: this.endpointName(url), errorCode: this.safeErrorCode(error), organizationId: context.organizationId, channelId: context.channelId, messageId: context.messageId, correlationId: context.correlationId }));
      return 'unknown';
    }
    await response.body?.cancel();
    if (response.ok) return 'accepted';
    this.logger.warn(JSON.stringify({ event: 'whatsapp_provider_mutation_rejected', provider: this.provider, endpoint: this.endpointName(url), statusCode: response.status, organizationId: context.organizationId, channelId: context.channelId, messageId: context.messageId, correlationId: context.correlationId }));
    return response.status >= 500 ? 'unknown' : 'failed';
  }

  private async logProviderRejection(response: Response, url: string, context?: MessagingAdapterContext): Promise<void> {
    const result = await readLimitedJsonResponse(response, MAX_PROVIDER_RESPONSE_BYTES);
    const summary = result.ok ? this.readProviderErrorSummary(result.payload) : { code: null, category: 'unparsed_response' };
    this.logger.warn(JSON.stringify({
      event: 'whatsapp_provider_rejection',
      provider: this.provider,
      endpoint: this.endpointName(url),
      status: response.status,
      providerErrorCode: summary.code,
      providerErrorCategory: summary.category,
      responseParsed: result.ok,
      organizationId: context?.organizationId,
      channelId: context?.channelId,
      messageId: context?.messageId,
      correlationId: context?.correlationId,
    }));
  }

  private logTargetPreflightFailure(url: string, context: MessagingAdapterContext | undefined, error: unknown): void {
    this.logger.warn(JSON.stringify({
      event: 'whatsapp_target_preflight_failure',
      provider: this.provider,
      endpoint: this.endpointName(url),
      errorCode: error instanceof UnsafeExternalTargetError ? 'TARGET_NOT_PUBLIC' : this.safeErrorCode(error),
      organizationId: context?.organizationId,
      channelId: context?.channelId,
      messageId: context?.messageId,
      correlationId: context?.correlationId,
    }));
  }

  private endpointName(url: string): string {
    return new URL(url).pathname.split('/').slice(-2, -1)[0] ?? 'unknown';
  }

  private safeErrorCode(error: unknown): string {
    if (typeof error !== 'object' || error === null || !('code' in error) || typeof error.code !== 'string') return 'REQUEST_FAILED';
    return /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : 'REQUEST_FAILED';
  }

  private readProviderErrorSummary(payload: unknown): { code: string | number | null; category: string } {
    if (!isRecord(payload)) return { code: null, category: 'provider_rejected' };
    const record = payload;
    const error = isRecord(record.error) ? record.error : null;
    const codeValue = error?.code ?? record.code;
    const code = typeof codeValue === 'number' && Number.isSafeInteger(codeValue) ? codeValue : typeof codeValue === 'string' && /^[a-zA-Z0-9_.-]{1,80}$/.test(codeValue) ? codeValue : null;
    const text = [error?.message, record.message, record.error, record.response]
      .flatMap((value) => Array.isArray(value) ? value : [value])
      .filter((value): value is string => typeof value === 'string')
      .join(' ')
      .toLowerCase()
      .slice(0, 2_000);
    const category = /not.{0,20}(whatsapp|registered|found)|(?:whatsapp|recipient|number|phone|jid).{0,30}(invalid|not found|not registered|does not exist)/.test(text)
      ? 'recipient_invalid'
      : /instance.{0,30}(offline|not connected|not found|disconnected)/.test(text)
        ? 'instance_unavailable'
        : /(?:text|message|payload|body).{0,30}(required|invalid|empty|missing)/.test(text)
          ? 'payload_invalid'
          : 'provider_rejected';
    return { code, category };
  }
}
