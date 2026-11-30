import { EvolutionMessageStatusWebhookAdapter } from './message-status-webhook-adapters';

describe('EvolutionMessageStatusWebhookAdapter', () => {
  const adapter = new EvolutionMessageStatusWebhookAdapter();

  it('ignores read receipts for messages received by this device', () => {
    const status = adapter.normalize('channel-1', 'org-1', {
      key: { id: 'incoming-message', fromMe: false },
      update: { status: 4 },
    }, 'payload-hash');

    expect(status).toBeNull();
  });

  it('normalizes read receipts for messages sent by this device', () => {
    const status = adapter.normalize('channel-1', 'org-1', {
      keyId: 'outgoing-message',
      fromMe: true,
      status: 'READ',
    }, 'payload-hash');

    expect(status).toMatchObject({ externalMessageId: 'outgoing-message', deliveryState: 'read' });
  });
});
