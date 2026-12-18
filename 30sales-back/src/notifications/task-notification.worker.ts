import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { NotificationsRepository } from './notifications.repository';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';

@Injectable()
export class TaskNotificationWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskNotificationWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(private readonly repository: NotificationsRepository) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.processOverdueTasks(); }, 30_000);
    this.timer.unref();
    void this.processOverdueTasks();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async processOverdueTasks(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      try {
        await this.repository.processTaskReminderNotifications();
      } catch (error: unknown) {
        this.logger.error(JSON.stringify({ event: 'task_reminder_notification', outcome: 'polling_failed', ...safeErrorDiagnostics(error) }));
      }
      try {
        await this.repository.processOverdueTaskNotifications();
      } catch (error: unknown) {
        this.logger.error(JSON.stringify({ event: 'task_overdue_notification', outcome: 'polling_failed', ...safeErrorDiagnostics(error) }));
      }
      try {
        await this.repository.processOverdueConversationResponseNotifications();
      } catch (error: unknown) {
        this.logger.error(JSON.stringify({ event: 'response_sla_polling_failed', ...safeErrorDiagnostics(error) }));
      }
      try {
        await this.repository.processRiskAlertNotifications();
      } catch (error: unknown) {
        this.logger.error(JSON.stringify({ event: 'risk_alert_polling_failed', ...safeErrorDiagnostics(error) }));
      }
    } finally {
      this.processing = false;
    }
  }
}
