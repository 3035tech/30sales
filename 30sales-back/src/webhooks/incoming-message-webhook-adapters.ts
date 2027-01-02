import { Injectable } from '@nestjs/common';
import { ChannelCredentialCryptoService } from '../channels/channel-credential-crypto.service';
import { META_EXTERNAL_RECORD_TYPE } from './provider-webhook-events.constants';
import { InboundMediaDto, IncomingWhatsappMessageDto, type EvolutionMessageMetadata, type InboundMediaType } from './webhooks.dto';

type JsonRecord = Record<string, unknown>;
type CloserSignal = 'human_requested' | 'buying_intent' | 'question' | null;
type NormalizeInput = { readonly channelId: string; readonly organizationId: string; readonly value: unknown; readonly payloadHash: string; readonly classifyCloserSignal: (bodyText: string | null) => CloserSignal };
export interface IncomingMessageWebhookAdapter {
  readonly provider: 'evolution' | 'whatsapp_cloud_api';
  normalize(input: NormalizeInput & { readonly contacts?: ReadonlyArray<JsonRecord> }): IncomingWhatsappMessageDto | null;
}

function record(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: JsonRecord = {};
  for (const [key, entry] of Object.entries(value)) result[key] = entry;
  return result;
}

function string(value: unknown): string | null { return typeof value === 'string' && value.length > 0 ? value : null; }
function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}
function toDate(value: unknown): Date {
  const timestamp = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp) : new Date();
}
function phoneDigits(value: string): string { return value.split('@')[0].split(':')[0].replace(/\D/g, ''); }
function isValidPhone(value: string): boolean { return value.length >= 8 && value.length <= 15 && value[0] !== '0'; }
function asMediaType(value: string): InboundMediaType | null {
  const normalized = value.toLowerCase().replace(/message$/, '');
  if (normalized === 'gif') return 'video';
  return normalized === 'image' || normalized === 'video' || normalized === 'audio' || normalized === 'document' || normalized === 'sticker' ? normalized : null;
}
function normalizeExternalIdentity(value: string | null): string | null {
  const normalized = value?.trim() ?? '';
  return normalized.length > 0 && normalized.length <= 250 && /^[a-z0-9._:-]+$/i.test(normalized) ? normalized : null;
}

@Injectable()
export class EvolutionIncomingMessageWebhookAdapter implements IncomingMessageWebhookAdapter {
  readonly provider = 'evolution' as const;
  constructor(private readonly credentialCrypto: ChannelCredentialCryptoService) {}

