import { Module } from '@nestjs/common';
import { LeadsController } from './leads.controller';
import { LeadsRepository } from './leads.repository';
import { LeadsService } from './leads.service';
import { AssistantLanguageModelService } from '../agents/assistant-language-model.service';
import { CompanyNamePreparationService } from './company-name-preparation.service';
import { ChannelsModule } from '../channels/channels.module';
import { InboxModule } from '../inbox/inbox.module';
import { RandomProspectingRepository } from './random-prospecting.repository';
import { RandomProspectingWorker } from './random-prospecting.worker';
@Module({ imports: [ChannelsModule, InboxModule], controllers: [LeadsController], providers: [LeadsService, LeadsRepository, AssistantLanguageModelService, CompanyNamePreparationService, RandomProspectingRepository, RandomProspectingWorker], exports: [LeadsService, CompanyNamePreparationService] })
export class LeadsModule {}
