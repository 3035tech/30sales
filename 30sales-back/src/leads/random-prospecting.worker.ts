import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { ChannelsService } from '../channels/channels.service';
import { CHANNEL_HEALTH_STATUS } from '../channels/channels.dto';
import { ChannelMessagingAdapterRegistry } from '../inbox/channel-messaging-adapter.registry';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';
import { RandomOutreachEnqueueResult, RandomProspectingRepository } from './random-prospecting.repository';
import { normalizeBrazilianPhone } from '../inbox/phone-utils';
import { EvolutionWhatsappNumberCheckProvider } from '../channels/evolution-whatsapp-number-check.provider';
import { CompanyNamePreparationService } from './company-name-preparation.service';

@Injectable()
export class RandomProspectingWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RandomProspectingWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;
  private readonly lastStatusLogAt = new Map<string, number>();
  private readonly lastErrorLogAt = new Map<string, number>();

  constructor(private readonly repository: RandomProspectingRepository, private readonly credentialResolver: ChannelCredentialResolverService, private readonly messagingAdapters: ChannelMessagingAdapterRegistry, private readonly channelsService: ChannelsService, private readonly whatsappNumberCheck: EvolutionWhatsappNumberCheckProvider, private readonly companyNamePreparation: CompanyNamePreparationService) {}

  onModuleInit(): void {
    this.logger.log(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'worker_started', pollIntervalMs: 5000 }));
    this.timer = setInterval(() => { void this.processNext(); }, 5000);
    this.timer.unref();
    void this.processNext();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.logger.log(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'worker_stopped' }));
  }

  private logEnqueueResult(result: RandomOutreachEnqueueResult): void {
    const detail = { event: 'sdr_random_outreach', ...result };
    if (result.outcome === 'scheduled') {
      this.logger.log(JSON.stringify(detail));
      return;
    }
    const key = `${result.outcome}:${result.organizationId ?? 'none'}:${result.assistantProfileId ?? 'none'}`;
    const now = Date.now();
    const previousLogAt = this.lastStatusLogAt.get(key) ?? 0;
    if (now - previousLogAt < 60_000) return;
    this.lastStatusLogAt.set(key, now);
    this.logger.log(JSON.stringify(detail));
  }

  private logNoDueEvent(organizationId?: string, assistantProfileId?: string): void {
    const key = `no_due_event:${organizationId ?? 'none'}:${assistantProfileId ?? 'none'}`;
    const now = Date.now();
    const previousLogAt = this.lastStatusLogAt.get(key) ?? 0;
    if (now - previousLogAt < 60_000) return;
    this.lastStatusLogAt.set(key, now);
    this.logger.log(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'no_due_event', ...(organizationId ? { organizationId } : {}), ...(assistantProfileId ? { assistantProfileId } : {}) }));
  }

  private logThrottledStatus(outcome: string, input: { organizationId: string; assistantProfileId: string; channelId: string; detail?: string }): void {
    const key = `${outcome}:${input.organizationId}:${input.assistantProfileId}:${input.channelId}`;
    const now = Date.now();
    const previousLogAt = this.lastStatusLogAt.get(key) ?? 0;
    if (now - previousLogAt < 60_000) return;
    this.lastStatusLogAt.set(key, now);
    this.logger.log(JSON.stringify({ event: 'sdr_random_outreach', outcome, organizationId: input.organizationId, assistantProfileId: input.assistantProfileId, channelId: input.channelId, ...(input.detail ? { detail: input.detail } : {}) }));
  }

  private async processNext(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    let item: Awaited<ReturnType<RandomProspectingRepository['prepareNext']>> = null;
    let providerCallStarted = false;
    let stage = 'enqueue';
    let enqueueResult: RandomOutreachEnqueueResult | null = null;
    try {
      enqueueResult = await this.repository.enqueueNext();
      this.logEnqueueResult(enqueueResult);
      stage = 'prepare';
      item = await this.repository.prepareNext();
      if (!item) {
        this.logNoDueEvent(enqueueResult.organizationId, enqueueResult.assistantProfileId);
        return;
      }
      stage = 'channel_health';
      const health = await this.channelsService.checkHealthForOrganization(item.organizationId, item.channelId, item.actorUserId, item.actorCanManageAllLines, null);
      const ready = item.provider === 'evolution' ? health?.status === CHANNEL_HEALTH_STATUS.connected : health?.status === CHANNEL_HEALTH_STATUS.reachable;
      if (!ready) {
        this.logThrottledStatus('channel_not_ready', { organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, channelId: item.channelId, detail: health?.status ?? 'unknown' });
        await this.repository.defer({ organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId });
        return;
      }
      stage = 'resolve_credentials';
      const credentials = await this.credentialResolver.resolve(item.organizationId, item.channelId, item.credentials);
      stage = 'revalidate';
      const stillAuthorized = await this.repository.revalidateBeforeSend({ organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, actorUserId: item.actorUserId, channelId: item.channelId, leadId: item.leadId, leadContactId: item.leadContactId, conversationId: item.conversationId, recipientPhone: item.recipientPhone, isReferral: item.isReferral });
      if (!stillAuthorized) {
        this.logThrottledStatus('preflight_revalidation_blocked', { organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, channelId: item.channelId });
        await this.repository.finish({ ...item, deliveryState: 'failed', externalMessageId: null });
        return;
      }
      stage = 'company_name_preparation';
      let finalCompanyName = item.companyName;
      try {
        const names = await this.companyNamePreparation.prepare([item.companyName]);
        finalCompanyName = names.get(item.companyName)?.trim() || item.companyName;
      } catch (error) {
        this.logger.warn(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'company_name_preparation_failed', organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId, channelId: item.channelId, conversationId: item.conversationId, messageId: item.messageId, ...safeErrorDiagnostics(error) }));
      }
      const preparedBodyText = finalCompanyName && finalCompanyName !== item.companyName ? item.bodyText.replaceAll(item.companyName, finalCompanyName) : item.bodyText;
      if (preparedBodyText !== item.bodyText) {
        const updated = await this.repository.updatePendingMessageBody({ organizationId: item.organizationId, conversationId: item.conversationId, messageId: item.messageId, bodyText: preparedBodyText });
        if (!updated) throw new Error('SDR_RANDOM_MESSAGE_PREPARATION_CONFLICT');
        item = { ...item, bodyText: preparedBodyText };
      }
      if (item.provider === 'evolution') {
        stage = 'whatsapp_number_check';
        const recipientPhone = normalizeBrazilianPhone(item.recipientPhone.replace(/\D/g, ''));
        if (credentials.provider !== 'evolution') throw new Error('CHANNEL_PROVIDER_CREDENTIALS_MISMATCH');
        const numberExists = await this.whatsappNumberCheck.check(item.providerChannelId, recipientPhone, credentials, { organizationId: item.organizationId, channelId: item.channelId, leadId: item.leadId, conversationId: item.conversationId, messageId: item.messageId });
        if (!numberExists) {
          this.logger.warn(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'recipient_not_on_whatsapp', organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId, channelId: item.channelId, conversationId: item.conversationId, messageId: item.messageId }));
          await this.repository.finish({ ...item, deliveryState: 'failed', externalMessageId: null, providerRejected: true });
          return;
        }
      }
      stage = 'provider_send';
      this.logger.log(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'provider_send_started', organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId, channelId: item.channelId, conversationId: item.conversationId, messageId: item.messageId }));
      providerCallStarted = true;
      const result = await this.messagingAdapters.sendText({ providerChannelId: item.providerChannelId, recipientPhone: normalizeBrazilianPhone(item.recipientPhone.replace(/\D/g, '')), bodyText: item.bodyText, credentials, targetMessage: null, mode: 'reply' });
      stage = 'persist_delivery';
      await this.repository.finish({ ...item, deliveryState: result.deliveryState, externalMessageId: result.externalMessageId, providerRejected: result.providerRejected ?? false });
      this.logger.log(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'provider_send_completed', deliveryState: result.deliveryState, organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId, channelId: item.channelId, conversationId: item.conversationId, messageId: item.messageId }));
    } catch (error) {
      if (item) {
        try { await this.repository.finish({ ...item, deliveryState: providerCallStarted ? 'unknown' : 'failed', externalMessageId: null }); }
        catch (persistenceError: unknown) { this.logger.error(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'delivery_state_persist_failed', organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId, providerCallStarted, ...safeErrorDiagnostics(persistenceError) })); }
      }
      const diagnostics = safeErrorDiagnostics(error);
      const errorKey = `${item?.organizationId ?? 'none'}:${item?.assistantProfileId ?? 'none'}:${stage}:${diagnostics.causeCode ?? diagnostics.errorCode ?? diagnostics.errorType}`;
      const now = Date.now();
      const previousErrorLogAt = this.lastErrorLogAt.get(errorKey) ?? 0;
      if (now - previousErrorLogAt >= 60_000) {
        this.lastErrorLogAt.set(errorKey, now);
        this.logger.error(JSON.stringify({ event: 'sdr_random_outreach', outcome: 'stopped_for_manual_review', stage, ...(item ? { organizationId: item.organizationId, assistantProfileId: item.assistantProfileId, leadId: item.leadId, channelId: item.channelId } : {}), providerCallStarted, ...diagnostics }));
      }
    } finally {
      this.processing = false;
    }
  }
}
