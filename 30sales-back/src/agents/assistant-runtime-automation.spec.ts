import { shouldAutoAssumeAssistantForPausedConversation } from './assistant-runtime-automation';

describe('shouldAutoAssumeAssistantForPausedConversation', () => {
  it('automatically assumes direct inbound conversations on inbound-only channels', () => {
    expect(shouldAutoAssumeAssistantForPausedConversation({ origin: 'inbox', operationMode: 'inbound' })).toBe(true);
  });

  it('automatically assumes direct inbound conversations on hybrid channels', () => {
    expect(shouldAutoAssumeAssistantForPausedConversation({ origin: 'inbox', operationMode: 'hybrid' })).toBe(true);
  });

  it('preserves existing campaign and outbound conversation behavior', () => {
    expect(shouldAutoAssumeAssistantForPausedConversation({ origin: 'campaign', operationMode: 'inbound' })).toBe(true);
    expect(shouldAutoAssumeAssistantForPausedConversation({ origin: 'inbox', operationMode: 'outbound' })).toBe(true);
  });

  it('does not automatically assume prospecting conversations on inbound-only channels', () => {
    expect(shouldAutoAssumeAssistantForPausedConversation({ origin: 'prospecting', operationMode: 'inbound' })).toBe(false);
  });
});
