import { Module } from '@nestjs/common';
import { FollowUpsController } from './follow-ups.controller';
import { FollowUpsRepository } from './follow-ups.repository';
import { FollowUpsService } from './follow-ups.service';
import { FollowUpWorker } from './follow-up.worker';
import { FollowUpMessageGeneratorService } from './follow-up-message-generator.service';
import { ChannelsModule } from '../channels/channels.module';
import { InboxModule } from '../inbox/inbox.module';

@Module({
  imports: [ChannelsModule, InboxModule],
  controllers: [FollowUpsController],
  providers: [FollowUpsService, FollowUpsRepository, FollowUpWorker, FollowUpMessageGeneratorService],
  exports: [FollowUpMessageGeneratorService],
})
export class FollowUpsModule {}
