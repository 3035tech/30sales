import { Module } from '@nestjs/common';
import { CampaignsController } from './campaigns.controller';
import { CampaignsRepository } from './campaigns.repository';
import { CampaignHolidaysRepository } from './campaign-holidays.repository';
import { CampaignsService } from './campaigns.service';
import { ChannelsModule } from '../channels/channels.module';
import { InboxModule } from '../inbox/inbox.module';
import { CampaignOutreachWorker } from './campaign-outreach.worker';
import { AssistantLanguageModelService } from '../agents/assistant-language-model.service';
import { LeadsModule } from '../leads/leads.module';

@Module({
  imports: [ChannelsModule, InboxModule, LeadsModule],
  controllers: [CampaignsController],
  providers: [
    CampaignsService,
    CampaignsRepository,
    CampaignHolidaysRepository,
    CampaignOutreachWorker,
    AssistantLanguageModelService,
  ],
})
export class CampaignsModule {}
