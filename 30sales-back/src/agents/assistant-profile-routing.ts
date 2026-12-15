import type { ChannelOperationMode } from '../channels/channels.dto';

type AssistantReplyProfileRoutingInput = {
  origin: string;
  operationMode: ChannelOperationMode;
  inboundAssistantProfileId: string | null;
  campaignReplyAssistantProfileId: string | null;
  outboundReplyAssistantProfileId: string | null;
  outboundAssistantProfileId?: string | null;
};

export function selectAssistantReplyProfileId(input: AssistantReplyProfileRoutingInput): string | null {
  if (input.origin !== 'campaign' && input.outboundAssistantProfileId && input.outboundReplyAssistantProfileId) {
    return input.outboundReplyAssistantProfileId;
  }
  if (input.operationMode === 'outbound') {
    return input.origin === 'campaign'
      ? input.campaignReplyAssistantProfileId ?? input.outboundReplyAssistantProfileId ?? input.inboundAssistantProfileId
      : input.outboundReplyAssistantProfileId ?? input.campaignReplyAssistantProfileId ?? input.inboundAssistantProfileId;
  }

  return input.origin === 'campaign'
    ? input.campaignReplyAssistantProfileId ?? input.inboundAssistantProfileId
    : input.inboundAssistantProfileId;
}
