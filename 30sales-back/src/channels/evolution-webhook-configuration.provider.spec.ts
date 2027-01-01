import { evolutionFetch } from '../common/evolution-http-client';
import { EvolutionWebhookConfigurationProvider } from './evolution-webhook-configuration.provider';
import { EVOLUTION_WEBHOOK_CONFIGURATION_STATUS } from './channels.constants';

jest.mock('../common/evolution-http-client', () => ({ evolutionFetch: jest.fn() }));

describe('EvolutionWebhookConfigurationProvider', () => {
  const provider = new EvolutionWebhookConfigurationProvider();
  const credentials = { provider: 'evolution' as const, baseUrl: 'https://8.8.8.8', apiKey: 'test-key', webhookSecret: 'test-secret' };
  const instanceName = 'sales-test';
  const channelId = 'channel-test';

  afterEach(() => {
    jest.mocked(evolutionFetch).mockReset();
    jest.restoreAllMocks();
  });

  it('sets the Evolution webhook and confirms URL, secret, modes, and the complete configured event list', async () => {
    const callbackUrl = `http://localhost:5173/api/v1/webhooks/evolution/${channelId}`;
    const configuredEvents = [
      'APPLICATION_STARTUP', 'CALL', 'CHATS_DELETE', 'CHATS_SET', 'CHATS_UPDATE', 'CHATS_UPSERT',
      'CONNECTION_UPDATE', 'CONTACTS_SET', 'CONTACTS_UPDATE', 'CONTACTS_UPSERT',
      'GROUP_PARTICIPANTS_UPDATE', 'GROUP_UPDATE', 'GROUPS_UPDATE', 'GROUPS_UPSERT', 'LABELS_ASSOCIATION', 'LABELS_EDIT',
      'LOGOUT_INSTANCE', 'MESSAGES_DELETE', 'MESSAGES_EDITED', 'MESSAGES_SET', 'MESSAGES_UPDATE', 'MESSAGES_UPSERT',
      'MESSAGING_HISTORY_SET', 'PRESENCE_UPDATE', 'QRCODE_UPDATED', 'REMOVE_INSTANCE', 'SEND_MESSAGE', 'SEND_MESSAGE_UPDATE', 'TYPEBOT_CHANGE_STATUS', 'TYPEBOT_START',
    ];
    const fetchMock = jest.mocked(evolutionFetch);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(Response.json({
        enabled: true,
        url: callbackUrl,
        webhookByEvents: false,
        webhookBase64: false,
        headers: { 'x-30sales-webhook-key': credentials.webhookSecret },
        events: configuredEvents,
      }));
    await expect(provider.configure(credentials, instanceName, channelId)).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [setUrl, setRequest] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(setUrl).toBe('https://8.8.8.8/webhook/set/sales-test');
    expect(JSON.parse(String(setRequest.body))).toEqual({ webhook: {
      enabled: true,
      url: callbackUrl,
      headers: { 'X-30Sales-Webhook-Key': credentials.webhookSecret },
      events: configuredEvents,
      byEvents: false,
      base64: false,
    } });
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://8.8.8.8/webhook/find/sales-test');
  });

  it('fails closed when Evolution accepts the write but does not retain the secret header', async () => {
    jest.mocked(evolutionFetch)
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ enabled: true, url: 'http://localhost:5173/api/v1/webhooks/evolution/channel-test', webhookByEvents: false, webhookBase64: false, headers: {}, events: [] }));

    await expect(provider.configure(credentials, instanceName, channelId)).rejects.toMatchObject({
      response: { code: 'EVOLUTION_WEBHOOK_NOT_CONFIRMED' },
    });
  });

  it('reports webhook drift when the saved callback no longer matches this channel', async () => {
    jest.mocked(evolutionFetch).mockResolvedValue(Response.json({
      enabled: true,
      url: 'https://old.example.com/webhook',
      webhookByEvents: false,
      webhookBase64: false,
      headers: { 'x-30sales-webhook-key': credentials.webhookSecret },
      events: [],
    }));

    await expect(provider.checkConfiguration(credentials, instanceName, channelId)).resolves.toBe(EVOLUTION_WEBHOOK_CONFIGURATION_STATUS.drifted);
  });

  it('reports a missing webhook separately from a provider outage', async () => {
    jest.mocked(evolutionFetch).mockResolvedValue(new Response(null, { status: 404 }));

    await expect(provider.checkConfiguration(credentials, instanceName, channelId)).resolves.toBe(EVOLUTION_WEBHOOK_CONFIGURATION_STATUS.notConfigured);
  });
});
