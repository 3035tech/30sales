import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { NotificationsRepository } from './notifications.repository';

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
      } catch (error) {
        this.logger.error(`Task reminder polling failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      try {
        await this.repository.processOverdueTaskNotifications();
      } catch (error) {
        this.logger.error(`Overdue task notification polling failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      try {
        await this.repository.processOverdueConversationResponseNotifications();
      } catch (error) {
        this.logger.error(JSON.stringify({ event: 'response_sla_polling_failed', errorType: error instanceof Error ? error.name.slice(0, 80) : 'UnknownError', errorMessage: error instanceof Error ? error.message.slice(0, 240) : 'Unknown error', errorStack: error instanceof Error ? error.stack?.slice(0, 3000) : undefined }));
      }
    } finally {
      this.processing = false;
    }
  }
}
