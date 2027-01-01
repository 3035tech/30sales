import { evolutionFetch } from '../common/evolution-http-client';
import { EvolutionMessagingAdapter } from './evolution-messaging.adapter';

jest.mock('../common/evolution-http-client', () => ({ evolutionFetch: jest.fn() }));

describe('EvolutionMessagingAdapter message mutations', () => {
  const adapter = new EvolutionMessagingAdapter();
  const credentials = { provider: 'evolution' as const, baseUrl: 'https://8.8.8.8', apiKey: 'test-key', webhookSecret: 'test-webhook-secret' };
  const targetMessage = { externalMessageId: 'message-123', remoteJid: '5511999999999@s.whatsapp.net', fromMe: true, participant: null, bodyText: 'before' };

  afterEach(() => jest.mocked(evolutionFetch).mockReset());

  it('calls the documented edit endpoint with the provider message key', async () => {
    const fetchMock = jest.mocked(evolutionFetch);
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));

    await expect(adapter.editMessage({ providerChannelId: 'sales-instance', recipientPhone: '5511999999999', credentials, targetMessage, bodyText: 'after' })).resolves.toBe('accepted');

    const [url, request] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://8.8.8.8/chat/updateMessage/sales-instance');
    expect(request?.method).toBe('POST');
    expect(JSON.parse(String(request?.body))).toEqual({ number: '5511999999999', text: 'after', key: { remoteJid: targetMessage.remoteJid, fromMe: true, id: 'message-123', participant: '' } });
  });

  it('calls the documented delete-for-everyone endpoint and preserves ambiguous transport state', async () => {
    const fetchMock = jest.mocked(evolutionFetch);
    fetchMock.mockRejectedValue(new Error('timeout'));

    await expect(adapter.deleteMessageForEveryone({ providerChannelId: 'sales-instance', recipientPhone: '5511999999999', credentials, targetMessage })).resolves.toBe('unknown');

    const [url, request] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://8.8.8.8/chat/deleteMessageForEveryone/sales-instance');
    expect(request?.method).toBe('DELETE');
    expect(JSON.parse(String(request?.body))).toEqual({ remoteJid: targetMessage.remoteJid, fromMe: true, id: 'message-123', participant: '' });
  });
});
