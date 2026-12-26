import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../config/env';
import { MEDIA_STORAGE, type MediaStorage } from '../attachments/media-storage';
import { AssistantRuntimeModelError } from './assistant-language-model.service';
import { ASSISTANT_TRANSCRIPTION_MODEL } from './assistant-runtime.constants';

const transcriptionResponseSchema = z.object({
  text: z.string().trim().min(1).max(16000),
  usage: z.object({ type: z.literal('duration'), seconds: z.number().finite().positive() }).optional(),
  duration: z.number().finite().positive().optional(),
});
const maximumAudioBytes = 25_000_000;
const maximumProviderErrorBodyBytes = 4096;

function safeProviderIdentifier(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z0-9_.-]{1,80}$/i.test(value) ? value : null;
}

async function transcriptionErrorDiagnostics(response: Response, input: { mimeType: string; fileName: string; sizeBytes: number }) {
  const providerRequestId = response.headers.get('x-request-id')?.slice(0, 120) ?? null;
  let body: unknown = null;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let byteLength = 0;
    while (byteLength < maximumProviderErrorBodyBytes) {
      const result = await reader.read();
      if (result.done) break;
      const chunk = result.value.subarray(0, maximumProviderErrorBodyBytes - byteLength);
      chunks.push(chunk);
      byteLength += chunk.byteLength;
      if (chunk.byteLength < result.value.byteLength || byteLength >= maximumProviderErrorBodyBytes) {
        await reader.cancel();
        break;
      }
    }
    try {
      body = JSON.parse(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')) as unknown;
    } catch {
      body = null;
    }
  }
  const record = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
  const error = record?.error && typeof record.error === 'object' && !Array.isArray(record.error)
    ? record.error as Record<string, unknown>
    : null;
  const message = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  const errorCode = safeProviderIdentifier(error?.code);
  const providerErrorCategory = /insufficient_quota|quota_exceeded|billing_hard_limit/.test(errorCode ?? '') || /quota|billing|credit/.test(message) || response.status === 402 ? 'quota'
    : /format|file type|unsupported media/.test(message) ? 'audio_format'
    : /model/.test(message) ? 'model_configuration'
      : /size|too large|bytes/.test(message) ? 'audio_size'
        : /api key|authentication|permission/.test(message) ? 'authentication'
          : response.status === 429 ? 'rate_limit'
            : response.status >= 500 ? 'provider_failure' : 'invalid_request';
  const extension = input.fileName.split('.').at(-1)?.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) ?? null;
  return {
    provider: 'openai' as const,
    providerRequestId,
    providerErrorType: safeProviderIdentifier(error?.type ?? record?.type),
    providerErrorCategory,
    providerErrorCode: errorCode,
    providerErrorParam: safeProviderIdentifier(error?.param),
    providerHttpStatus: response.status,
    inputMimeType: /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(input.mimeType) ? input.mimeType : null,
    inputFileExtension: extension,
    inputSizeBytes: input.sizeBytes,
  };
}

@Injectable()
export class AssistantAudioTranscriptionService {
  constructor(@Inject(MEDIA_STORAGE) private readonly storage: MediaStorage) {}

