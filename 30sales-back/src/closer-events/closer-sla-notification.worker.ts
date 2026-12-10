import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { CloserEventsRepository } from './closer-events.repository';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';

@Injectable()
export class CloserSlaNotificationWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CloserSlaNotificationWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(private readonly repository: CloserEventsRepository) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.processOverdue() }, 30_000);
    this.timer.unref();
    void this.processOverdue();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async processOverdue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      await this.repository.processOverdueSlaNotifications();
    } catch (error: unknown) {
      this.logger.error(JSON.stringify({ event: 'closer_sla_notification', outcome: 'polling_failed', ...safeErrorDiagnostics(error) }));
    } finally {
      this.processing = false;
    }
  }
}
