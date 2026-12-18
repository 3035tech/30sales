import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { CHANNEL_PROVIDER } from '../channels/channels.constants';
import { retryWithBackoff } from '../common/retry-with-backoff';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';
import { EvolutionLabelsAdapter } from './evolution-labels.adapter';
import { InboxConversationRepository } from './inbox-conversation.repository';

@Injectable()
export class EvolutionTagSyncWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EvolutionTagSyncWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(
    private readonly repository: InboxConversationRepository,
    private readonly credentialResolver: ChannelCredentialResolverService,
    private readonly evolutionLabels: EvolutionLabelsAdapter,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.retryFailedTagSyncs(); }, 5 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async retryFailedTagSyncs(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      const failed = await this.repository.getFailedAddTagSyncs();
      for (const item of failed) {
        const syncContext = { event: 'evolution_tag_add_retry', organizationId: item.organizationId, conversationId: item.conversationId, tagId: item.tagId };
        try {
          const credentials = await this.credentialResolver.resolve(item.organizationId, item.channelId, { ciphertext: item.ciphertext, iv: item.iv, authTag: item.authTag });
          if (credentials.provider !== CHANNEL_PROVIDER.evolution) continue;
          await retryWithBackoff(async () => {
            const labels = await this.evolutionLabels.list(item.instanceName, credentials);
            const matched = labels.find((l) => l.name.trim().toLocaleLowerCase('en-US') === item.tagName.trim().toLocaleLowerCase('en-US'));
            if (!matched) {
              this.logger.warn(JSON.stringify({ ...syncContext, outcome: 'skipped', reason: 'provider_label_not_found' }));
              return;
            }
            await this.evolutionLabels.apply(item.instanceName, item.phone.replace(/\D/g, ''), matched.id, true, credentials);
            await this.repository.setEvolutionTagProviderState(item.organizationId, item.conversationId, item.tagId, 'provider_accepted', matched.id);
            this.logger.log(JSON.stringify({ ...syncContext, outcome: 'recovered' }));
          }, 2, 2_000);
        } catch (error: unknown) {
          this.logger.warn(JSON.stringify({ ...syncContext, outcome: 'retry_failed', ...safeErrorDiagnostics(error) }));
        }
      }
    } catch (error: unknown) {
      this.logger.error(JSON.stringify({ event: 'evolution_tag_sync_retry_polling_failed', ...safeErrorDiagnostics(error) }));
    } finally {
      this.processing = false;
    }
  }
}
