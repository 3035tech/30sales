import type { ChannelOperationMode } from '../channels/channels.dto';

export function shouldAutoAssumeAssistantForPausedConversation(input: {
  origin: string;
  operationMode: ChannelOperationMode | null | undefined;
}): boolean {
  const inboundServiceConversation = input.origin === 'inbox'
    && (input.operationMode === 'inbound' || input.operationMode === 'hybrid');

  return inboundServiceConversation
    || input.origin === 'campaign'
    || (input.origin === 'prospecting' && input.operationMode !== 'inbound')
    || input.operationMode === 'outbound';
}
