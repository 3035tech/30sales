# Handoff: SDR de prospecção aleatória

Atualizado em 16/12/2026. Este documento reúne o estado funcional e técnico do SDR aleatório para revisão independente. O código e este handoff devem ser lidos junto com `docs/CONTEXTO_SESSAO_30SALES.md` e as regras de `AGENTS.md`.

## Objetivo do fluxo

Ao ativar um perfil outbound do tipo `first_contact` no modo `random`, o sistema deve começar a abordar leads elegíveis sem depender de campanha. O worker distribui os envios ao longo da janela configurada, respeita o limite diário do perfil e do canal, dias permitidos/feriados, canal ativo, acesso do responsável, consentimento de contato e bloqueios/opt-out.

Não se cria conversa de Inbox só por ativar o perfil ou reservar o lead. A conversa e a mensagem outbound são criadas quando a reserva vence e o worker prepara o envio, imediatamente antes da chamada ao provider. Portanto, ausência de conversa pode significar que não houve lead elegível, que o horário reservado ainda não chegou, ou que o preflight bloqueou/deferiu o envio.

## Implementação principal

- `30sales-back/src/leads/random-prospecting.worker.ts`: inicia com o módulo Nest, chama `processNext()` imediatamente e repete a cada 5 segundos. Coordena enqueue, preflight, saúde do canal, credenciais, revalidação e envio.
- `30sales-back/src/leads/random-prospecting.repository.ts`: seleciona/reserva lead, grava outbox, prepara conversa/mensagem, revalida antes do envio e persiste o resultado.
- `30sales-back/src/leads/leads.module.ts`: registra worker/repository no módulo de leads.
- `30sales-back/src/agents/agents.dto.ts` e `30sales-back/src/db/schema.ts`: defaults do perfil incluem janela `09:00–17:00`, fuso `America/Sao_Paulo`, limite de 60 por dia e sábado/domingo desabilitados. A configuração salva no perfil é a fonte operacional.

### Etapas e gates do worker

1. Busca um perfil habilitado, outbound, `first_contact`, modo `random`, com ao menos uma variante de mensagem e responsável atualizado.
2. Busca canal ativo na mesma organização/linha ligado ao perfil, sem modo somente inbound.
3. Revalida papel do responsável e associação à linha, salvo papéis de gestão.
4. Calcula data/hora local usando `Intl.DateTimeFormat` com o fuso do perfil. Respeita janela, dias da semana, feriados nacionais brasileiros e datas sem envio da organização.
5. Conta envios em andamento/concluídos do perfil, reservas pendentes e mensagens contabilizadas do canal. Não reserva se qualquer limite diário estiver esgotado.
6. Escolhe aleatoriamente um lead `ready` com contato primário aprovado, telefone válido, sem conversa ativa/bloqueio/opt-out e sem conversa anterior de prospecção.
7. Reserva evento `sdr.random_first_contact_requested` na outbox para um horário distribuído pela janela; marca lead como `queued`.
8. Quando `availableAt <= now()`, revalida perfil, canal, lead, responsável, janela, cotas, feriados e bloqueio. A saúde do canal também é conferida no worker.
9. Cria conversa `origin='prospecting'` e mensagem outbound `deliveryState='requested'`; só então chama Evolution/WhatsApp Cloud pelo adapter.
10. Com aceite do provider, grava entrega e muda o lead para `contacting`. Falha definitiva volta o lead para `ready`; resultado ambíguo fica para revisão manual.

O horário do host não é usado para interpretar a janela comercial: `localParts()` recebe o fuso do perfil. O logger padrão do Nest pode, porém, exibir timestamps em UTC. Por exemplo, `18:55 UTC` é aproximadamente `15:55` em São Paulo. Não mudar o relógio do host para tentar corrigir o envio; se necessário, explicitar UTC/fuso na apresentação dos logs.

## Incidente SQL e commits enviados

