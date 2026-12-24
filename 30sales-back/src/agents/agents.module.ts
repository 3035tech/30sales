import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { AttachmentsModule } from '../attachments/attachments.module';
import { InboxModule } from '../inbox/inbox.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FollowUpsModule } from '../follow-ups/follow-ups.module';
import { AgentsController, AssistantProfilesController } from './agents.controller';
import { AgentsRepository } from './agents.repository';
import { AgentsService } from './agents.service';
import { AssistantLanguageModelService } from './assistant-language-model.service';
import { AssistantRuntimeRepository } from './assistant-runtime.repository';
import { AssistantRuntimeWorker } from './assistant-runtime.worker';
import { AssistantAudioTranscriptionService } from './assistant-audio-transcription.service';
import { OutboundAudioTranscriptionRepository } from './outbound-audio-transcription.repository';
import { OutboundAudioTranscriptionWorker } from './outbound-audio-transcription.worker';
import { InboxReplyAssessmentWorker } from './inbox-reply-assessment.worker';
import { AssistantFollowUpDispatchRepository } from './assistant-follow-up-dispatch.repository';
import { AssistantFollowUpDispatchWorker } from './assistant-follow-up-dispatch.worker';
import { CloserWhatsAppAlertRepository } from './closer-whatsapp-alert.repository';
import { CloserWhatsAppAlertWorker } from './closer-whatsapp-alert.worker';

@Module({ imports: [ChannelsModule, AttachmentsModule, InboxModule, WebhooksModule, NotificationsModule, FollowUpsModule], controllers: [AgentsController, AssistantProfilesController], providers: [AgentsService, AgentsRepository, AssistantLanguageModelService, AssistantAudioTranscriptionService, AssistantRuntimeRepository, AssistantRuntimeWorker, OutboundAudioTranscriptionRepository, OutboundAudioTranscriptionWorker, InboxReplyAssessmentWorker, AssistantFollowUpDispatchRepository, AssistantFollowUpDispatchWorker, CloserWhatsAppAlertRepository, CloserWhatsAppAlertWorker] })
export class AgentsModule {}
