import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { env } from '../config/env';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { ChannelMessagingAdapterRegistry } from '../inbox/channel-messaging-adapter.registry';
import { AssistantLanguageModelService, AssistantRuntimeModelError } from './assistant-language-model.service';
import { AssistantCloserMonitorRecoveryError, AssistantRuntimeRepository } from './assistant-runtime.repository';
import { assistantInboundEventSchema, type AssistantQueueEventDto, type AssistantRuntimeContextDto, type AssistantRuntimeResponseDto } from './assistant-runtime.dto';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AssistantAudioTranscriptionService } from './assistant-audio-transcription.service';
import { ASSISTANT_IGNORED_MESSAGE_TYPES, ASSISTANT_RUN_OPERATIONS, ASSISTANT_RUNTIME_DIAGNOSTIC_ERROR_NAME_MAX_LENGTH, ASSISTANT_RUNTIME_DIAGNOSTIC_ERROR_NAME_PATTERN, ASSISTANT_RUNTIME_FAILURE_OUTCOMES, ASSISTANT_RUNTIME_LOG_EVENTS, ASSISTANT_RUNTIME_PROCESSING_STAGES, ASSISTANT_RUNTIME_UNKNOWN_DIAGNOSTIC_ERROR_TYPE, ASSISTANT_TRANSCRIPTION_MODEL, estimateAssistantTranscriptionCostUsd, type AssistantRuntimeProcessingStage } from './assistant-runtime.constants';
import { isWithinBusinessHours } from '../channels/channel-assistant-schedule';
import { NotificationsRepository } from '../notifications/notifications.repository';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';

function diagnosticErrorType(error: unknown): string {
  return error instanceof Error && ASSISTANT_RUNTIME_DIAGNOSTIC_ERROR_NAME_PATTERN.test(error.name) && error.name.length <= ASSISTANT_RUNTIME_DIAGNOSTIC_ERROR_NAME_MAX_LENGTH
    ? error.name
    : ASSISTANT_RUNTIME_UNKNOWN_DIAGNOSTIC_ERROR_TYPE;
}

function ensureReplyForActiveIntent(result: AssistantRuntimeResponseDto): AssistantRuntimeResponseDto {
  if (result.shouldReply || result.intent === 'not_interested' || result.intent === 'unclear') return result;
  return {
    ...result,
    shouldReply: true,
    replyText: 'Claro! Posso te ajudar com isso. O que você gostaria de saber?',
  };
}

const AFTER_HOURS_ASSISTANT_GUIDANCE = [
  'The regular service schedule is closed or a date-specific availability exception is active.',
  'Continue answering from the organization instructions when you can do so confidently.',
  'If a person needs to follow up or the customer asks for a person, say the team will respond during the next service period.',
  'Do not claim a teammate is available now or promise an exact response time unless the organization instructions explicitly provide one.',
].join(' ');

