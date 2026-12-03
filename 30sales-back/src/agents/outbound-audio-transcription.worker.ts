import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AssistantRuntimeModelError } from './assistant-language-model.service';
import { AssistantAudioTranscriptionService } from './assistant-audio-transcription.service';
import { OutboundAudioTranscriptionRepository, type OutboundAudioTranscriptionQueueEvent } from './outbound-audio-transcription.repository';

const payloadSchema = z.object({ organizationId: z.string().uuid(), conversationId: z.string().uuid(), messageId: z.string().uuid() }).strict();

@Injectable()
export class OutboundAudioTranscriptionWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboundAudioTranscriptionWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(private readonly repository: OutboundAudioTranscriptionRepository, private readonly transcription: AssistantAudioTranscriptionService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.processNext(); }, 1000);
    this.timer.unref();
    void this.processNext();
  }

  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private async processNext(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    let event: OutboundAudioTranscriptionQueueEvent | null = null;
    try {
      event = await this.repository.claimNext();
      if (!event) return;
      const payload = payloadSchema.safeParse(event.payload);
      if (!payload.success || payload.data.organizationId !== event.organizationId) {
        await this.repository.fail(event, 'OUTBOUND_AUDIO_TRANSCRIPTION_EVENT_INVALID', false);
        this.logger.error(JSON.stringify({
          event: 'outbound_audio_transcription',
          outcome: 'review_required',
          eventId: event.id,
          organizationId: event.organizationId,
          errorCode: 'OUTBOUND_AUDIO_TRANSCRIPTION_EVENT_INVALID',
        }));
        return;
      }
      const audio = await this.repository.loadAudio(event.organizationId, payload.data.conversationId, payload.data.messageId);
      if (!audio?.storageKey) {
        await this.repository.complete(event);
        this.logger.warn(JSON.stringify({
          event: 'outbound_audio_transcription',
          outcome: 'skipped',
          reason: 'audio_unavailable',
          eventId: event.id,
          organizationId: event.organizationId,
          conversationId: payload.data.conversationId,
          messageId: payload.data.messageId,
        }));
        return;
      }
      if (audio.transcriptText?.trim()) {
        await this.repository.complete(event);
        this.logger.log(JSON.stringify({
          event: 'outbound_audio_transcription',
          outcome: 'skipped',
          reason: 'transcript_already_present',
          eventId: event.id,
          organizationId: event.organizationId,
          conversationId: payload.data.conversationId,
          messageId: payload.data.messageId,
          attachmentId: audio.attachmentId,
        }));
        return;
      }
      const identifiers = {
        eventId: event.id,
        organizationId: event.organizationId,
        conversationId: payload.data.conversationId,
        messageId: payload.data.messageId,
        attachmentId: audio.attachmentId,
      };
      this.logger.log(JSON.stringify({
        event: 'outbound_audio_transcription',
        outcome: 'started',
        ...identifiers,
        attempt: event.attempts,
      }));
      const result = await this.transcription.transcribe({
        organizationId: event.organizationId,
        attachmentId: audio.attachmentId,
        storageKey: audio.storageKey,
        mimeType: audio.mimeType,
        fileName: audio.fileName,
      });
      await this.repository.completeWithTranscript(event, {
        organizationId: event.organizationId,
        conversationId: payload.data.conversationId,
        messageId: payload.data.messageId,
        transcriptText: result.text,
        durationSeconds: result.durationSeconds,
      });
      this.logger.log(JSON.stringify({
        event: 'outbound_audio_transcription',
        outcome: 'completed',
        ...identifiers,
        attempt: event.attempts,
        durationKnown: result.durationSeconds !== null,
        ...(result.durationSeconds === null ? {} : { durationMs: Math.round(result.durationSeconds * 1000) }),
        audioSizeBytes: result.audioSizeBytes,
        latencyMs: result.latencyMs,
      }));
    } catch (error) {
      if (!event) {
        this.logger.error(JSON.stringify({ event: 'outbound_audio_transcription', outcome: 'polling_failed', errorType: error instanceof Error ? error.name : 'UNKNOWN' }));
        return;
      }
      const code = error instanceof AssistantRuntimeModelError ? error.code : 'OUTBOUND_AUDIO_TRANSCRIPTION_FAILED';
      const retryable = error instanceof AssistantRuntimeModelError ? error.retryable : true;
      const reviewRequired = await this.repository.fail(event, code, retryable).catch(() => false);
      this.logger.error(JSON.stringify({
        event: 'outbound_audio_transcription',
        outcome: reviewRequired ? 'review_required' : 'retry_scheduled',
        eventId: event.id,
        organizationId: event.organizationId,
        attempt: event.attempts,
        errorCode: code,
        retryable,
      }));
    } finally {
      this.processing = false;
    }
  }
}