  async transcribeBuffer(input: { organizationId: string; buffer: Buffer; mimeType: string; fileName: string }): Promise<{ text: string }> {
    void input.organizationId;
    if (!env.OPENAI_API_KEY) throw new AssistantRuntimeModelError('ASSISTANT_TRANSCRIPTION_KEY_MISSING', false);
    if (!input.buffer.byteLength) throw new AssistantRuntimeModelError('ASSISTANT_AUDIO_EMPTY', false);
    if (input.buffer.byteLength > 16 * 1024 * 1024) throw new AssistantRuntimeModelError('ASSISTANT_AUDIO_TOO_LARGE', false);
    const rawExtension = input.fileName.split('.').at(-1)?.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
    const extension = rawExtension === 'oga' ? 'ogg' : rawExtension;
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(input.buffer)], { type: input.mimeType || 'application/octet-stream' }), `audio.${extension || 'ogg'}`);
    form.append('model', ASSISTANT_TRANSCRIPTION_MODEL);
    let response: Response;
    try {
      response = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` }, body: form, signal: AbortSignal.timeout(45000), redirect: 'error' });
    } catch {
      throw new ServiceUnavailableException({ code: 'ASSISTANT_SIMULATION_TRANSCRIPTION_FAILED', message: 'Audio transcription could not reach the transcription service. Try again.' });
    }
    if (!response.ok) throw new ServiceUnavailableException({ code: 'ASSISTANT_SIMULATION_TRANSCRIPTION_FAILED', message: 'Audio transcription failed. Check the recording and try again.' });
    const parsed = transcriptionResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new ServiceUnavailableException({ code: 'ASSISTANT_SIMULATION_TRANSCRIPTION_FAILED', message: 'Audio transcription returned an unreadable result. Try again.' });
    return { text: parsed.data.text };
  }

  async transcribe(input: { organizationId: string; attachmentId: string; storageKey: string; mimeType: string | null; fileName: string | null }): Promise<{ text: string; durationSeconds: number | null; audioSizeBytes: number; latencyMs: number }> {
    const startedAt = Date.now();
    if (!env.OPENAI_API_KEY) throw new AssistantRuntimeModelError('ASSISTANT_TRANSCRIPTION_KEY_MISSING', false);
    if (input.storageKey !== `${input.organizationId}/${input.attachmentId}`) throw new AssistantRuntimeModelError('ASSISTANT_AUDIO_STORAGE_KEY_INVALID', false);
    const stream = await this.storage.read(input.storageKey);
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const chunk of stream) {
      if (!Buffer.isBuffer(chunk) && typeof chunk !== 'string' && !(chunk instanceof Uint8Array)) throw new AssistantRuntimeModelError('ASSISTANT_AUDIO_STREAM_INVALID', false);
      const content = Buffer.from(chunk);
      totalBytes += content.byteLength;
      if (totalBytes > maximumAudioBytes) throw new AssistantRuntimeModelError('ASSISTANT_AUDIO_TOO_LARGE', false);
      chunks.push(content);
    }
    if (!totalBytes) throw new AssistantRuntimeModelError('ASSISTANT_AUDIO_EMPTY', false);

    const mimeType = input.mimeType?.split(';', 1)[0]?.trim() || 'application/octet-stream';
    const inputExtension = input.fileName?.split('.').at(-1)?.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
    // O WhatsApp/Evolution commonly names Ogg voice notes with `.oga`; OpenAI
    // documents the same container under `.ogg` for transcription uploads.
    const extension = inputExtension === 'oga' ? 'ogg' : inputExtension;
    const safeFileName = `audio.${extension || 'ogg'}`;
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(Buffer.concat(chunks))], { type: mimeType }), safeFileName);
    form.append('model', ASSISTANT_TRANSCRIPTION_MODEL);

    let response: Response;
    try {
      response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` }, body: form,
        signal: AbortSignal.timeout(45000), redirect: 'error',
      });
    } catch (error) {
      throw new AssistantRuntimeModelError('ASSISTANT_TRANSCRIPTION_CONNECTION_FAILED', true, {
        provider: 'openai', providerRequestId: null,
        providerErrorType: error instanceof Error ? error.name.slice(0, 80) : 'UNKNOWN',
        providerErrorCategory: 'connection_failure', providerErrorCode: null, providerErrorParam: null,
        inputMimeType: mimeType, inputFileExtension: extension || null, inputSizeBytes: totalBytes,
      });
    }
    if (!response.ok) {
      const diagnostics = await transcriptionErrorDiagnostics(response, { mimeType, fileName: safeFileName, sizeBytes: totalBytes }).catch(() => ({
        provider: 'openai' as const,
        providerRequestId: response.headers.get('x-request-id')?.slice(0, 120) ?? null,
        providerErrorType: null,
        providerErrorCategory: response.status === 429 ? 'rate_limit' : response.status >= 500 ? 'provider_failure' : 'invalid_request',
        providerErrorCode: null,
        providerErrorParam: null,
        providerHttpStatus: response.status,
        inputMimeType: mimeType,
        inputFileExtension: safeFileName.split('.').at(-1) ?? null,
        inputSizeBytes: totalBytes,
      }));
      throw new AssistantRuntimeModelError(`ASSISTANT_TRANSCRIPTION_HTTP_${response.status}`, diagnostics.providerErrorCategory !== 'quota' && (response.status === 429 || response.status >= 500), diagnostics);
    }
    const parsed = transcriptionResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new AssistantRuntimeModelError('ASSISTANT_TRANSCRIPTION_RESPONSE_INVALID', false);
    return { text: parsed.data.text, durationSeconds: parsed.data.usage?.seconds ?? parsed.data.duration ?? null, audioSizeBytes: totalBytes, latencyMs: Math.max(0, Date.now() - startedAt) };
  }
}
