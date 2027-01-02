import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { CHANNEL_PROVIDER } from '../channels/channels.constants';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';
import { EvolutionLabelsAdapter } from './evolution-labels.adapter';
import { InboxConversationTagSyncRepository } from './inbox-conversation-tag-sync.repository';
import { EVO_TAG_SYNC_MAX_ATTEMPTS } from './evolution-tag-sync.constants';

const BATCH_SIZE = 20;

@Injectable()
export class EvolutionTagSyncWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EvolutionTagSyncWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(
    private readonly repository: InboxConversationTagSyncRepository,
    private readonly credentialResolver: ChannelCredentialResolverService,
    private readonly evolutionLabels: EvolutionLabelsAdapter,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.run(); }, 30_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async run(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      await this.processAddEvents();
      await this.processRemoveEvents();
      await this.retryLegacyFailedSyncs();
    } catch (error: unknown) {
      this.logger.error(JSON.stringify({ event: 'evo_tag_sync_run_failed', ...safeErrorDiagnostics(error) }));
    } finally {
      this.processing = false;
    }
  }

  private async processAddEvents(): Promise<void> {
    for (let i = 0; i < BATCH_SIZE; i++) {
      const event = await this.repository.claimTagAddEvent();
      if (!event) break;
      const ctx = { event: 'evo_tag_add_sync', organizationId: event.organizationId, conversationId: event.conversationId, tagId: event.tagId, outboxId: event.id };
      try {
        const target = await this.repository.getTagAddSyncTarget(event.organizationId, event.conversationId, event.tagId);
        if (!target) {
          // Tag removed before we could sync — nothing to do
          await this.repository.markTagSyncPublished(event.id);
          this.logger.log(JSON.stringify({ ...ctx, outcome: 'skipped', reason: 'tag_link_gone' }));
          continue;
        }
        const credentials = await this.credentialResolver.resolve(event.organizationId, target.channelId, { ciphertext: target.ciphertext, iv: target.iv, authTag: target.authTag });
        if (credentials.provider !== CHANNEL_PROVIDER.evolution) {
          await this.repository.markTagSyncPublished(event.id);
          this.logger.log(JSON.stringify({ ...ctx, outcome: 'skipped', reason: 'not_evolution' }));
          continue;
        }
        const labels = await this.evolutionLabels.list(target.instanceName, credentials);
        const matched = labels.find((l) => l.name.trim().toLocaleLowerCase('en-US') === event.tagName.trim().toLocaleLowerCase('en-US'));
        if (!matched) {
          // Label doesn't exist in Evolution — mark published (no-op) rather than retry forever
          await this.repository.markTagSyncPublished(event.id);
          this.logger.warn(JSON.stringify({ ...ctx, outcome: 'skipped', reason: 'provider_label_not_found' }));
          continue;
        }
        await this.evolutionLabels.apply(target.instanceName, target.phone.replace(/\D/g, ''), matched.id, true, credentials);
        await this.repository.setEvolutionTagProviderState(event.organizationId, event.conversationId, event.tagId, 'provider_accepted', matched.id);
        await this.repository.markTagSyncPublished(event.id);
        this.logger.log(JSON.stringify({ ...ctx, outcome: 'completed' }));
      } catch (error: unknown) {
        this.logger.warn(JSON.stringify({ ...ctx, outcome: 'attempt_failed', attempts: event.attempts + 1, ...safeErrorDiagnostics(error) }));
        if (event.attempts + 1 >= EVO_TAG_SYNC_MAX_ATTEMPTS) {
          await this.repository.abandonTagSync(event.id, 'MAX_ATTEMPTS_EXCEEDED');
          await this.repository.setEvolutionTagProviderState(event.organizationId, event.conversationId, event.tagId, 'failed', null);
          this.logger.error(JSON.stringify({ ...ctx, outcome: 'abandoned' }));
        } else {
          await this.repository.scheduleTagSyncRetry(event.id, event.attempts + 1);
        }
      }
    }
  }

  private async processRemoveEvents(): Promise<void> {
    for (let i = 0; i < BATCH_SIZE; i++) {
      const event = await this.repository.claimTagRemoveEvent();
      if (!event) break;
      const ctx = { event: 'evo_tag_remove_sync', organizationId: event.organizationId, outboxId: event.id };
      try {
        const credentials = await this.credentialResolver.resolve(event.organizationId, event.sync.channelId, { ciphertext: event.sync.ciphertext, iv: event.sync.iv, authTag: event.sync.authTag });
        if (credentials.provider !== CHANNEL_PROVIDER.evolution) {
          await this.repository.markTagSyncPublished(event.id);
          continue;
        }
        await this.evolutionLabels.apply(event.sync.instanceName, event.sync.phone.replace(/\D/g, ''), event.sync.providerLabelId, false, credentials);
        await this.repository.markTagSyncPublished(event.id);
        this.logger.log(JSON.stringify({ ...ctx, outcome: 'completed' }));
      } catch (error: unknown) {
        this.logger.warn(JSON.stringify({ ...ctx, outcome: 'attempt_failed', attempts: event.attempts + 1, ...safeErrorDiagnostics(error) }));
        if (event.attempts + 1 >= EVO_TAG_SYNC_MAX_ATTEMPTS) {
          await this.repository.abandonTagSync(event.id, 'MAX_ATTEMPTS_EXCEEDED');
        } else {
          await this.repository.scheduleTagSyncRetry(event.id, event.attempts + 1);
        }
      }
    }
  }

  // Backward compat: retry tag-add items that were set to 'failed' before the outbox migration
  private async retryLegacyFailedSyncs(): Promise<void> {
    const failed = await this.repository.getFailedAddTagSyncs();
    for (const item of failed) {
      const ctx = { event: 'evo_tag_add_legacy_retry', organizationId: item.organizationId, conversationId: item.conversationId, tagId: item.tagId };
      try {
        const credentials = await this.credentialResolver.resolve(item.organizationId, item.channelId, { ciphertext: item.ciphertext, iv: item.iv, authTag: item.authTag });
        if (credentials.provider !== CHANNEL_PROVIDER.evolution) continue;
        const labels = await this.evolutionLabels.list(item.instanceName, credentials);
        const matched = labels.find((l) => l.name.trim().toLocaleLowerCase('en-US') === item.tagName.trim().toLocaleLowerCase('en-US'));
        if (!matched) { this.logger.warn(JSON.stringify({ ...ctx, outcome: 'skipped', reason: 'provider_label_not_found' })); continue; }
        await this.evolutionLabels.apply(item.instanceName, item.phone.replace(/\D/g, ''), matched.id, true, credentials);
        await this.repository.setEvolutionTagProviderState(item.organizationId, item.conversationId, item.tagId, 'provider_accepted', matched.id);
        this.logger.log(JSON.stringify({ ...ctx, outcome: 'recovered' }));
      } catch (error: unknown) {
        this.logger.warn(JSON.stringify({ ...ctx, outcome: 'retry_failed', ...safeErrorDiagnostics(error) }));
      }
    }
  }
}
