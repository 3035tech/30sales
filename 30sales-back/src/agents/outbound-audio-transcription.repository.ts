import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { database } from '../db';
import { messageAttachments, messages, outboxEvents } from '../db/schema';
import { OUTBOUND_AUDIO_TRANSCRIPTION_EVENT } from './outbound-audio-transcription.constants';

export type OutboundAudioTranscriptionQueueEvent = { id: string; organizationId: string; payload: unknown; attempts: number };

@Injectable()
export class OutboundAudioTranscriptionRepository {
  async claimNext(): Promise<OutboundAudioTranscriptionQueueEvent | null> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.select({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, payload: outboxEvents.payload, attempts: sql<number>`${outboxEvents.attempts}::int` })
        .from(outboxEvents).where(and(eq(outboxEvents.eventType, OUTBOUND_AUDIO_TRANSCRIPTION_EVENT), eq(outboxEvents.status, 'pending'), sql`${outboxEvents.availableAt} <= now()`))
        .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id)).for('update', { skipLocked: true }).limit(1);
      if (!event) return null;
      const [claimed] = await transaction.update(outboxEvents).set({ availableAt: sql`now() + interval '90 seconds'`, attempts: sql`${outboxEvents.attempts} + 1` })
        .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, 'pending')))
        .returning({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, payload: outboxEvents.payload, attempts: sql<number>`${outboxEvents.attempts}::int` });
      return claimed ?? null;
    });
  }

  async loadAudio(organizationId: string, conversationId: string, messageId: string) {
    const [audio] = await database.select({ attachmentId: messageAttachments.id, storageKey: messageAttachments.storageKey, mimeType: messageAttachments.mimeType, fileName: messageAttachments.fileName, transcriptText: messages.transcriptText })
      .from(messages).innerJoin(messageAttachments, and(eq(messageAttachments.messageId, messages.id), eq(messageAttachments.organizationId, messages.organizationId)))
      .where(and(eq(messages.id, messageId), eq(messages.organizationId, organizationId), eq(messages.conversationId, conversationId), eq(messages.direction, 'outbound'), eq(messages.isDeleted, false), eq(messageAttachments.mediaType, 'audio'), eq(messageAttachments.status, 'available'))).limit(1);
    return audio ?? null;
  }

  async completeWithTranscript(event: OutboundAudioTranscriptionQueueEvent, input: { organizationId: string; conversationId: string; messageId: string; transcriptText: string; durationSeconds: number | null }): Promise<void> {
    return database.transaction(async (transaction) => {
      if (input.durationSeconds !== null) {
        await transaction.update(messageAttachments).set({ audioDurationMs: Math.round(input.durationSeconds * 1000), updatedAt: new Date() })
          .where(and(eq(messageAttachments.organizationId, input.organizationId), eq(messageAttachments.messageId, input.messageId), eq(messageAttachments.mediaType, 'audio')));
      }
      const [updated] = await transaction.update(messages).set({ transcriptText: input.transcriptText })
        .where(and(eq(messages.id, input.messageId), eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId), eq(messages.direction, 'outbound'), eq(messages.isDeleted, false)))
        .returning({ id: messages.id, occurredAt: messages.occurredAt });
      await transaction.update(outboxEvents).set({ status: 'published', publishedAt: new Date(), lastErrorCode: null })
        .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, 'pending')));
      if (updated) await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId, occurredAt: updated.occurredAt.toISOString() })})`);
    });
  }

  async complete(event: OutboundAudioTranscriptionQueueEvent): Promise<void> {
    await database.update(outboxEvents).set({ status: 'published', publishedAt: new Date(), lastErrorCode: null })
      .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, 'pending')));
  }

  async fail(event: OutboundAudioTranscriptionQueueEvent, errorCode: string, retryable: boolean): Promise<boolean> {
    const terminal = !retryable || event.attempts >= 5;
    const delaySeconds = Math.min(300, event.attempts * event.attempts * 10);
    const [updated] = await database.update(outboxEvents).set({ status: terminal ? 'failed' : 'pending', availableAt: sql`now() + (${terminal ? 0 : delaySeconds} * interval '1 second')`, lastErrorCode: errorCode })
      .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, 'pending'))).returning({ id: outboxEvents.id });
    return terminal && Boolean(updated);
  }
}
