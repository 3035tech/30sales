import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { assertPublicEvolutionTarget } from '../common/assert-public-evolution-target';
import { evolutionFetch } from '../common/evolution-http-client';
import { readLimitedJsonResponse } from '../common/read-limited-json-response';
import type { ChannelCredentialsDto } from './channels.dto';

const responseSchema = z.array(z.object({ exists: z.boolean() }).passthrough()).max(1);

@Injectable()
export class EvolutionWhatsappNumberCheckProvider {
  async check(instanceName: string, phone: string, credentials: Extract<ChannelCredentialsDto, { provider: 'evolution' }>): Promise<boolean> {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) throw new ServiceUnavailableException({ code: 'WHATSAPP_NUMBER_CHECK_UNAVAILABLE', message: 'The WhatsApp number could not be checked.' });
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/chat/whatsappNumbers/${encodeURIComponent(instanceName)}`;
    try { await assertPublicEvolutionTarget(url); } catch { throw this.unavailable(); }
    let response: Response;
    try {
      response = await evolutionFetch(url, { method: 'POST', headers: { apikey: credentials.apiKey, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ numbers: [digits] }), signal: AbortSignal.timeout(8_000), redirect: 'error' });
    } catch { throw this.unavailable(); }
    if (!response.ok) { await response.body?.cancel(); throw this.unavailable(); }
    const result = await readLimitedJsonResponse(response, 16 * 1024);
    const parsed = result.ok ? responseSchema.safeParse(result.payload) : null;
    if (!parsed?.success || parsed.data.length !== 1) throw this.unavailable();
    return parsed.data[0]?.exists ?? false;
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({ code: 'WHATSAPP_NUMBER_CHECK_UNAVAILABLE', message: 'The WhatsApp number could not be checked.' });
  }
}
