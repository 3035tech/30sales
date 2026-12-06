# Consulta privada da IA no Inbox

## Fotos de perfil das conversas

O avatar é opcional. Se o CDN do WhatsApp negar ou não encontrar a imagem (`401`, `403` ou `404`), a integração grava um resultado negativo no cache por até 24 horas e a interface mantém o ícone padrão. Essas respostas não são falhas de serviço `503`; erros transitórios restantes continuam retornando indisponibilidade para que possam ser tentados novamente.

## Resultado funcional

Pessoas autorizadas podem pedir à IA um resumo comercial da conversa ou fazer uma pergunta privada sobre ela. A resposta é exibida somente no 30Sales; não é enviada ao contato. O mesmo resumo pode preencher o campo de contexto ao agendar retorno ou criar oportunidade. O usuário revisa e pode editar o texto antes de salvar essas ações. Os limites gerais de payload do adapter Anthropic também se aplicam a rascunhos e respostas automáticas.

## Dados usados e limites

| Dado/parâmetro | Limite/comportamento |
|---|---|
| Histórico consultado | Até as 60 mensagens `inbound`/`outbound` mais recentes, em ordem cronológica após a seleção |
| Mensagens por papel | Mensagens recebidas viram `user`; mensagens enviadas viram `assistant`; notas internas não entram |
| Conteúdo por mensagem | No máximo 4.000 caracteres enviados ao modelo |
| Conteúdo total do histórico | No máximo 40.000 caracteres enviados ao modelo; ao atingir o limite, mensagens antigas são removidas primeiro |
| Texto por mensagem | Texto da mensagem e transcrição de áudio disponível; anexos e mídia binária não são enviados |
| Instruções configuradas do agente | Até 16.000 caracteres; campo `system` completo limitado a 20.000. Se excedido por contexto adicional, preserva início e fim e omite o trecho intermediário |
| Pergunta do vendedor | Até 1.200 caracteres; exigida somente no modo pergunta |
| Saída do modelo | `max_tokens` 1.800; resposta validada localmente antes de retornar |
| Resumo | 1 a 1.000 caracteres |
| Fatos confirmados | Até 12 fatos, até 300 caracteres cada; cada fato requer pelo menos uma citação validada contra uma mensagem fonte |
| Evidência | Até 3 citações por fato, cada citação com 3 a 500 caracteres e ID de mensagem válido |
| Lacunas | Até 12 itens, até 300 caracteres cada |
| Próxima ação | 1 a 500 caracteres |
| Timeout do provider | 20 segundos; falhas HTTP 4xx não são repetidas automaticamente |

Os limites de caracteres protegem o tamanho do payload; não representam contagem exata de tokens. O tamanho em tokens varia com o idioma e o conteúdo. O histórico pode ser parcial quando a conversa excede esses limites, priorizando o trecho mais recente; a instrução ao modelo avisa que o contexto pode estar incompleto. A saída deve ser revisada pelo vendedor antes de qualquer registro comercial.

## Acesso e privacidade

- Backend valida sessão, tenant, acesso à linha e estado da conversa em cada consulta.
- Fora do contexto de plataforma, a consulta privada e o rascunho de resposta exigem owner humano; resumo de conversa ainda não atribuída pode ser gerado quando a automação está ativa.
- A consulta não grava o resumo como mensagem. Telemetria registra operação, modelo, tokens disponíveis, latência/custo e auditoria, sem prompt, resposta ou conteúdo integral.
- Erros do provider mantêm request ID, categoria e códigos allowlisted. Nunca registrar mensagem bruta de erro, prompt ou histórico do cliente.

## Comportamento de falha

Se a geração falhar ou a saída não respeitar o contrato, a interface mantém o campo editável para preenchimento manual. Falhas do modelo em resumo, assistência e rascunho retornam um erro estável `ASSISTANT_GENERATION_FAILED`: `503` quando a falha é recuperável e `502` quando o provider rejeitou a solicitação ou a resposta. O texto bruto do provider não é enviado ao navegador. O log técnico guarda apenas workflow, código, retryability, request ID, categoria e tamanhos agregados do payload. O registro de retorno não exige resumo e não cria oportunidade. Um erro da Anthropic não confirma criação de tarefa, envio de mensagem nem outra ação externa.

## Implementação e fonte dos limites

- API: `POST /api/v1/agents/assistant/conversations/:id/assist`, modos `summary` e `question`.
- Histórico e escopo tenant: `AgentsRepository.loadManualReplyContext`.
- Limites, modelos, schema de saída e adapter: constantes de agents e `AssistantLanguageModelService`.
- Restrições do provider são adaptadas somente no JSON Schema enviado; a validação Zod local mantém os limites completos.