- Logs originais do worker mostraram `causeCode=42601`, antes de qualquer chamada ao provider.
- Commit `d8e5777` trocou a composição aninhada da chave idempotente por `concat(...)` e adicionou `stage` ao log de erro. Build passou e foi enviado a `origin/main`.
- O log seguinte mostrou `stage="enqueue"`, `causeCode=42P18`: parâmetro SQL com tipo indeterminado. Isso apontou para a nova composição com `concat`.
- Commit `1a7e716` acrescentou casts explícitos `::text` aos argumentos da concatenação. Build passou e foi enviado a `origin/main`.
- Ainda não há log de produção posterior que confirme o fim dos erros SQL ou uma mensagem enviada. Build confirma compilação, não execução da consulta em PostgreSQL de produção.

## Instrumentação adicionada nesta fatia

Alterações atuais em `random-prospecting.repository.ts` e `random-prospecting.worker.ts` fazem o worker emitir eventos estruturados sem telefone, nome de lead, texto de mensagem ou credenciais:

- `worker_started` / `worker_stopped`;
- resultado de enqueue, incluindo razões para não agendar: perfil/canal/responsável/acesso indisponível, fora da janela, limite diário, ausência de lead elegível, telefone inválido, template vazio ou conflito de reserva;
- `scheduled` com IDs internos de organização/perfil/canal/lead, data/hora local e `availableAt` UTC, mais contadores de cota;
- `no_due_event` quando ainda não há reserva vencida;
- `channel_not_ready` e `preflight_revalidation_blocked`;
- `provider_send_started` e `provider_send_completed`, com estado de entrega e IDs internos;
- falhas existentes com `stage` e códigos seguros.

Para reduzir ruído, estados repetidos sem ação são limitados a um evento por minuto por resultado/escopo. Uma reserva criada é registrada imediatamente. Erros repetidos são limitados a um por minuto por organização/perfil/estágio/código. Os IDs internos permitem correlacionar o fluxo nos logs, mas nenhum dado de contato ou conteúdo é incluído.

## Estado de verificação desta fatia

### Seleção de lead e contato — 16/12/2026

- A seleção usa uma subconsulta lateral Drizzle para encontrar, em cada lead `ready`, o primeiro contato aprovado com telefone válido (8–15 dígitos, sem zero inicial), priorizando o contato primário e depois os mais antigos. A consulta externa escolhe aleatoriamente entre leads que têm esse destinatário e que não possuem reserva anterior, conversa ativa/bloqueada ou conversa de prospecção.
- Isso permite usar um contato secundário aprovado quando o primário não está apto. O ID do contato escolhido e seu telefone seguem no payload da outbox; `prepareNext` e a revalidação imediatamente antes do provider verificam esse mesmo contato, lead, tenant, aprovação e telefone. A validação não troca silenciosamente o destinatário entre reserva e envio.
- Build Nest passou e `git diff --check` passou. Não foram executados testes automatizados, nem chamada ao provider, deploy ou push nesta alteração.

- `npm run build` em `30sales-back`: passou.
- `git diff --check`: passou após as alterações de código e deste documento.
- Testes automatizados não foram executados. Não houve acesso ao banco de produção, chamada real à Evolution/WhatsApp, deploy ou verificação de mensagem entregue.
- A instrumentação e este documento estão no workspace para revisão; conferir o histórico Git para identificar o commit que os contém.

## Roteiro recomendado para a revisão independente

1. Revisar casts e SQL gerado da consulta de candidatos, incluindo execução real contra PostgreSQL com schema compatível; confirmar que `42601` e `42P18` foram eliminados.
2. Verificar concorrência/idempotência: locks em perfil/lead/outbox, restrição unique da idempotency key, transições `ready → queued → contacting` e tratamento de falha/resultado ambíguo.
3. Confirmar que todas as contagens de quota refletem a semântica desejada e que reservas futuras não excedem limite diário por perfil/canal.
4. Validar horários de janela e datas em dias úteis, finais de semana, feriados e transições de fuso; timestamps de logs devem declarar claramente o fuso.
5. Validar todos os gates de tenant, associação de linha, papel, canal, contato aprovado, bloqueio e opt-out antes de qualquer envio externo.
6. Em ambiente de homologação com provider controlado, seguir uma tentativa por `organizationId`, `assistantProfileId`, `leadId`, `conversationId` e `messageId`; confirmar que a conversa aparece somente quando a reserva vence e registrar o estado final.
7. Revisar volume/retention dos logs temporários. Se a observação operacional terminar, manter eventos de sucesso/falha essenciais e reduzir os heartbeats, sem remover diagnósticos de erro seguros.