  normalize(input: NormalizeInput): IncomingWhatsappMessageDto | null {
    const data = record(input.value);
    const key = record(data.key);
    const isFromMe = key.fromMe === true;
    const remoteJid = string(key.remoteJid) ?? string(data.remoteJid);
    if (!remoteJid || remoteJid === 'status@broadcast') return null;
    const isGroup = remoteJid.endsWith('@g.us');
    if (isGroup && remoteJid.length > 250) return null;
    const altJid = string(key.remoteJidAlt) ?? string(data.remoteJidAlt);
    const participantJid = string(key.participantAlt) ?? string(data.participantAlt) ?? string(key.participant) ?? string(data.participant);
    if (!isGroup && remoteJid.includes('@lid') && !altJid) return null;
    const selectedJid = isGroup
      ? (participantJid?.endsWith('@s.whatsapp.net') || participantJid?.endsWith('@c.us') ? participantJid : '')
      : (altJid?.endsWith('@s.whatsapp.net') || altJid?.endsWith('@c.us') ? altJid : remoteJid);
    const senderPhone = phoneDigits(selectedJid.split('@')[0].split(':')[0]);
    const externalMessageId = string(key.id);
    if ((!isGroup && !isValidPhone(senderPhone)) || !externalMessageId || externalMessageId.length > 250) return null;
    const rawMessage = record(data.message);
    const isViewOnce = 'viewOnceMessage' in rawMessage || 'viewOnceMessageV2' in rawMessage;
    const messageContent = this.unwrap(rawMessage);
    const rawMessageType = string(data.messageType) ?? this.inferType(messageContent);
    const directMediaType = asMediaType(rawMessageType);
    let messageType = rawMessageType.slice(0, 80);
    if (['conversation', 'extendedtextmessage', 'textmessage'].includes(rawMessageType.toLowerCase())) {
      messageType = 'text';
    } else if (directMediaType === 'audio') {
      // Evolution uses audioMessage for both regular audio and push-to-talk; `ptt` only distinguishes voice-note playback.
      messageType = 'audio';
    }
    const reaction = this.extractReaction(messageContent);
    const encryptedReaction = this.extractEncryptedReaction(messageContent);
    const quotedMessage = this.extractQuotedMessage(messageContent);
    const richContent = this.extractRichContent(messageContent);
    const bodyText = (reaction?.emoji ?? (richContent?.kind === 'poll' ? richContent.title : richContent?.kind === 'card' ? [richContent.title, richContent.body].filter(Boolean).join('\n') : null) ?? this.extractText(messageContent))?.slice(0, 16000) ?? null;
    const authorName = string(data.pushName)?.trim().slice(0, 160) || null;
    const evolutionMetadata: EvolutionMessageMetadata | null = reaction || encryptedReaction || quotedMessage || richContent || isGroup
      ? { reaction, encryptedReaction, quotedMessage, richContent, ...(isGroup ? { author: { name: authorName, phone: isValidPhone(senderPhone) ? senderPhone : null } } : {}) }
      : null;
    const cardTemplate = this.templateContent(messageContent);
    const cardImage = record(cardTemplate.imageMessage);
    const mediaType = directMediaType ?? (Object.keys(cardImage).length ? 'image' : null);
    const mediaContent = mediaType ? record(messageContent[`${mediaType}Message`]) : {};
    const resolvedMediaContent = Object.keys(mediaContent).length ? mediaContent : cardImage;
    const media = mediaType ? this.createMedia(input.channelId, input.organizationId, mediaType, null, JSON.stringify({ key, message: data.message }), resolvedMediaContent) : null;
    const unsupportedType = !bodyText && !media && !richContent && !reaction && !encryptedReaction ? messageType.replace(/[^a-z0-9_-]/gi, '').slice(0, 80) || 'unknown' : null;
    const occurredAt = toDate(data.messageTimestamp);
    const groupName = string(data.groupName) ?? string(data.subject);
    const hasEvolutionMetadata = reaction || encryptedReaction || quotedMessage || richContent || isGroup || unsupportedType || isViewOnce;
    const normalizedEvolutionMetadata: EvolutionMessageMetadata | null = hasEvolutionMetadata
      ? { ...(evolutionMetadata ?? { reaction: null, quotedMessage: null }), ...(unsupportedType ? { unsupportedType } : {}), ...(isViewOnce ? { isViewOnce: true as const } : {}) }
      : null;
    return new IncomingWhatsappMessageDto(input.organizationId, input.channelId, this.provider, externalMessageId, `${input.channelId}:${isGroup ? remoteJid : senderPhone}`, isGroup ? (isValidPhone(senderPhone) ? senderPhone : null) : senderPhone, null, authorName, messageType, isGroup || isFromMe ? null : input.classifyCloserSignal(bodyText), bodyText, occurredAt, input.payloadHash, media, normalizedEvolutionMetadata, isGroup ? 'group' : 'direct', isGroup ? groupName?.trim().slice(0, 160) || remoteJid : null, isGroup ? remoteJid : null, isFromMe);
  }

