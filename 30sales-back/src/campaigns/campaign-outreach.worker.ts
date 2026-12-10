import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { ChannelsService } from '../channels/channels.service';
import { CHANNEL_HEALTH_STATUS } from '../channels/channels.dto';
import { ChannelMessagingAdapterRegistry } from '../inbox/channel-messaging-adapter.registry';
import { CampaignsRepository } from './campaigns.repository';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';

@Injectable()
export class CampaignOutreachWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CampaignOutreachWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(private readonly repository: CampaignsRepository, private readonly credentialResolver: ChannelCredentialResolverService, private readonly messagingAdapters: ChannelMessagingAdapterRegistry, private readonly channelsService: ChannelsService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.processNext() }, 1000);
    this.timer.unref();
    void this.processNext();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async processNext(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    let outreach: Awaited<ReturnType<CampaignsRepository['prepareNextOutreach']>> = null;
    let providerCallStarted = false;
    try {
      outreach = await this.repository.prepareNextOutreach();
      if (!outreach) return;
      const health = await this.channelsService.checkHealthForOrganization(outreach.organizationId, outreach.channelId, outreach.actorUserId, outreach.actorCanManageAllLines, null);
      const providerReady = outreach.provider === 'evolution' ? health?.status === CHANNEL_HEALTH_STATUS.connected : health?.status === CHANNEL_HEALTH_STATUS.reachable;
      if (!providerReady) {
        await this.repository.deferOutreach({ organizationId: outreach.organizationId, campaignDraftId: outreach.campaignDraftId, leadId: outreach.leadId });
        this.logger.warn(`Campaign outreach deferred because channel ${outreach.channelId} is not ready.`);
        return;
      }
      const credentials = await this.credentialResolver.resolve(outreach.organizationId, outreach.channelId, outreach.credentials);
      const authorization = await this.repository.revalidateOutreachBeforeSend({ organizationId: outreach.organizationId, actorUserId: outreach.actorUserId, channelId: outreach.channelId, leadId: outreach.leadId, campaignDraftId: outreach.campaignDraftId, recipientPhone: outreach.recipientPhone });
      if (authorization === 'deferred') return;
      if (authorization === 'blocked') {
        await this.repository.finishOutreach({ ...outreach, deliveryState: 'failed', externalMessageId: null });
        return;
      }
      providerCallStarted = true;
      const result = await this.messagingAdapters.sendText({ providerChannelId: outreach.providerChannelId, recipientPhone: outreach.recipientPhone, bodyText: outreach.bodyText, credentials, targetMessage: null, mode: 'reply' });
      await this.repository.finishOutreach({ ...outreach, deliveryState: result.deliveryState, externalMessageId: result.externalMessageId });
    } catch (error) {
      if (outreach) {
        try { await this.repository.finishOutreach({ ...outreach, deliveryState: providerCallStarted ? 'unknown' : 'failed', externalMessageId: null }); }
        catch (persistenceError: unknown) { this.logger.error(JSON.stringify({ event: 'campaign_outreach', outcome: 'delivery_state_persist_failed', organizationId: outreach.organizationId, campaignDraftId: outreach.campaignDraftId, leadId: outreach.leadId, providerCallStarted, ...safeErrorDiagnostics(persistenceError) })); }
      }
      this.logger.error(JSON.stringify({ event: 'campaign_outreach', outcome: 'stopped_for_manual_review', ...(outreach ? { organizationId: outreach.organizationId, campaignDraftId: outreach.campaignDraftId, leadId: outreach.leadId, channelId: outreach.channelId } : {}), providerCallStarted, ...safeErrorDiagnostics(error) }));
    } finally {
      this.processing = false;
    }
  }
}
