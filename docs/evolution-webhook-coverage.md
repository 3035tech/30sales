# Evolution WhatsApp: eventos e capacidades

Revisão alinhada à instância Evolution 2.3.8 mostrada pelo usuário e ao schema atual da API Evolution. A integração deste documento é a conexão WhatsApp usada pelo Inbox do 30Sales. Endpoints de Chatwoot, Typebot, RabbitMQ/SQS e produtos auxiliares da Evolution não fazem parte do runtime do Inbox.

O 30Sales configura o webhook com segredo em header, `base64: false`, `byEvents: false` e valida URL, header e conjunto exato de eventos com `webhook/find`. O receptor valida segredo, identifica o canal e tenant, limita payload, normaliza o tipo, deduplica e registra evento redigido. Payloads brutos e credenciais não são expostos em logs.

## Eventos Evolution

| Evento | Comportamento na aplicação | Estado |
| --- | --- | --- |
| `MESSAGES_SET`, `MESSAGES_UPSERT` | Sincronização/entrada de mensagens; texto, imagem, vídeo, áudio, documento, sticker, localização, contato e conteúdo rico reconhecido seguem os normalizadores e pipeline de anexos. Tipos desconhecidos ficam registrados como evento redigido. | Processado; UI de conteúdo raro é parcial |
| `MESSAGES_UPDATE`, `SEND_MESSAGE_UPDATE` | Atualiza estado de entrega/ack de mensagem outbound e reconcilia quando o echo/status chega fora de ordem. | Processado |
| `MESSAGES_EDITED` | Atualiza texto quando a Evolution entrega o texto editado legível; preserva e registra o marcador quando só há referência cifrada. | Processado dentro dos dados disponíveis |
| `MESSAGES_DELETE` | Marca a mensagem correspondente como apagada e o Inbox mostra placeholder. | Processado |
| `SEND_MESSAGE` | O evento é recebido e registrado; o caminho principal de confirmação outbound continua sendo status/upsert reconciliado pelo ID externo. | Ledger e reconciliação por outros eventos |
| `CHATS_SET`, `CHATS_UPSERT`, `CHATS_UPDATE`, `CHATS_DELETE` | Sincroniza conversa/estado de chat suportado. | Processado |
| `CONTACTS_SET`, `CONTACTS_UPSERT`, `CONTACTS_UPDATE` | Sincroniza contato e resolução de participante. | Processado |
| `GROUPS_UPSERT`, `GROUPS_UPDATE`, `GROUP_UPDATE`, `GROUP_PARTICIPANTS_UPDATE` | Sincroniza metadados de grupo e participantes. `GROUPS_UPDATE` e `MESSAGING_HISTORY_SET` foram incluídos na configuração do webhook nesta revisão. | Processado conforme payload disponível |
| `PRESENCE_UPDATE` | Atualiza presença/indicador de digitação quando disponível. | Processado |
| `LABELS_EDIT`, `LABELS_ASSOCIATION` | Sincroniza etiquetas e associação com conversa. | Processado |
| `CONNECTION_UPDATE`, `QRCODE_UPDATED` | Atualiza estado de conexão e fluxo de pareamento da instância. | Processado |
| `APPLICATION_STARTUP`, `CALL`, `MESSAGING_HISTORY_SET`, `TYPEBOT_START`, `TYPEBOT_CHANGE_STATUS`, `LOGOUT_INSTANCE`, `REMOVE_INSTANCE` | Recebidos, redigidos e gravados no ledger de eventos do provider. Eventos sem recurso de domínio equivalente não criam conversa nem executam ação externa. | Ledger; sem produto Inbox dedicado |

O conjunto inscrito no provider inclui os eventos listados acima. `NEW_TOKEN`/`NEW_JWT_TOKEN` aparece em referências antigas ou variantes da API; não foi adicionado porque não faz parte do enum atual da API consultada e um evento não suportado pode invalidar toda a configuração. O evento desconhecido continua sendo aceito e redigido pelo receptor se uma versão do provider o enviar.

## Mensagens, anexos e ações do Inbox

- Entrada de imagem, vídeo, áudio, documento e sticker usa download autenticado da Evolution, validação de tamanho/tipo, armazenamento e finalização no banco. Os logs fornecidos confirmam downloads concluídos de imagem, sticker e vídeo. Saída de imagem, vídeo, áudio e documento já está disponível no composer de mídia.
- Imagem, vídeo e áudio têm prévia no Inbox; documento e sticker podem ser baixados. Conteúdo rico menos comum pode aparecer como tipo não suportado, pois não há componente visual para cada tipo de mensagem WhatsApp.
- Reações são guardadas por mensagem e remetente; troca de emoji substitui a reação anterior e evento com emoji vazio remove a reação.
- Editar mensagem outbound elegível chama `POST /chat/updateMessage/{instance}` e só atualiza o registro local após resposta aceita.
- Excluir para todos é ação distinta de ocultar para mim. Chama `DELETE /chat/deleteMessageForEveryone/{instance}` e só grava o placeholder local após resposta aceita.
- Mutação exige conversa acessível no tenant, ownership da conversa (ou contexto de plataforma), modo humano, mensagem outbound confirmada e canal Evolution ativo. Erro/ambiguidade do provider não é apresentado como sucesso. Meta Cloud API permanece sem edição/exclusão para todos por esta integração.
- Uma notificação cifrada de edição que só contém `secretEncryptedMessage.targetMessageKey` não fornece o texto alterado. O 30Sales não tenta adivinhá-lo; o conteúdo local só muda quando o provider trouxer texto legível ou a equipe fizer nova sincronização por um payload que o contenha.

## Referências

- Evolution [configuração de webhooks](https://github.com/evolution-foundation/docs-evolution/blob/main/docs/02-Configuration/Webhooks.md)
- Evolution [editar mensagem](https://github.com/evolution-foundation/docs-evolution/blob/main/v2/api-reference/chat-controller/update-message.mdx)
- Evolution [OpenAPI v2](https://raw.githubusercontent.com/evolution-foundation/docs-evolution/main/openapi/openapi-v2.json)
- Evolution [schema de eventos de instância](https://raw.githubusercontent.com/EvolutionAPI/evolution-api/main/src/validate/instance.schema.ts)
- Evolution [tipos de evento WhatsApp](https://github.com/evolution-foundation/evolution-api/blob/main/src/api/types/wa.types.ts)
