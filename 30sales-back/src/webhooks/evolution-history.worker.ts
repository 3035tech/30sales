import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { WebhooksRepository } from './webhooks.repository';
import { WebhooksService } from './webhooks.service';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';

@Injectable()
export class EvolutionHistoryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EvolutionHistoryWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(private readonly repository: WebhooksRepository, private readonly webhooks: WebhooksService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.processNext() }, 2_000);
    this.timer.unref();
    void this.processNext();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async processNext(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    let batch: Awaited<ReturnType<WebhooksRepository['claimEvolutionHistoryBatch']>> = null;
    try {
      batch = await this.repository.claimEvolutionHistoryBatch();
      if (!batch) return;
      try {
        await this.webhooks.processEvolutionHistoryBatch(batch);
        await this.repository.completeEvolutionHistoryBatch(batch);
      } catch (error) {
        const code = error instanceof Error && error.message === 'EVOLUTION_HISTORY_PAYLOAD_INVALID' ? error.message : 'EVOLUTION_HISTORY_BATCH_FAILED';
        await this.repository.failEvolutionHistoryBatch(batch, code);
        this.logger.error(JSON.stringify({ event: 'evolution_history', outcome: 'batch_failed', organizationId: batch.organizationId, batchId: batch.id, errorCode: code, ...safeErrorDiagnostics(error) }));
      }
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'evolution_history', outcome: batch ? 'batch_state_persist_failed' : 'polling_failed', ...(batch ? { organizationId: batch.organizationId, batchId: batch.id } : {}), ...safeErrorDiagnostics(error) }));
    } finally {
      this.processing = false;
    }
  }
}
