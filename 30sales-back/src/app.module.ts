import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { LeadsModule } from './leads/leads.module';
import { TenantAccessModule } from './common/tenant-access.module';
import { SessionModule } from './session/session.module';
import { HandoffsModule } from './handoffs/handoffs.module';
import { OpportunitiesModule } from './opportunities/opportunities.module';
import { InboxModule } from './inbox/inbox.module';
import { AuditModule } from './audit/audit.module';
import { ImportsModule } from './imports/imports.module';
import { ReportsModule } from './reports/reports.module';
import { AccountsModule } from './accounts/accounts.module';
import { ChannelsModule } from './channels/channels.module';
import { CloserEventsModule } from './closer-events/closer-events.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { AgentsModule } from './agents/agents.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PlatformModule } from './platform/platform.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { BusinessLinesModule } from './business-lines/business-lines.module';
import { LocationsModule } from './locations/locations.module';
import { GoogleCalendarModule } from './google-calendar/google-calendar.module';
import { FollowUpsModule } from './follow-ups/follow-ups.module';
@Module({ imports: [TenantAccessModule, LeadsModule, CampaignsModule, SessionModule, PlatformModule, BusinessLinesModule, LocationsModule, HandoffsModule, OpportunitiesModule, InboxModule, AuditModule, ImportsModule, ReportsModule, AccountsModule, ChannelsModule, WebhooksModule, CloserEventsModule, NotificationsModule, AgentsModule, GoogleCalendarModule, FollowUpsModule], controllers: [HealthController], providers: [] })
export class AppModule {}
