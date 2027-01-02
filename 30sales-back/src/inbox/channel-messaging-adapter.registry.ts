import { Injectable } from '@nestjs/common';
import type { ChannelCredentialsDto } from '../channels/channels.dto';
import { EvolutionMessagingAdapter } from './evolution-messaging.adapter';
import { MetaCloudMessagingAdapter } from './meta-cloud-messaging.adapter';
import type { ChannelMessagingAdapter, ChannelMessagingCapabilities, ChannelMessagingProvider, ContactMessageFields, InteractiveMessageFields, LocationMessageFields, PollMessageFields, GroupParticipantsResult, MessagingAdapterContext, ProviderMutationResult, ProviderSendResult, QuotedMessage } from './channel-messaging-adapter';
import type { PreparedOutboundMedia } from './outbound-media';

@Injectable()
export class ChannelMessagingAdapterRegistry {
  private readonly adapters: ReadonlyMap<ChannelMessagingProvider, ChannelMessagingAdapter>;

  constructor(evolution: EvolutionMessagingAdapter, metaCloud: MetaCloudMessagingAdapter) {
    this.adapters = new Map<ChannelMessagingProvider, ChannelMessagingAdapter>([[evolution.provider, evolution], [metaCloud.provider, metaCloud]]);
  }

  sendText(input: MessagingAdapterContext & { bodyText: string; targetMessage: QuotedMessage | null; mode: 'reply' | 'reaction' }): Promise<ProviderSendResult> {
    return this.adapter(input.credentials).sendText(input);
  }

  sendMedia(input: MessagingAdapterContext & { bodyText: string; media: PreparedOutboundMedia }): Promise<ProviderSendResult> {
    return this.adapter(input.credentials).sendMedia(input);
  }

  sendContact(input: MessagingAdapterContext & { contact: ContactMessageFields }): Promise<ProviderSendResult> {
    return this.adapter(input.credentials).sendContact(input);
  }

  sendLocation(input: MessagingAdapterContext & { location: LocationMessageFields }): Promise<ProviderSendResult | 'unsupported'> {
    const adapter = this.adapter(input.credentials);
    return adapter.sendLocation ? adapter.sendLocation(input) : Promise.resolve('unsupported');
  }

  sendSticker(input: MessagingAdapterContext & { media: PreparedOutboundMedia }): Promise<ProviderSendResult | 'unsupported'> {
    const adapter = this.adapter(input.credentials);
    return adapter.sendSticker ? adapter.sendSticker(input) : Promise.resolve('unsupported');
  }

  editMessage(input: MessagingAdapterContext & { targetMessage: QuotedMessage; bodyText: string }): Promise<ProviderMutationResult | 'unsupported'> {
    const adapter = this.adapter(input.credentials);
    return adapter.editMessage ? adapter.editMessage(input) : Promise.resolve('unsupported');
  }

  deleteMessageForEveryone(input: MessagingAdapterContext & { targetMessage: QuotedMessage }): Promise<ProviderMutationResult | 'unsupported'> {
    const adapter = this.adapter(input.credentials);
    return adapter.deleteMessageForEveryone ? adapter.deleteMessageForEveryone(input) : Promise.resolve('unsupported');
  }

  sendPoll(input: MessagingAdapterContext & { poll: PollMessageFields }): Promise<ProviderSendResult | 'unsupported'> {
    const adapter = this.adapter(input.credentials);
    return adapter.sendPoll ? adapter.sendPoll(input) : Promise.resolve('unsupported');
  }

  sendInteractive(input: MessagingAdapterContext & { interactive: InteractiveMessageFields }): Promise<ProviderSendResult | 'unsupported'> {
    const adapter = this.adapter(input.credentials);
    return adapter.sendInteractive ? adapter.sendInteractive(input) : Promise.resolve('unsupported');
  }

  sendPresence(input: MessagingAdapterContext & { state: 'composing' | 'paused' }): Promise<void> {
    const adapter = this.adapter(input.credentials);
    return adapter.sendPresence ? adapter.sendPresence(input) : Promise.resolve();
  }

  sendReadReceipt(input: { providerChannelId: string; externalConversationId: string; externalMessageId: string; credentials: ChannelCredentialsDto }): Promise<void> {
    const adapter = this.adapter(input.credentials);
    return adapter.sendReadReceipt ? adapter.sendReadReceipt(input) : Promise.resolve();
  }

  listGroupParticipants(input: { providerChannelId: string; groupJid: string; credentials: ChannelCredentialsDto }): Promise<GroupParticipantsResult> {
    return this.adapter(input.credentials).listGroupParticipants(input);
  }

  capabilities(provider: ChannelMessagingProvider): ChannelMessagingCapabilities {
    const adapter = this.adapters.get(provider);
    if (!adapter) throw new Error('Channel provider adapter is not registered.');
    return adapter.capabilities;
  }

  private adapter(credentials: ChannelCredentialsDto): ChannelMessagingAdapter {
    const adapter = this.adapters.get(credentials.provider);
    if (!adapter) throw new Error('Channel provider adapter is not registered.');
    return adapter;
  }
}