  pollUpdateTarget(value: unknown): { remoteJid: string; pollMessageId: string } | null {
    const data = record(value); const key = record(data.key); const remoteJid = string(key.remoteJid) ?? string(data.remoteJid);
    const message = this.unwrap(record(data.message)); const update = record(message.pollUpdateMessage);
    const pollKey = record(update.pollCreationMessageKey); const pollMessageId = string(pollKey.id);
    return remoteJid && remoteJid.endsWith('@g.us') && remoteJid.length <= 250 && pollMessageId && pollMessageId.length <= 250
      ? { remoteJid, pollMessageId } : null;
  }

  extractText(value: JsonRecord): string | null { return this.extractTextInternal(value); }
  unwrap(value: JsonRecord): JsonRecord {
    for (const key of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage']) {
      const nested = record(value[key]);
      const unwrapped = record(nested.message);
      if (Object.keys(unwrapped).length > 0) return this.unwrap(unwrapped);
    }
    return value;
  }

  private createMedia(channelId: string, organizationId: string, mediaType: InboundMediaType, sourceMediaId: string | null, sourcePayload: string, mediaContent: JsonRecord): InboundMediaDto {
    const encrypted = this.credentialCrypto.encryptPayload(organizationId, channelId, sourcePayload);
    const rawSize = mediaContent.file_size ?? mediaContent.fileLength;
    const parsedSize = typeof rawSize === 'number' ? rawSize : typeof rawSize === 'string' ? Number(rawSize) : NaN;
    const sizeBytes = Number.isSafeInteger(parsedSize) && parsedSize >= 0 && parsedSize <= 1_073_741_824 ? parsedSize : null;
    const rawHash = string(mediaContent.sha256) ?? string(mediaContent.fileSha256);
    const rawMimeType = string(mediaContent.mime_type) ?? string(mediaContent.mimetype);
    const rawFileName = string(mediaContent.filename) ?? string(mediaContent.fileName);
    return new InboundMediaDto(mediaType, sourceMediaId, encrypted.ciphertext, encrypted.iv, encrypted.authTag,
      rawMimeType && rawMimeType.length <= 120 && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(rawMimeType) ? rawMimeType : null,
      rawFileName ? rawFileName.replace(/[\\/\r\n\u0000-\u001f]/g, '_').slice(0, 255) : null, sizeBytes, rawHash?.slice(0, 128) ?? null);
  }
  private inferType(message: JsonRecord): string {
    const content = this.unwrap(message);
    if (typeof content.conversation === 'string' || typeof content.extendedTextMessage === 'object') return 'text';
    return Object.keys(content).find((key) => key.endsWith('Message'))?.replace(/Message$/, '').toLowerCase() ?? 'unknown';
  }
  private extractTextInternal(message: JsonRecord): string | null {
    for (const key of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage']) {
      const nested = record(message[key]); const unwrapped = record(nested.message);
      if (Object.keys(unwrapped).length > 0) return this.extractTextInternal(unwrapped);
    }
    const direct = string(message.conversation) ?? string(record(message.extendedTextMessage).text);
    if (direct) return direct;
    const location = record(message.locationMessage);
    const latitude = typeof location.degreesLatitude === 'number' ? String(location.degreesLatitude) : null;
    const longitude = typeof location.degreesLongitude === 'number' ? String(location.degreesLongitude) : null;
    const address = string(location.address) ?? string(location.name);
    if (latitude && longitude) return [address, `${latitude}, ${longitude}`].filter(Boolean).join(' · ');
    const contact = record(message.contactMessage); const vcard = string(contact.vcard);
    if (vcard) return [string(contact.displayName), ...vcard.split(/\r?\n/).filter((line) => /^TEL(?:;[^:]*)?:/i.test(line)).map((line) => line.slice(line.indexOf(':') + 1))].filter(Boolean).join(' · ');
    const contacts = record(message.contactsArrayMessage);
    const contactList = Array.isArray(contacts.contacts) ? contacts.contacts.map((entry) => string(record(entry).displayName)).filter((name): name is string => Boolean(name)) : [];
    if (contactList.length) return contactList.join(', ');
    const interactive = record(message.interactiveMessage);
    const interactiveHeader = record(interactive.header);
    const interactiveBody = record(interactive.body);
    const interactiveFooter = record(interactive.footer);
    const interactiveText = [
      string(interactiveHeader.title), string(interactiveHeader.text), string(interactiveHeader.subtitle),
      string(interactiveBody.text), string(interactiveFooter.text),
    ].map((value) => value?.trim()).filter((value): value is string => Boolean(value));
    if (interactiveText.length) return [...new Set(interactiveText)].join('\n');
    const nativeFlow = record(interactive.nativeFlowMessage);
    const buttonLabels = Array.isArray(nativeFlow.buttons)
      ? nativeFlow.buttons.slice(0, 10).map((button) => {
        const paramsJson = string(record(button).buttonParamsJson);
        if (!paramsJson || paramsJson.length > 4_000) return null;
        try {
          return string(record(JSON.parse(paramsJson)).display_text)?.trim() ?? null;
        } catch {
          return null;
        }
      }).filter((label): label is string => Boolean(label))
      : [];
    if (buttonLabels.length) return [...new Set(buttonLabels)].join('\n');
    const interactiveResponse = record(message.interactiveResponseMessage);
    const nativeFlowResponse = record(interactiveResponse.nativeFlowResponseMessage);
    const responseText = string(record(interactiveResponse.body).text) ?? string(record(interactiveResponse.body).selectedDisplayText);
    if (responseText?.trim()) return responseText.trim();
    const paramsJson = string(nativeFlowResponse.paramsJson);
    if (paramsJson && paramsJson.length <= 16_000) {
      try {
        const params = record(JSON.parse(paramsJson));
        const selectedText = ['display_text', 'title', 'text', 'name', 'label', 'selected_option', 'selectedOption', 'id']
          .map((key) => string(params[key])?.trim()).find((value) => Boolean(value));
        if (selectedText) return selectedText;
      } catch {
        // Provider response parameters are untrusted and may not contain valid JSON.
      }
    }
    for (const key of ['imageMessage', 'videoMessage', 'documentMessage']) {
      const nested = record(message[key]); const document = record(record(nested.message).documentMessage);
      const caption = string(nested.caption) ?? string(document.caption);
      if (caption) return caption;
    }
    for (const key of ['buttonsResponseMessage', 'templateButtonReplyMessage']) {
      const nested = record(message[key]); const text = string(nested.selectedDisplayText) ?? string(nested.selectedButtonId) ?? string(nested.selectedId);
      if (text) return text;
    }
    const listResponse = record(message.listResponseMessage);
    return string(record(listResponse.singleSelectReply).title) ?? string(listResponse.title);
  }
  private extractReaction(message: JsonRecord): { targetExternalMessageId: string; emoji: string } | null {
    const reaction = record(message.reactionMessage); const targetExternalMessageId = string(record(reaction.key).id);
    // WhatsApp represents removing a reaction with an empty text value. Keep that
    // event so the Inbox can replace the sender's prior reaction with no emoji.
    const emoji = typeof reaction.text === 'string' ? reaction.text.trim() : null;
    return targetExternalMessageId && targetExternalMessageId.length <= 250 && emoji !== null && [...emoji].length <= 32 ? { targetExternalMessageId, emoji } : null;
  }
  private extractEncryptedReaction(message: JsonRecord): { targetExternalMessageId: string } | null {
    const encryptedReaction = record(message.encReactionMessage);
    const targetExternalMessageId = normalizeExternalIdentity(string(record(encryptedReaction.targetMessageKey).id));
    return targetExternalMessageId && targetExternalMessageId.length <= 250 ? { targetExternalMessageId } : null;
  }
  private extractQuotedMessage(message: JsonRecord): EvolutionMessageMetadata['quotedMessage'] {
    const contentKeys = ['extendedTextMessage', 'imageMessage', 'videoMessage', 'documentMessage', 'audioMessage', 'stickerMessage', 'buttonsResponseMessage', 'listResponseMessage', 'templateButtonReplyMessage', 'interactiveMessage', 'interactiveResponseMessage'];
    const messageContext = contentKeys.map((key) => record(record(message[key]).contextInfo)).find((context) => Object.keys(record(context.quotedMessage)).length > 0) ?? record(message.contextInfo);
    const quoted = record(messageContext.quotedMessage); if (!Object.keys(quoted).length) return null;
    const externalMessageId = string(messageContext.stanzaId); const bodyText = this.extractTextInternal(quoted)?.trim().slice(0, 2000) ?? null;
    if (!externalMessageId && !bodyText) return null;
    return { externalMessageId: externalMessageId && externalMessageId.length <= 250 ? externalMessageId : null, bodyText };
  }
  private extractRichContent(message: JsonRecord): EvolutionMessageMetadata['richContent'] {
    for (const key of ['pollCreationMessage', 'pollCreationMessageV2', 'pollCreationMessageV3']) {
      const poll = record(message[key]); const title = string(poll.name)?.trim().slice(0, 4096); if (!title) continue;
      const options = Array.isArray(poll.options) ? poll.options.slice(0, 20).map((option) => string(record(option).optionName)?.trim().slice(0, 200) ?? '').filter(Boolean) : [];
      return { kind: 'poll', title, options };
    }
    const extendedText = record(message.extendedTextMessage);
    const contextInfo = record(extendedText.contextInfo);
    const externalAdReply = record(contextInfo.externalAdReply);
    if (Object.keys(externalAdReply).length > 0) {
      const title = string(externalAdReply.title)?.trim().slice(0, 500) || null;
      const body = string(externalAdReply.body)?.trim().slice(0, 4096) || null;
      const safeUrl = safeHttpUrl(externalAdReply.sourceUrl);
      if (title || body || safeUrl) return { kind: 'card', title, body, buttonLabel: null, buttonUrl: safeUrl };
    }
    const template = this.templateContent(message);
    if (Object.keys(template).length) {
      const title = (string(template.hydratedTitleText) ?? string(template.title) ?? '').trim().slice(0, 500) || null;
      const body = (string(template.hydratedContentText) ?? string(template.content) ?? '').trim().slice(0, 4096) || null;
      const buttons = Array.isArray(template.hydratedButtons) ? template.hydratedButtons.slice(0, 4).map(record) : [];
      const urlButton = buttons.map((button) => record(button.urlButton)).find((candidate) => Object.keys(candidate).length > 0);
      const buttonLabel = string(urlButton?.displayText) ?? string(urlButton?.text); const buttonUrl = string(urlButton?.url);
      if (title || body || buttonLabel || buttonUrl || Object.keys(record(template.imageMessage)).length) {
        return { kind: 'card', title, body, buttonLabel: buttonLabel?.trim().slice(0, 120) ?? null, buttonUrl: buttonUrl && /^https?:\/\//i.test(buttonUrl) ? buttonUrl.slice(0, 2048) : null };
      }
    }
    return null;
  }
  private templateContent(message: JsonRecord): JsonRecord {
    const template = record(message.templateMessage); return record(template.hydratedTemplate ?? template.hydratedFourRowTemplate);
  }
}

@Injectable()
export class MetaCloudIncomingMessageWebhookAdapter implements IncomingMessageWebhookAdapter {
  readonly provider = 'whatsapp_cloud_api' as const;
  constructor(private readonly credentialCrypto: ChannelCredentialCryptoService) {}

