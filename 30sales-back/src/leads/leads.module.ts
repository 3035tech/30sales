import { Module } from '@nestjs/common';
import { LeadsController } from './leads.controller';
import { LeadsRepository } from './leads.repository';
import { LeadsService } from './leads.service';
import { AssistantLanguageModelService } from '../agents/assistant-language-model.service';
import { CompanyNamePreparationService } from './company-name-preparation.service';
@Module({ controllers: [LeadsController], providers: [LeadsService, LeadsRepository, AssistantLanguageModelService, CompanyNamePreparationService], exports: [LeadsService, CompanyNamePreparationService] })
export class LeadsModule {}
