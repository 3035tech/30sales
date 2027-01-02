import type { ChannelCredentialsDto } from '../channels/channels.dto';
import type { SendConversationContactDto } from './inbox.dto';
import type { PreparedOutboundMedia } from './outbound-media';

export type ChannelMessagingProvider = 'evolution' | 'whatsapp_cloud_api';
export type ProviderSendResult = { deliveryState: 'accepted' | 'failed' | 'unknown'; externalMessageId: string | null; providerRejected?: boolean };
export type ProviderMutationResult = 'accepted' | 'failed' | 'unknown';
export type QuotedMessage = { externalMessageId: string; remoteJid: string | null; fromMe: boolean; participant: string | null; bodyText: string | null };
export type ContactMessageFields = Omit<SendConversationContactDto, 'idempotencyKey'>;
export type LocationMessageFields = { latitude: number; longitude: number; name?: string; address?: string };
export type MessagingAdapterContext = { providerChannelId: string; recipientPhone: string; credentials: ChannelCredentialsDto; organizationId?: string; channelId?: string; messageId?: string; correlationId?: string | null };
export type GroupParticipant = { readonly id: string; readonly phone: string | null; readonly name: string | null; readonly isAdmin: boolean };
export type GroupParticipantsResult = { readonly supported: boolean; readonly participants: GroupParticipant[] };
export type PollMessageFields = { title: string; options: string[]; selectableCount: number };
export type InteractiveButtonsFields = { kind: 'buttons'; bodyText: string; footer?: string; buttons: string[] };
export type InteractiveListSection = { title?: string; rows: { title: string; description?: string }[] };
export type InteractiveListFields = { kind: 'list'; bodyText: string; buttonText: string; footer?: string; sections: InteractiveListSection[] };
export type InteractiveMessageFields = InteractiveButtonsFields | InteractiveListFields;
export type ChannelMessagingCapabilities = {
  readonly directMessages: boolean;
  readonly groupReplies: boolean;
  readonly groupParticipants: boolean;
  readonly reactions: boolean;
  readonly quotedReplies: boolean;
  readonly media: boolean;
  readonly contactCards: boolean;
  readonly locationMessages: boolean;
  readonly stickerMessages: boolean;
  readonly polls?: boolean;
  readonly interactiveMessages?: boolean;
};

export interface ChannelMessagingAdapter {
  readonly provider: ChannelMessagingProvider;
  readonly capabilities: ChannelMessagingCapabilities;
  sendText(input: MessagingAdapterContext & { bodyText: string; targetMessage: QuotedMessage | null; mode: 'reply' | 'reaction' }): Promise<ProviderSendResult>;
  sendMedia(input: MessagingAdapterContext & { bodyText: string; media: PreparedOutboundMedia }): Promise<ProviderSendResult>;
  sendContact(input: MessagingAdapterContext & { contact: ContactMessageFields }): Promise<ProviderSendResult>;
  sendLocation?(input: MessagingAdapterContext & { location: LocationMessageFields }): Promise<ProviderSendResult>;
  sendSticker?(input: MessagingAdapterContext & { media: PreparedOutboundMedia }): Promise<ProviderSendResult>;
  editMessage?(input: MessagingAdapterContext & { targetMessage: QuotedMessage; bodyText: string }): Promise<ProviderMutationResult>;
  deleteMessageForEveryone?(input: MessagingAdapterContext & { targetMessage: QuotedMessage }): Promise<ProviderMutationResult>;
  sendPoll?(input: MessagingAdapterContext & { poll: PollMessageFields }): Promise<ProviderSendResult>;
  sendInteractive?(input: MessagingAdapterContext & { interactive: InteractiveMessageFields }): Promise<ProviderSendResult>;
  sendPresence?(input: MessagingAdapterContext & { state: 'composing' | 'paused' }): Promise<void>;
  sendReadReceipt?(input: { providerChannelId: string; externalConversationId: string; externalMessageId: string; credentials: ChannelCredentialsDto }): Promise<void>;
  listGroupParticipants(input: { providerChannelId: string; groupJid: string; credentials: ChannelCredentialsDto }): Promise<GroupParticipantsResult>;
}