  normalize(input: NormalizeInput & { readonly contacts?: ReadonlyArray<JsonRecord> }): IncomingWhatsappMessageDto | null {
    const message = record(input.value); let senderPhone = phoneDigits(string(message.from) ?? '');
    const rawSenderId = string(message.user_id) ?? string(message.from_user_id); let senderExternalId = normalizeExternalIdentity(rawSenderId);
    const contacts = input.contacts ?? [];
    let contact = contacts.find((candidate) => (isValidPhone(senderPhone) && phoneDigits(string(candidate.wa_id) ?? '') === senderPhone)
      || (senderExternalId !== null && normalizeExternalIdentity(string(candidate.user_id)) === senderExternalId));
    if (!senderExternalId) senderExternalId = normalizeExternalIdentity(string(contact?.user_id));
    if (!isValidPhone(senderPhone)) senderPhone = phoneDigits(string(contact?.wa_id) ?? '');
    if (!isValidPhone(senderPhone)) senderPhone = '';
    const externalMessageId = string(message.id); const messageType = (string(message.type) ?? 'unknown').slice(0, 80);
    if ((!senderPhone && !senderExternalId) || !externalMessageId || externalMessageId.length > 250) return null;
    if (!contact && senderExternalId) contact = contacts.find((candidate) => normalizeExternalIdentity(string(candidate.user_id)) === senderExternalId);
    const profile = record(contact?.profile); const occurredAt = toDate(message.timestamp); const bodyText = this.extractText(message, messageType)?.slice(0, 16000) ?? null;
    const mediaType = asMediaType(messageType); const mediaContent = mediaType ? record(message[mediaType]) : {}; const mediaId = string(mediaContent.id);
    const media = mediaType && mediaId ? this.createMedia(input.channelId, input.organizationId, mediaType, mediaId, JSON.stringify({ mediaId }), mediaContent) : null;
    const externalConversationId = senderExternalId ? `${input.channelId}:${META_EXTERNAL_RECORD_TYPE.businessScopedUserId}:${senderExternalId}` : `${input.channelId}:${senderPhone}`;
    const senderName = string(profile.name)?.trim().slice(0, 160) || senderExternalId;
    return new IncomingWhatsappMessageDto(input.organizationId, input.channelId, this.provider, externalMessageId, externalConversationId, senderPhone || null, senderExternalId, senderName, messageType, input.classifyCloserSignal(bodyText), bodyText, occurredAt, input.payloadHash, media);
  }

