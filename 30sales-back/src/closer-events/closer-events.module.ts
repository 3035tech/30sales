import { Module } from '@nestjs/common';
import { CloserEventsController } from './closer-events.controller';
import { CloserQueueController } from './closer-queue.controller';
import { CloserQueueService } from './closer-queue.service';
import { CloserEventsRepository } from './closer-events.repository';
import { CloserEventsService } from './closer-events.service';
import { CloserSlaNotificationWorker } from './closer-sla-notification.worker';
import { INBOX_READ_SERVICE, LEADS_READ_SERVICE } from './closer-queue.contracts';
import { HandoffsModule } from '../handoffs/handoffs.module';
import { OpportunitiesModule } from '../opportunities/opportunities.module';
import { LeadsModule } from '../leads/leads.module';
import { LeadsService } from '../leads/leads.service';
import { InboxModule } from '../inbox/inbox.module';
import { InboxService } from '../inbox/inbox.service';

@Module({
  imports: [HandoffsModule, OpportunitiesModule, LeadsModule, InboxModule],
  controllers: [CloserEventsController, CloserQueueController],
  providers: [
    CloserEventsService,
    CloserEventsRepository,
    CloserSlaNotificationWorker,
    CloserQueueService,
    { provide: INBOX_READ_SERVICE, useExisting: InboxService },
    { provide: LEADS_READ_SERVICE, useExisting: LeadsService },
  ],
})
export class CloserEventsModule {}
