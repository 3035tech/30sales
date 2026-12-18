import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { ChannelMessagingAdapterRegistry } from '../inbox/channel-messaging-adapter.registry';
import { FollowUpsRepository } from './follow-ups.repository';
import { FollowUpMessageGeneratorService } from './follow-up-message-generator.service';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';

const WORKER_INTERVAL_MS = 30_000;
const RECENT_MESSAGES_LIMIT = 30;

@Injectable()
export class FollowUpWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FollowUpWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(
    private readonly repository: FollowUpsRepository,
    private readonly credentialResolver: ChannelCredentialResolverService,
    private readonly messagingAdapters: ChannelMessagingAdapterRegistry,
    private readonly messageGenerator: FollowUpMessageGeneratorService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.processNext(); }, WORKER_INTERVAL_MS);
    this.timer.unref();
    void this.processNext();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async processNext(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (true) {
        const step = await this.repository.prepareNextStep();
        if (!step) break;
        await this.executeStep(step);
      }
    } finally {
      this.processing = false;
    }
  }

  private async executeStep(step: NonNullable<Awaited<ReturnType<FollowUpsRepository['prepareNextStep']>>>): Promise<void> {
    try {
      if (step.conversationId && step.lastSentAt) {
        const hasReply = await this.repository.hasInboundReplySince(step.conversationId, step.organizationId, step.lastSentAt);
        if (hasReply) {
          await this.repository.pauseEnrollment(step.enrollmentId, step.organizationId);
          this.logger.log(JSON.stringify({ event: 'follow_up_step', outcome: 'paused_on_reply', enrollmentId: step.enrollmentId, organizationId: step.organizationId }));
          return;
        }
      }

      const sentAt = new Date();

      if (step.stepAction === 'message') {
        if (!step.channelId || !step.channelProviderChannelId || !step.contactPhone || !step.channelCredentialsCiphertext || !step.channelCredentialsIv || !step.channelCredentialsAuthTag) {
          this.logger.warn(JSON.stringify({ event: 'follow_up_step', outcome: 'stopped_missing_channel_or_phone', enrollmentId: step.enrollmentId }));
          await this.repository.stopEnrollment(step.organizationId, step.enrollmentId);
          return;
        }

        const recentMessages = step.conversationId
          ? await this.repository.getRecentMessages(step.conversationId, step.organizationId, RECENT_MESSAGES_LIMIT)
          : [];

        const contactFirstName = step.contactName?.split(' ')[0] ?? step.contactName ?? '';
        const generatedText = await this.messageGenerator.generate({
          contactFirstName,
          contactName: step.contactName,
          accountName: step.accountName,
          recentMessages,
        });

        if (!generatedText) {
          this.logger.warn(JSON.stringify({ event: 'follow_up_step', outcome: 'stopped_no_ai_message', enrollmentId: step.enrollmentId }));
          await this.repository.stopEnrollment(step.organizationId, step.enrollmentId);
          return;
        }

        const credentials = await this.credentialResolver.resolve(step.organizationId, step.channelId, {
          ciphertext: step.channelCredentialsCiphertext,
          iv: step.channelCredentialsIv,
          authTag: step.channelCredentialsAuthTag,
        });
        await this.messagingAdapters.sendText({
          providerChannelId: step.channelProviderChannelId,
          recipientPhone: step.contactPhone,
          bodyText: generatedText,
          credentials,
          targetMessage: null,
          mode: 'reply',
        });
      } else if (step.stepAction === 'task') {
        await this.repository.createTaskForStep({
          organizationId: step.organizationId,
          leadId: step.leadId,
          enrolledByUserId: step.enrolledByUserId,
          taskTitle: step.stepTaskTitle!,
          taskType: step.stepTaskType,
        });
      }

      await this.repository.advanceEnrollment(step.enrollmentId, step.organizationId, step.currentStep, sentAt);
      this.logger.log(JSON.stringify({ event: 'follow_up_step', outcome: 'executed', enrollmentId: step.enrollmentId, organizationId: step.organizationId, action: step.stepAction }));
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'follow_up_step', outcome: 'failed', enrollmentId: step.enrollmentId, organizationId: step.organizationId, ...safeErrorDiagnostics(error) }));
      try { await this.repository.stopEnrollment(step.organizationId, step.enrollmentId); } catch { /* ignore */ }
    }
  }
}