  private createMedia(channelId: string, organizationId: string, mediaType: InboundMediaType, sourceMediaId: string | null, sourcePayload: string, mediaContent: JsonRecord): InboundMediaDto {
    const encrypted = this.credentialCrypto.encryptPayload(organizationId, channelId, sourcePayload);
    const rawSize = mediaContent.file_size ?? mediaContent.fileLength; const parsedSize = typeof rawSize === 'number' ? rawSize : typeof rawSize === 'string' ? Number(rawSize) : NaN;
    const sizeBytes = Number.isSafeInteger(parsedSize) && parsedSize >= 0 && parsedSize <= 1_073_741_824 ? parsedSize : null;
    const rawHash = string(mediaContent.sha256) ?? string(mediaContent.fileSha256); const rawMimeType = string(mediaContent.mime_type) ?? string(mediaContent.mimetype); const rawFileName = string(mediaContent.filename) ?? string(mediaContent.fileName);
    return new InboundMediaDto(mediaType, sourceMediaId, encrypted.ciphertext, encrypted.iv, encrypted.authTag,
      rawMimeType && rawMimeType.length <= 120 && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(rawMimeType) ? rawMimeType : null,
      rawFileName ? rawFileName.replace(/[\\/\r\n\u0000-\u001f]/g, '_').slice(0, 255) : null, sizeBytes, rawHash?.slice(0, 128) ?? null);
  }
  private extractText(message: JsonRecord, type: string): string | null {
    if (type === 'text') return string(record(message.text).body);
    if (['image', 'video', 'document'].includes(type)) return string(record(message[type]).caption);
    if (type === 'button') return string(record(message.button).text);
    if (type === 'interactive') { const interactive = record(message.interactive); return string(record(interactive.button_reply).title) ?? string(record(interactive.list_reply).title); }
    if (type === 'location') { const location = record(message.location); return string(location.name) ?? string(location.address); }
    return null;
  }

}
