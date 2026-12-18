import { Module } from '@nestjs/common';
import { InboxController } from './inbox.controller';
import { InboxRepository } from './inbox.repository';
import { InboxConversationRepository } from './inbox-conversation.repository';
import { InboxConversationAccessRepository } from './inbox-conversation-access.repository';
import { InboxConversationListRepository } from './inbox-conversation-list.repository';
import { InboxConversationControlRepository } from './inbox-conversation-control.repository';
import { InboxConversationContactRepository } from './inbox-conversation-contact.repository';
import { InboxConversationTagSyncRepository } from './inbox-conversation-tag-sync.repository';
import { InboxConversationMediaRepository } from './inbox-conversation-media.repository';
import { InboxConversationGroupRepository } from './inbox-conversation-group.repository';
import { InboxTagRepository } from './inbox-tag.repository';
import { InboxReplySnippetRepository } from './inbox-reply-snippet.repository';
import { InboxMessageRepository } from './inbox-message.repository';
import { InboxService } from './inbox.service';
import { ChannelsModule } from '../channels/channels.module';
import { ChannelMessagingAdapterRegistry } from './channel-messaging-adapter.registry';
import { EvolutionMessagingAdapter } from './evolution-messaging.adapter';
import { MetaCloudMessagingAdapter } from './meta-cloud-messaging.adapter';
import { InboxRealtimeService } from './inbox-realtime.service';
import { AttachmentsModule } from '../attachments/attachments.module';
import { EvolutionProfilePictureAdapter } from './evolution-profile-picture.adapter';
import { EvolutionLabelsAdapter } from './evolution-labels.adapter';
import { LinkPreviewService } from '../common/link-preview.service';
import { EvolutionTagSyncWorker } from './evolution-tag-sync.worker';
@Module({ imports: [ChannelsModule, AttachmentsModule], controllers: [InboxController], providers: [InboxService, InboxConversationRepository, InboxConversationAccessRepository, InboxConversationListRepository, InboxConversationControlRepository, InboxConversationContactRepository, InboxConversationTagSyncRepository, InboxConversationMediaRepository, InboxConversationGroupRepository, InboxTagRepository, InboxReplySnippetRepository, InboxMessageRepository, ChannelMessagingAdapterRegistry, EvolutionMessagingAdapter, MetaCloudMessagingAdapter, EvolutionProfilePictureAdapter, EvolutionLabelsAdapter, InboxRealtimeService, LinkPreviewService, EvolutionTagSyncWorker], exports: [ChannelMessagingAdapterRegistry, InboxRepository, InboxService, EvolutionLabelsAdapter] })
export class InboxModule {}
