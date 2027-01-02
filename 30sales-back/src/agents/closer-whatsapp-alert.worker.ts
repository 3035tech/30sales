import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { env } from '../config/env';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { ChannelMessagingAdapterRegistry } from '../inbox/channel-messaging-adapter.registry';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';
import { CLOSER_WHATSAPP_ALERT_GROUP_JID, CLOSER_WHATSAPP_ALERT_ORGANIZATION_ID } from './closer-whatsapp-alert.constants';
import { CloserWhatsAppAlertRepository } from './closer-whatsapp-alert.repository';

const WORKER_INTERVAL_MS = 5_000;

@Injectable()
export class CloserWhatsAppAlertWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CloserWhatsAppAlertWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(private readonly repository: CloserWhatsAppAlertRepository, private readonly credentialResolver: ChannelCredentialResolverService, private readonly messagingAdapters: ChannelMessagingAdapterRegistry) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.processNext(); }, WORKER_INTERVAL_MS);
    this.timer.unref();
    void this.processNext();
  }

  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private async processNext(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (true) {
        const event = await this.repository.claimNextEvent();
        if (!event) break;
        if (event.organizationId !== CLOSER_WHATSAPP_ALERT_ORGANIZATION_ID) {
          await this.repository.fail(event, 'GROUP_NOT_CONFIGURED', true);
          continue;
        }
        let providerRequestStarted = false;
        try {
          const context = await this.repository.loadContext(event);
          if (!context) {
            await this.repository.fail(event, 'ALERT_CONTEXT_UNAVAILABLE', true);
            this.logger.warn(JSON.stringify({ event: 'closer_whatsapp_group_alert', outcome: 'failed', reason: 'context_unavailable', kind: event.kind, organizationId: event.organizationId, conversationId: event.conversationId }));
            continue;
          }
          const credentials = await this.credentialResolver.resolve(context.organizationId, context.channelId, { ciphertext: context.credentialsCiphertext, iv: context.credentialsIv, authTag: context.credentialsAuthTag });
          const bodyText = context.kind === 'monitor'
            ? [
              '🔥 LEAD QUENTE — MONITORAR',
              'Responsável: primeiro closer que assumir no Inbox',
              `Contato: ${context.contactName}`,
              `Empresa: ${context.accountName ?? 'Não informada'}`,
              `Telefone: ${context.contactPhone ?? 'Não informado'}`,
              `Sinal de interesse: ${context.reason}`,
              `Resumo: ${context.summary}`,
              `Próximo passo: ${context.nextStep}`,
              'A primeira pessoa do time que assumir a conversa no Inbox fica responsável por ela.',
              `Abrir conversa no 30Sales: ${env.FRONTEND_URL}/#/inbox?businessLineId=${encodeURIComponent(context.businessLineId)}&conversationId=${encodeURIComponent(context.conversationId)}`,
            ].join('\n')
            : [
              `🔥 LEAD PARA O ${context.closerName.toLocaleUpperCase('pt-BR')}`,
              `Contato: ${context.contactName}`,
              `Empresa: ${context.accountName ?? 'Não informada'}`,
              `Telefone: ${context.contactPhone ?? 'Não informado'}`,
              `Pedido: O lead ${context.eventType === 'human_requested' ? 'pediu atendimento humano' : 'solicitou encaminhamento ao closer'}.`,
              `Resumo: ${context.summary}`,
              `Abrir conversa no 30Sales: ${env.FRONTEND_URL}/#/inbox?businessLineId=${encodeURIComponent(context.businessLineId)}&conversationId=${encodeURIComponent(context.conversationId)}`,
            ].join('\n');
          providerRequestStarted = true;
          const delivery = await this.messagingAdapters.sendText({ providerChannelId: context.providerChannelId, recipientPhone: CLOSER_WHATSAPP_ALERT_GROUP_JID, bodyText, credentials, targetMessage: null, mode: 'reply', organizationId: context.organizationId, channelId: context.channelId, correlationId: event.id });
          if (delivery.deliveryState === 'accepted' && delivery.externalMessageId) {
            await this.repository.complete(event);
            this.logger.log(JSON.stringify({ event: 'closer_whatsapp_group_alert', outcome: 'sent', kind: event.kind, organizationId: event.organizationId, conversationId: event.conversationId, deliveryState: delivery.deliveryState }));
          } else {
            await this.repository.fail(event, delivery.deliveryState === 'unknown' ? 'PROVIDER_DELIVERY_UNKNOWN' : 'PROVIDER_REJECTED_ALERT', true);
            this.logger.warn(JSON.stringify({ event: 'closer_whatsapp_group_alert', outcome: delivery.deliveryState === 'unknown' ? 'delivery_unknown' : 'provider_rejected', kind: event.kind, organizationId: event.organizationId, conversationId: event.conversationId }));
          }
        } catch (error) {
          await this.repository.fail(event, providerRequestStarted ? 'PROVIDER_DELIVERY_UNKNOWN' : 'ALERT_SEND_FAILED', providerRequestStarted).catch(() => undefined);
          this.logger.error(JSON.stringify({ event: 'closer_whatsapp_group_alert', outcome: 'error', kind: event.kind, organizationId: event.organizationId, conversationId: event.conversationId, ...safeErrorDiagnostics(error) }));
        }
      }
    } finally { this.processing = false; }
  }
}