@Injectable()
export class AssistantRuntimeWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AssistantRuntimeWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(private readonly repository: AssistantRuntimeRepository, private readonly model: AssistantLanguageModelService, private readonly transcription: AssistantAudioTranscriptionService, private readonly credentialResolver: ChannelCredentialResolverService, private readonly messagingAdapters: ChannelMessagingAdapterRegistry, private readonly webhooks: WebhooksService, private readonly notifications: NotificationsRepository) {}

  onModuleInit(): void {
    if (!env.ANTHROPIC_API_KEY && !env.OPENAI_API_KEY) {
      this.logger.warn('Assistant runtime is disabled because no model or transcription API key is configured.');
      return;
    }
    this.timer = setInterval(() => { void this.processNext() }, 1000);
    this.timer.unref();
    void this.processNext();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async processNext(): Promise<void> {
    if (this.processing || (!env.ANTHROPIC_API_KEY && !env.OPENAI_API_KEY)) return;
    this.processing = true;
    let queueEvent: AssistantQueueEventDto | null = null;
    let assistantContext: AssistantRuntimeContextDto | null = null;
    let assistantResult: AssistantRuntimeResponseDto | null = null;
    let assistantRunId: string | null = null;
    let modelStartedAt: number | null = null;
    let assistantModelCompleted = false;
    let processingStage: AssistantRuntimeProcessingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.claimEvent;
    try {
      queueEvent = await this.repository.claimNextEvent();
      if (!queueEvent) return;
      processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.loadContext;
      const context = await this.repository.loadContext(queueEvent);
      if (!context) {
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeEvent;
        await this.repository.completeEvent(queueEvent);
        return;
      }
      assistantContext = context;
      const messageType = context.event.messageType.toLowerCase();
      const normalizedMessageType = messageType.replace(/message$/, '').replace(/[^a-z0-9]/g, '');
      if (ASSISTANT_IGNORED_MESSAGE_TYPES.some((ignoredType) => ignoredType === normalizedMessageType)) {
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeEvent;
        await this.repository.completeEvent(queueEvent);
        return;
      }
      if (messageType !== 'audio' && (!context.enabled || !context.systemPrompt.trim() || !context.assistantEligible || !env.ANTHROPIC_API_KEY)) {
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeEvent;
        await this.repository.completeEvent(queueEvent);
        return;
      }
      if (messageType === 'audio') {
        let transcriptionMetrics: { durationSeconds: number | null; audioSizeBytes: number; latencyMs: number } | null = null;
        if (!context.audioAttachment || ['pending', 'processing'].includes(context.audioAttachment.status)) {
          if (context.audioAttachment) {
            processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.deferEvent;
            await this.repository.deferEvent(queueEvent);
          } else {
            processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.escalateUnsupportedMessage;
            await this.repository.escalateUnsupportedMessage(queueEvent, context.event);
          }
          return;
        }
        if (context.audioAttachment.status !== 'available' || !context.audioAttachment.storageKey) {
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.escalateUnsupportedMessage;
          await this.repository.escalateUnsupportedMessage(queueEvent, context.event);
          return;
        }
        let transcript = context.audioTranscript;
        if (!transcript) {
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.startTranscriptionRun;
          assistantRunId = await this.repository.startAssistantRun({
            organizationId: context.event.organizationId,
            conversationId: context.event.conversationId,
            inboundMessageId: context.event.messageId,
            queueEventId: queueEvent.id,
            attempt: queueEvent.attempts,
            modelKey: ASSISTANT_TRANSCRIPTION_MODEL,
            operation: ASSISTANT_RUN_OPERATIONS.audioTranscription,
          });
          modelStartedAt = Date.now();
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.transcribeAudio;
          this.logger.log(JSON.stringify({
            event: 'inbound_audio_transcription',
            outcome: 'started',
            eventId: queueEvent.id,
            organizationId: context.event.organizationId,
            conversationId: context.event.conversationId,
            messageId: context.event.messageId,
            attachmentId: context.audioAttachment.id,
            attempt: queueEvent.attempts,
          }));
          const transcription = await this.transcription.transcribe({
            organizationId: context.event.organizationId,
            attachmentId: context.audioAttachment.id,
            storageKey: context.audioAttachment.storageKey,
            mimeType: context.audioAttachment.mimeType,
            fileName: context.audioAttachment.fileName,
          });
          transcript = transcription.text;
          transcriptionMetrics = transcription;
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeTranscriptionRun;
          await this.repository.completeAssistantTranscriptionRun({
            organizationId: context.event.organizationId,
            runId: assistantRunId,
            durationSeconds: transcription.durationSeconds,
            audioSizeBytes: transcription.audioSizeBytes,
            latencyMs: transcription.latencyMs,
            estimatedCostUsd: transcription.durationSeconds === null ? null : estimateAssistantTranscriptionCostUsd(transcription.durationSeconds),
          });
          assistantRunId = null;
          modelStartedAt = null;
        }
        if (!context.audioTranscript) {
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.saveTranscript;
          await this.repository.saveTranscript(context.event.organizationId, context.event.messageId, transcript);
          if (transcriptionMetrics) this.logger.log(JSON.stringify({
            event: 'inbound_audio_transcription',
            outcome: 'completed',
            eventId: queueEvent.id,
            organizationId: context.event.organizationId,
            conversationId: context.event.conversationId,
            messageId: context.event.messageId,
            attachmentId: context.audioAttachment.id,
            transcriptPersisted: true,
            durationKnown: transcriptionMetrics.durationSeconds !== null,
            ...(transcriptionMetrics.durationSeconds === null ? {} : { durationMs: Math.round(transcriptionMetrics.durationSeconds * 1000) }),
            audioSizeBytes: transcriptionMetrics.audioSizeBytes,
            latencyMs: transcriptionMetrics.latencyMs,
          }));
        }
        if (!context.transcribeAudio) {
          if (!context.enabled || !context.systemPrompt.trim() || !context.assistantEligible || !env.ANTHROPIC_API_KEY) {
            processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeEvent;
            await this.repository.completeEvent(queueEvent);
            return;
          }
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.escalateUnsupportedMessage;
          await this.repository.escalateUnsupportedMessage(queueEvent, context.event);
          return;
        }
        const audioContent = [context.event.bodyText, transcript].filter(Boolean).join('\n');
        const lastMessage = context.messages.at(-1);
        if (lastMessage?.role === 'user' && lastMessage.content.includes(transcript)) {
          if (context.event.bodyText && !lastMessage.content.includes(context.event.bodyText)) lastMessage.content = `${lastMessage.content}\n${context.event.bodyText}`;
        } else if (lastMessage?.role === 'user') lastMessage.content = [lastMessage.content, audioContent].filter(Boolean).join('\n');
        else context.messages.push({ role: 'user', content: audioContent });
      } else if (messageType !== 'text') {
        if ((messageType === 'contactmessage' || messageType === 'contactsarraymessage') && context.event.bodyText) {
          if (messageType === 'contactmessage') {
            await this.repository.processReferredContact(context.event).catch((err) => this.logger.error(JSON.stringify({ event: 'vcard_referral_processing', outcome: 'error', organizationId: context.event.organizationId, conversationId: context.event.conversationId, messageId: context.event.messageId, error: String(err) })));
          }
        } else {
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.escalateUnsupportedMessage;
          await this.repository.escalateUnsupportedMessage(queueEvent, context.event);
          return;
        }
      }
      if (messageType === 'text' && context.messages.at(-1)?.role !== 'user' && context.event.bodyText?.trim()) {
        context.messages.push({ role: 'user', content: context.event.bodyText.trim() });
        this.logger.warn(JSON.stringify({
          event: 'assistant_context_repaired',
          reason: 'latest_text_inbound_missing_from_history_tail',
          organizationId: context.event.organizationId,
          conversationId: context.event.conversationId,
          messageId: context.event.messageId,
        }));
      }
      if (messageType === 'audio' && (!context.enabled || !context.systemPrompt.trim() || !context.assistantEligible || !env.ANTHROPIC_API_KEY)) {
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeEvent;
        await this.repository.completeEvent(queueEvent);
        return;
      }
      if ((context.automationMode !== 'assistant' || context.ownerUserId)
        && !await this.repository.assumeConversationForAssistant(context.event)) {
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeEvent;
        await this.repository.completeEvent(queueEvent);
        return;
      }
      if (!context.recipientPhone) {
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeEvent;
        await this.repository.completeEvent(queueEvent);
        return;
      }
      if (context.messages.at(-1)?.role !== 'user') {
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.escalateUnsupportedMessage;
        await this.repository.escalateUnsupportedMessage(queueEvent, context.event);
        return;
      }
      const afterHours = context.hasScheduleException || !isWithinBusinessHours({ timeZone: context.timeZone, businessHours: context.businessHours });
      const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
      const configuredCallbackDays = context.profileSchedule
        ? [...weekdayNames.slice(1, 6), ...(context.profileSchedule.outreachAllowSaturday ? ['Saturday'] : []), ...(context.profileSchedule.outreachAllowSunday ? ['Sunday'] : [])].join(', ')
        : context.businessHours.map(({ dayOfWeek }) => weekdayNames[dayOfWeek]).join(', ');
      const followUpGuidance = [
        `The current instant is ${new Date().toISOString()}; interpret callback dates in ${context.timeZone}. A valid proposal needs an exact future local date and time encoded as ISO 8601 with its UTC offset.`,
        `Configured callback days: ${configuredCallbackDays || 'none'}. Saturday allowed=${context.profileSchedule?.outreachAllowSaturday ?? context.businessHours.some(({ dayOfWeek }) => dayOfWeek === 6)}; Sunday allowed=${context.profileSchedule?.outreachAllowSunday ?? context.businessHours.some(({ dayOfWeek }) => dayOfWeek === 0)}. Respect these flags; do not assume weekends are closed.`,
        context.profileSchedule?.outreachRespectHolidayCalendar ? 'The configured holiday calendar is respected; do not propose callback dates on holidays.' : '',
        `followUpAvailable=${context.followUpAvailable}. If false, do not promise or create a task; continue the conversation and say a teammate must arrange the callback if needed.`,
        context.followUpProposal ? `Pending callback proposal awaiting contact confirmation: title=${context.followUpProposal.title}; dueAt=${context.followUpProposal.dueAt}.` : 'There is no pending callback proposal.',
      ].join(' ');
      const systemPrompt = `${context.systemPrompt}${afterHours ? `\n\n${AFTER_HOURS_ASSISTANT_GUIDANCE}` : ''}\n\n${followUpGuidance}`;
      processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.startAssistantRun;
      assistantRunId = await this.repository.startAssistantRun({
        organizationId: context.event.organizationId,
        conversationId: context.event.conversationId,
        inboundMessageId: context.event.messageId,
        queueEventId: queueEvent.id,
        attempt: queueEvent.attempts,
        modelKey: context.model,
        promptHash: this.model.promptFingerprint(systemPrompt, true),
      });
      modelStartedAt = Date.now();
      processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.generateReply;
      const execution = await this.model.generateAutomatedReply({ model: context.model, systemPrompt, messages: context.messages });
      const result = ensureReplyForActiveIntent(execution.result);
      assistantResult = result;
      if (!execution.result.shouldReply && result.shouldReply) {
        this.logger.log(JSON.stringify({ event: 'assistant_reply_forced', outcome: 'continued', reason: 'active_intent', organizationId: context.event.organizationId, conversationId: context.event.conversationId, messageId: context.event.messageId, intent: result.intent }));
      }
      processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeAssistantRun;
      await this.repository.completeAssistantRun({
        organizationId: context.event.organizationId,
        runId: assistantRunId,
        intent: result.intent,
        usageInputTokens: execution.usageInputTokens,
        usageOutputTokens: execution.usageOutputTokens,
        latencyMs: execution.latencyMs,
        stopReason: execution.stopReason,
      });
      assistantModelCompleted = true;
      this.logger.log(JSON.stringify({ event: 'assistant_closer_monitor_decision', outcome: result.closerMonitor?.notify ? 'notify' : 'no_notify', organizationId: context.event.organizationId, conversationId: context.event.conversationId, messageId: context.event.messageId, intent: result.intent }));
      if (!result.shouldReply) {
        this.logger.log(JSON.stringify({ event: 'assistant_reply_suppressed', outcome: 'skipped', reason: 'model_decision', organizationId: context.event.organizationId, conversationId: context.event.conversationId, messageId: context.event.messageId, intent: result.intent }));
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeAssistantRunDelivery;
        await this.repository.completeAssistantRunDelivery({ organizationId: context.event.organizationId, runId: assistantRunId, outboundMessageId: null, deliveryState: null, skipped: true });
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeQueueEvent;
        await this.repository.completeEvent(queueEvent);
        return;
      }
      if (result.followUp.action === 'confirm' && context.followUpProposal) {
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.sendReplyConversationPreflight;
        const scheduled = await this.repository.scheduleConfirmedFollowUp({ context, result });
        if (!scheduled) {
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeAssistantRunDelivery;
          await this.repository.completeAssistantRunDelivery({ organizationId: context.event.organizationId, runId: assistantRunId, outboundMessageId: null, deliveryState: null, skipped: true });
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeQueueEvent;
          await this.repository.completeEvent(queueEvent);
          return;
        }
      }
      processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.sendReply;
      const delivery = await this.repository.sendIfStillAutomated({
        queueEventId: queueEvent.id,
        context,
        result,
        setProcessingStage: (stage) => { processingStage = stage; },
        send: async (channel) => {
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.resolveCredentials;
          const credentials = await this.credentialResolver.resolve(context.event.organizationId, channel.channelId, channel.credentials);
          processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.sendMessage;
          return this.messagingAdapters.sendText({ providerChannelId: channel.providerChannelId, recipientPhone: channel.recipientPhone, bodyText: result.replyText, credentials, targetMessage: null, mode: 'reply' });
        },
      });
      processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeAssistantRunDelivery;
      await this.repository.completeAssistantRunDelivery({
        organizationId: context.event.organizationId,
        runId: assistantRunId,
        outboundMessageId: delivery.skipped ? null : delivery.outboundMessageId,
        deliveryState: delivery.skipped ? null : delivery.deliveryState,
        skipped: delivery.skipped,
      });
      processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.completeQueueEvent;
      await this.repository.completeEvent(queueEvent);
    } catch (error) {
      if (!queueEvent) {
        this.logger.error(JSON.stringify({
          event: ASSISTANT_RUNTIME_LOG_EVENTS.failure,
          outcome: ASSISTANT_RUNTIME_FAILURE_OUTCOMES.pollingFailed,
          failureStage: processingStage,
          failureType: diagnosticErrorType(error),
          errorDiagnostics: safeErrorDiagnostics(error),
        }));
        return;
      }
      const failedEventId = queueEvent.id;
      const failedOrganizationId = queueEvent.organizationId;
      const code = error instanceof AssistantRuntimeModelError ? error.code : 'ASSISTANT_RUNTIME_PROCESSING_FAILED';
      const retryable = error instanceof AssistantRuntimeModelError ? error.retryable : true;
      try {
        const failureStage = processingStage;
        const providerMayHaveReceivedReply = new Set<string>([
          ASSISTANT_RUNTIME_PROCESSING_STAGES.sendMessage,
          ASSISTANT_RUNTIME_PROCESSING_STAGES.sendReplyPersistOutbound,
          ASSISTANT_RUNTIME_PROCESSING_STAGES.sendReplyQualificationUpdate,
          ASSISTANT_RUNTIME_PROCESSING_STAGES.sendReplyHandoffProcessing,
          ASSISTANT_RUNTIME_PROCESSING_STAGES.sendReplyNotificationProcessing,
          ASSISTANT_RUNTIME_PROCESSING_STAGES.sendReplyPublishEvent,
          ASSISTANT_RUNTIME_PROCESSING_STAGES.sendReplyCommitTransaction,
        ]).has(failureStage);
        const safeToRetry = retryable && !providerMayHaveReceivedReply;
        if (providerMayHaveReceivedReply && assistantContext && assistantResult) {
          try {
            const alertQueued = await this.repository.enqueueCloserMonitorAfterReplyFailure({ context: assistantContext, result: assistantResult });
            if (alertQueued) this.logger.warn(JSON.stringify({ event: 'assistant_closer_monitor_recovery', outcome: 'queued', eventId: queueEvent.id, organizationId: queueEvent.organizationId, conversationId: assistantContext.event.conversationId, messageId: assistantContext.event.messageId }));
          } catch (alertError) {
            this.logger.error(JSON.stringify({ event: 'assistant_closer_monitor_recovery', outcome: 'failed', eventId: queueEvent.id, organizationId: queueEvent.organizationId, conversationId: assistantContext.event.conversationId, messageId: assistantContext.event.messageId, ...(alertError instanceof AssistantCloserMonitorRecoveryError ? { recoveryStage: alertError.recoveryStage } : {}), errorDiagnostics: safeErrorDiagnostics(alertError) }));
          }
        }
        if (assistantRunId) await this.repository.failAssistantRun({
          organizationId: queueEvent.organizationId,
          runId: assistantRunId,
          errorCode: code,
          latencyMs: assistantModelCompleted || modelStartedAt === null ? null : Math.max(0, Date.now() - modelStartedAt),
          modelCompleted: assistantModelCompleted,
        });
        const terminal = !safeToRetry || queueEvent.attempts >= 5;
        if (terminal && error instanceof AssistantRuntimeModelError && ['ASSISTANT_MODEL_RESPONSE_INVALID', 'ASSISTANT_MODEL_REFUSED'].includes(error.code)) {
          const parsedEvent = assistantInboundEventSchema.safeParse(queueEvent.payload);
          const payload = parsedEvent.success && parsedEvent.data.organizationId === queueEvent.organizationId ? parsedEvent.data : null;
          if (payload) await this.webhooks.recordRuntimeInterpretationFailure({
            organizationId: payload.organizationId,
            channelId: payload.channelId,
            provider: payload.provider,
            externalConversationId: payload.externalConversationId,
            externalMessageId: payload.externalMessageId,
            reason: `Assistant could not interpret this message (${code}).`,
          });
        }
        processingStage = ASSISTANT_RUNTIME_PROCESSING_STAGES.retryEvent;
        const failed = await this.repository.retryOrFail(queueEvent, code, safeToRetry);
        const modelDiagnostics = error instanceof AssistantRuntimeModelError ? error.diagnostics : null;
        const transcriptionFailureStages: readonly string[] = [
          ASSISTANT_RUNTIME_PROCESSING_STAGES.transcribeAudio,
          ASSISTANT_RUNTIME_PROCESSING_STAGES.completeTranscriptionRun,
          ASSISTANT_RUNTIME_PROCESSING_STAGES.saveTranscript,
        ];
        if (transcriptionFailureStages.includes(failureStage)) {
          const parsedEvent = assistantInboundEventSchema.safeParse(queueEvent.payload);
          if (parsedEvent.success && parsedEvent.data.organizationId === queueEvent.organizationId) {
            this.logger.error(JSON.stringify({
              event: 'inbound_audio_transcription',
              outcome: failureStage === ASSISTANT_RUNTIME_PROCESSING_STAGES.transcribeAudio ? 'failed'
                : failureStage === ASSISTANT_RUNTIME_PROCESSING_STAGES.completeTranscriptionRun ? 'run_persistence_failed' : 'transcript_persistence_failed',
              eventId: queueEvent.id,
              organizationId: queueEvent.organizationId,
              conversationId: parsedEvent.data.conversationId,
              messageId: parsedEvent.data.messageId,
              errorCode: code,
              retryable: safeToRetry,
              outcomeAfterRetry: failed ? 'review_required' : 'retry_scheduled',
              ...(modelDiagnostics ?? {}),
            }));
          }
        }
        if (modelDiagnostics?.providerErrorCategory === 'quota' && modelDiagnostics.provider) {
          const parsedEvent = assistantInboundEventSchema.safeParse(queueEvent.payload);
          if (parsedEvent.success && parsedEvent.data.organizationId === queueEvent.organizationId) {
            await this.notifications.notifyAssistantProviderQuotaExhausted({ organizationId: queueEvent.organizationId, conversationId: parsedEvent.data.conversationId, provider: modelDiagnostics.provider }).catch(() => {
              this.logger.warn(JSON.stringify({ event: 'assistant_provider_quota_notification_failed', eventId: failedEventId, organizationId: failedOrganizationId, provider: modelDiagnostics.provider }));
            });
          }
        }
        this.logger.error(JSON.stringify({
          event: ASSISTANT_RUNTIME_LOG_EVENTS.failure,
          outcome: failed ? ASSISTANT_RUNTIME_FAILURE_OUTCOMES.reviewRequired : ASSISTANT_RUNTIME_FAILURE_OUTCOMES.retryScheduled,
          eventId: queueEvent.id,
          organizationId: queueEvent.organizationId,
          errorCode: code,
          retryable: safeToRetry,
          failureStage,
          failureType: diagnosticErrorType(error),
          assistantModelCompleted,
          errorDiagnostics: safeErrorDiagnostics(error),
          ...(modelDiagnostics ?? {}),
        }));
      } catch (retryError) {
        this.logger.error(JSON.stringify({
          event: ASSISTANT_RUNTIME_LOG_EVENTS.failure,
          outcome: ASSISTANT_RUNTIME_FAILURE_OUTCOMES.rescheduleFailed,
          eventId: queueEvent.id,
          organizationId: queueEvent.organizationId,
          failureStage: processingStage,
          failureType: diagnosticErrorType(retryError),
          errorDiagnostics: safeErrorDiagnostics(retryError),
        }));
      }
    } finally {
      this.processing = false;
    }
  }
}
