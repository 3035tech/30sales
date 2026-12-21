import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { assertPublicEvolutionTarget } from '../common/assert-public-evolution-target';
import { evolutionFetch } from '../common/evolution-http-client';
import { readLimitedJsonResponse } from '../common/read-limited-json-response';
import type { ChannelCredentialsDto } from './channels.dto';

const responseSchema = z.array(z.object({ exists: z.boolean() }).passthrough());

@Injectable()
export class EvolutionWhatsappNumberCheckProvider {
  async check(instanceName: string, phone: string, credentials: Extract<ChannelCredentialsDto, { provider: 'evolution' }>): Promise<boolean> {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) throw new ServiceUnavailableException({ code: 'WHATSAPP_NUMBER_CHECK_UNAVAILABLE', message: 'The WhatsApp number could not be checked.' });
    const candidates = new Set([digits]);
    // Brazilian 10-digit (area 2 + local 8) without country code: also try with +55 and the
    // 9-digit mobile transition (numbers registered before 2012 may still be stored as 8 digits)
    if (digits.length === 10) {
      candidates.add(`55${digits}`);
      const area = digits.slice(0, 2);
      const local = digits.slice(2);
      if (!local.startsWith('9')) candidates.add(`55${area}9${local}`);
    }
    // Brazilian 11-digit (area 2 + 9 + local 8) without country code
    if (digits.length === 11 && !digits.startsWith('55')) candidates.add(`55${digits}`);
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/chat/whatsappNumbers/${encodeURIComponent(instanceName)}`;
    try { await assertPublicEvolutionTarget(url); } catch { throw this.unavailable(); }
    let response: Response;
    try {
      response = await evolutionFetch(url, { method: 'POST', headers: { apikey: credentials.apiKey, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ numbers: [...candidates] }), signal: AbortSignal.timeout(8_000), redirect: 'error' });
    } catch { throw this.unavailable(); }
    if (!response.ok) { await response.body?.cancel(); throw this.unavailable(); }
    const result = await readLimitedJsonResponse(response, 16 * 1024);
    const parsed = result.ok ? responseSchema.safeParse(result.payload) : null;
    if (!parsed?.success || parsed.data.length === 0) throw this.unavailable();
    return parsed.data.some((item) => item.exists);
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({ code: 'WHATSAPP_NUMBER_CHECK_UNAVAILABLE', message: 'The WhatsApp number could not be checked.' });
  }
}
