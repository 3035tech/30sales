import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { ChannelsService } from '../channels/channels.service';
import { CHANNEL_HEALTH_STATUS } from '../channels/channels.dto';
import { ChannelMessagingAdapterRegistry } from '../inbox/channel-messaging-adapter.registry';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';
import { RandomProspectingRepository } from './random-prospecting.repository';

@Injectable()
export class RandomProspectingWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RandomProspectingWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(private readonly repository: RandomProspectingRepository, private readonly credentialResolver: ChannelCredentialResolverService, private readonly messagingAdapters: ChannelMessagingAdapterRegistry, private readonly channelsService: ChannelsService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.processNext(); }, 5000);
    this.timer.unref();
    void this.processNext();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async processNext(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    let item: Awaited<ReturnType<RandomProspectingRepository['prepareNext']>> = null;
    let providerCallStarted = false;
    try {
      await this.repository.enqueueNext();
      item = await this.repository.prepareNext();
      if (!item) return;
      const health = await this.channelsService.checkHealthForOrganization(item.organizationId, item.channelId, item.actorUserId, item.actorCanManageAllLines, null);
      const ready = item.provider === 'evolution' ? health?.status === CHANNEL_HEALTH_STATUS.connected : health?.status === CHANNEL_HEALTH_STATUS.reachable;
      if (!ready) {
        await this.repository.defer({ organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId });
        return;
      }
      const credentials = await this.credentialResolver.resolve(item.organizationId, item.channelId, item.credentials);
      const stillAuthorized = await this.repository.revalidateBeforeSend({ organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, actorUserId: item.actorUserId, channelId: item.channelId, leadId: item.leadId, conversationId: item.conversationId, recipientPhone: item.recipientPhone });
      if (!stillAuthorized) {
        await this.repository.finish({ ...item, deliveryState: 'failed', externalMessageId: null });
        return;
      }
      providerCallStarted = true;
      const result = await this.messagingAdapters.sendText({ providerChannelId: item.providerChannelId, recipientPhone: item.recipientPhone, bodyText: item.bodyText, credentials, targetMessage: null, mode: 'reply' });
      await this.repository.finish({ ...item, deliveryState: result.deliveryState, externalMessageId: result.externalMessageId });
    } catch (error) {
      if (item) {
        try { await this.repository.finish({ ...item, deliveryState: providerCallStarted ? 'unknown' : 'failed', externalMessageId: null }); }
        catch (persistenceError: unknown) { this.logger.error(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'delivery_state_persist_failed', organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId, providerCallStarted, ...safeErrorDiagnostics(persistenceError) })); }
      }
      this.logger.error(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'stopped_for_manual_review', ...(item ? { organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId, channelId: item.channelId } : {}), providerCallStarted, ...safeErrorDiagnostics(error) }));
    } finally {
      this.processing = false;
    }
  }
}
