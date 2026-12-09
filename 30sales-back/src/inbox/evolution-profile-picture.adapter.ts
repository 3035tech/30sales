import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { UnsafeExternalTargetError } from '../common/assert-public-evolution-target';
import { evolutionFetch } from '../common/evolution-http-client';
import type { ChannelCredentialsDto } from '../channels/channels.dto';

const PROFILE_PICTURE_TIMEOUT_MS = 8_000;
const MAX_PROFILE_PICTURE_BYTES = 3 * 1024 * 1024;
const MAX_PROVIDER_RESPONSE_BYTES = 32 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const TRANSPORT_REASONS: Readonly<Record<string, string>> = {
  EAI_AGAIN: 'dns_temporary_failure', ENOTFOUND: 'dns_not_found', ETIMEDOUT: 'connection_timeout',
  ECONNRESET: 'connection_reset', ECONNREFUSED: 'connection_refused', EHOSTUNREACH: 'host_unreachable',
  ENETUNREACH: 'network_unreachable', CERT_HAS_EXPIRED: 'tls_certificate_expired',
  ERR_TLS_CERT_ALTNAME_INVALID: 'tls_certificate_invalid', ECONNABORTED: 'connection_aborted',
};

function transportFailureReason(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    if (current instanceof UnsafeExternalTargetError) return current.reason;
    if ('name' in current && current.name === 'UnsafeExternalTargetError') return 'target_rejected_by_public_ip_policy';
    if ('code' in current && typeof current.code === 'string' && TRANSPORT_REASONS[current.code]) return TRANSPORT_REASONS[current.code];
    current = 'cause' in current ? current.cause : undefined;
  }
  return error instanceof Error && error.name === 'TimeoutError' ? 'connection_timeout' : 'network_error';
}

export class ProfilePictureUnavailableError extends ServiceUnavailableException {
  constructor(readonly stage: string, readonly reason: string) {
    super({ code: 'PROFILE_PICTURE_UNAVAILABLE', message: 'The profile picture is temporarily unavailable.' });
  }
}

type EvolutionCredentials = Extract<ChannelCredentialsDto, { provider: 'evolution' }>;

@Injectable()
export class EvolutionProfilePictureAdapter {
  async fetch(instanceName: string, recipientId: string, credentials: EvolutionCredentials): Promise<{ content: Buffer; mimeType: string } | null> {
    const profileUrl = await this.lookupPictureUrl(instanceName, recipientId, credentials);
    if (!profileUrl) return null;
    let url: URL;
    try { url = this.validatePictureUrl(profileUrl); } catch { throw this.unavailable('url_validation', 'rejected_url'); }
    let response: Response;
    try { response = await evolutionFetch(url, { headers: { accept: 'image/jpeg,image/png,image/webp' }, signal: AbortSignal.timeout(PROFILE_PICTURE_TIMEOUT_MS), redirect: 'error' }); }
    catch (error: unknown) { throw this.unavailable('image_download', transportFailureReason(error)); }
    // WhatsApp CDN links can expire or deny access while the conversation remains valid.
    // Avatars are optional, so an inaccessible image is a cacheable miss, not a service outage.
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw this.unavailable('image_download', `http_${response.status}`);
    const mimeType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_IMAGE_TYPES.has(mimeType)) throw this.unavailable('image_download', 'unsupported_content_type');
    let content: Buffer;
    try { content = await this.readBounded(response, MAX_PROFILE_PICTURE_BYTES); }
    catch (error: unknown) {
      if (error instanceof ProfilePictureUnavailableError) throw error;
      throw this.unavailable('image_download', 'body_read_failed');
    }
    if (content.length === 0) throw this.unavailable('image_download', 'empty_body');
    return { content, mimeType };
  }

  private async lookupPictureUrl(instanceName: string, recipientId: string, credentials: EvolutionCredentials): Promise<string | null> {
    let response: Response;
    try {
      response = await evolutionFetch(`${credentials.baseUrl.replace(/\/+$/, '')}/chat/fetchProfilePictureUrl/${encodeURIComponent(instanceName)}`, {
        method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', apikey: credentials.apiKey },
        body: JSON.stringify({ number: recipientId }), signal: AbortSignal.timeout(PROFILE_PICTURE_TIMEOUT_MS), redirect: 'error',
      });
    } catch { throw this.unavailable('picture_url_lookup', 'network_error'); }
    if (response.status === 404) return null;
    if (!response.ok) throw this.unavailable('picture_url_lookup', `http_${response.status}`);
    const payload = await this.readBounded(response, MAX_PROVIDER_RESPONSE_BYTES).catch(() => { throw this.unavailable('picture_url_lookup', 'invalid_response_body'); });
    let parsed: unknown;
    try { parsed = JSON.parse(payload.toString('utf8')) as unknown; } catch { throw this.unavailable('picture_url_lookup', 'invalid_json'); }
    if (typeof parsed !== 'object' || parsed === null || !('profilePictureUrl' in parsed)) return null;
    const value = parsed.profilePictureUrl;
    if (value === null || value === '') return null;
    if (typeof value !== 'string' || value.length > 2048) throw this.unavailable('picture_url_lookup', 'invalid_picture_url');
    return value;
  }

  private validatePictureUrl(value: string): URL {
    let url: URL;
    try { url = new URL(value); } catch { throw this.unavailable('url_validation', 'invalid_url'); }
    const hostname = url.hostname.toLowerCase();
    const trustedWhatsAppHost = hostname === 'whatsapp.net' || hostname.endsWith('.whatsapp.net');
    if (url.protocol !== 'https:' || !trustedWhatsAppHost || url.username || url.password || url.port || url.hash) throw this.unavailable('url_validation', 'untrusted_url');
    return url;
  }

  private async readBounded(response: Response, maximumBytes: number): Promise<Buffer> {
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) throw this.unavailable('response_validation', 'response_too_large');
    if (!response.body) throw this.unavailable('response_validation', 'missing_body');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > maximumBytes) { await reader.cancel(); throw this.unavailable('response_validation', 'response_too_large'); }
        chunks.push(part.value);
      }
    } finally { reader.releaseLock(); }
    return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
  }

  private unavailable(stage: string, reason: string): ProfilePictureUnavailableError {
    return new ProfilePictureUnavailableError(stage, reason);
  }
}
