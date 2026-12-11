import { Module } from '@nestjs/common';
import { GoogleCalendarController } from './google-calendar.controller';
import { GoogleCalendarCryptoService } from './google-calendar-crypto.service';
import { GoogleCalendarRepository } from './google-calendar.repository';
import { GoogleCalendarService } from './google-calendar.service';
import { AuditModule } from '../audit/audit.module';
import { OpportunitiesModule } from '../opportunities/opportunities.module';

@Module({ imports: [AuditModule, OpportunitiesModule], controllers: [GoogleCalendarController], providers: [GoogleCalendarService, GoogleCalendarRepository, GoogleCalendarCryptoService] })
export class GoogleCalendarModule {}
