import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { ChannelMessagingAdapterRegistry } from '../inbox/channel-messaging-adapter.registry';
import { FollowUpMessageGeneratorService } from '../follow-ups/follow-up-message-generator.service';
import { AssistantFollowUpDispatchRepository } from './assistant-follow-up-dispatch.repository';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';

const WORKER_INTERVAL_MS = 30_000;

@Injectable()
export class AssistantFollowUpDispatchWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AssistantFollowUpDispatchWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(
    private readonly repository: AssistantFollowUpDispatchRepository,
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
        const event = await this.repository.claimNextEvent();
        if (!event) break;
        await this.dispatch(event);
      }
    } finally {
      this.processing = false;
    }
  }

  private async dispatch(event: NonNullable<Awaited<ReturnType<AssistantFollowUpDispatchRepository['claimNextEvent']>>>): Promise<void> {
    const { id: eventId, organizationId, payload } = event;
    try {
      const context = await this.repository.loadContext({ eventId, organizationId, taskId: payload.taskId, conversationId: payload.conversationId, taskTitle: payload.taskTitle });
      if (!context) {
        await this.repository.skipAndComplete({ eventId, organizationId, taskId: payload.taskId, reason: 'CONTEXT_UNAVAILABLE' });
        this.logger.log(JSON.stringify({ event: 'follow_up_dispatch', outcome: 'skipped', reason: 'context_unavailable', taskId: payload.taskId, organizationId }));
        return;
      }

      const bodyText = await this.messageGenerator.generate({
        contactFirstName: context.contactFirstName,
        contactName: context.contactName,
        accountName: context.accountName,
        recentMessages: context.recentMessages,
        followUpReason: context.taskTitle,
      });

      if (!bodyText) {
        await this.repository.failEvent({ eventId, organizationId, errorCode: 'GENERATION_FAILED', attempts: 1 });
        this.logger.warn(JSON.stringify({ event: 'follow_up_dispatch', outcome: 'generation_failed', taskId: payload.taskId, organizationId }));
        return;
      }

      const credentials = await this.credentialResolver.resolve(organizationId, context.channelId, {
        ciphertext: context.credentialsCiphertext,
        iv: context.credentialsIv,
        authTag: context.credentialsAuthTag,
      });

      const delivery = await this.messagingAdapters.sendText({
        providerChannelId: context.providerChannelId,
        recipientPhone: context.recipientPhone,
        bodyText,
        credentials,
        targetMessage: null,
        mode: 'reply',
      });

      await this.repository.persistAndComplete({ context, bodyText, deliveryState: delivery.deliveryState, externalMessageId: delivery.externalMessageId });
      this.logger.log(JSON.stringify({ event: 'follow_up_dispatch', outcome: 'sent', taskId: payload.taskId, organizationId, deliveryState: delivery.deliveryState }));
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'follow_up_dispatch', outcome: 'error', taskId: payload.taskId, organizationId, ...safeErrorDiagnostics(error) }));
      await this.repository.failEvent({ eventId, organizationId, errorCode: 'DISPATCH_ERROR', attempts: 2 }).catch(() => undefined);
    }
  }
}
