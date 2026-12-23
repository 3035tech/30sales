# 30Sales: guia da aplicação para agentes de IA

> Documento de orientação baseado no código presente no repositório. Descreve comportamento implementado observável no frontend/backend; não afirma que migrations estejam aplicadas ou que funcionalidades estejam publicadas. Revise este arquivo quando as rotas, módulos ou fluxos mudarem.

## O que é

30Sales é uma aplicação web de operação comercial: CRM, prospecção, atendimento pelo WhatsApp, gestão de oportunidades, tarefas e relatórios. É multi-tenant: organizações isolam os dados e usuários operam conforme membership e permissões. O frontend React/Vite apresenta os fluxos; a API NestJS é a autoridade de domínio, autorização e persistência PostgreSQL via Drizzle.

## Mapa funcional observado

- **Identidade e administração:** login/sessão, organizações e memberships, convites, perfis, papéis e permissões, auditoria e administração de plataforma.
- **Contas, pessoas e leads:** cadastro e perfil de empresas/contatos, importação, qualificação, deduplicação/revisão de duplicados e busca.
- **Canais e Inbox:** conexão/configuração de canais WhatsApp via Evolution, recebimento de webhooks, conversas e mensagens, mídia/anexos, notas e ações de atendimento humano. Rascunhos e respostas rápidas ajudam o operador; envio manual permanece sob ação humana em diversos fluxos. Status de envio, entrega e leitura são distintos.
- **Prospecção e campanhas:** agentes configuráveis, campanhas e sequências, agenda/limites de contato e execução assíncrona por worker/outbox. Há bloqueios de canal/opt-out e validações antes de efeitos externos. A existência de configuração de agente não implica agente autônomo completo: partes de classificação inbound e handoff ainda aparecem como incompletas nas notas de continuidade.
- **CRM de vendas:** linhas de negócio, pipeline de oportunidades, etapas, valor/fechamento, responsável, atividades e histórico. Regras de tenant, linha e papel são verificadas pela API. Propostas podem ser montadas/revisadas, renderizadas como PDF, versionadas e associadas à oportunidade; envio/geração são estados separados.
- **Atividades e closer:** tarefas, calendário, follow-ups, fila/central do closer, compromissos e integrações Google Calendar/Meet quando configuradas.
- **Relatórios e operações:** funil, atividade, espera por resposta, SLA/handoffs, uso de IA e indicadores de operação; escopo conforme permissões e linhas acessíveis.
- **IA e mídia:** consulta/resumo privado de conversa, avaliações de espera, transcrição de áudio e geração assistida em fluxos configurados. Anthropic/OpenAI e demais provedores dependem de configuração válida e disponibilidade externa.

## Fluxos resumidos

1. Uma pessoa entra em uma organização autorizada; a sessão e membership definem o contexto. O cliente não pode conceder a si próprio organização, papel ou ownership.
2. A equipe cadastra/importa contas, contatos e leads, qualifica-os e pode iniciar atendimento/campanha conforme políticas configuradas.
3. Mensagens entram por integração/webhook e aparecem em conversas do Inbox. Operador pode responder, registrar notas, usar respostas rápidas, anexos e contexto de IA. Webhooks e workers persistem/reconciliam estados sem assumir que tentativa equivale a entrega.
4. Lead qualificado pode ser associado a oportunidade, responsável, linha e tarefas; closer acompanha pipeline, agenda e proposta até ganho/perda.
5. Relatórios agregam dados operacionais dentro do escopo permitido. Ações assíncronas usam workers/outbox e revalidam estado/contexto antes de chamar provedores.

## Arquitetura e limites

- `30sales-front/`: SPA Vite + React + TypeScript, React Router, TanStack Query e i18next. Rotas/telas em `src/features`; acesso HTTP centralizado em `src/lib/api/client.ts` e domínios em `src/lib/api/domains`.
- `30sales-back/`: NestJS modular. Controllers transportam HTTP; services aplicam casos de uso/autorização; repositories usam Drizzle; adapters isolam provedores. `src/app.module.ts` compõe módulos.
- PostgreSQL é fonte da verdade. Entidades de negócio são tenant-scoped; autorização e membership são revalidadas no backend. Jobs recebem referências e recarregam os dados atuais.
- Integrações encontradas incluem Evolution/WhatsApp, Anthropic, OpenAI para transcrição, Google Calendar/Meet e storage S3. A configuração do ambiente determina disponibilidade; não inferir sucesso externo apenas pela existência do código.
- Chatwoot/Twenty e documentos em `docs/sofia_produto/` podem descrever legado, planos ou decisões. Não os trate automaticamente como runtime atual.

## O que não concluir

- Código local não prova que migrations foram aplicadas, secrets configurados, OAuth autorizado, provider saudável ou deploy feito.
- Documentação de produto é blueprint; use código atual e `docs/CONTEXTO_SESSAO_30SALES.md` para limitações e estado de rollout.
- UI esconder um botão não é autorização. Backend é a autoridade.
- “Enviado”, “entregue”, “lido”, “qualificado”, “ganho” e estado técnico de job são conceitos distintos.
- Não presumir que “Sofia” seja agente padrão: agentes são configuráveis por organização.

## Orientação a agentes

Antes de responder sobre um recurso específico, procure sua feature frontend e módulo Nest correspondente, leia DTO/service/repository e confira migrations relacionadas. Para qualquer ação, preserve organização, membership, permissão, ownership, opt-out, idempotência e estados comerciais. Não execute envio real, deploy ou migration de produção sem autorização explícita. Não registre conteúdo de conversa, credenciais ou dados pessoais em exemplos/logs.

## Investigação: identidade e horário de respostas no Inbox (22/12/2026)

- Na configuração observada no Chrome, os perfis “SDR 30Pay · respostas de prospecção” e “SDR 30Pay · primeiro contato A/B” estavam ambos associados ao número `sdr_1 · +5551998893575`. O primeiro estava habilitado com janela 00:00–23:59 e fim de semana permitido. O segundo estava em 09:00–18:00, `America/Sao_Paulo`, sábado/domingo bloqueados e feriados bloqueados. A UI explica que a agenda de primeiro contato controla novas conversas; respostas a conversas existentes não usam essa agenda.
- Os prompts visíveis dos dois perfis se identificam como Sofia. O prompt do perfil de respostas também cita Guilherme como especialista comercial. A busca textual no código-fonte não encontrou referência de produção a Thomas; ocorrências encontradas eram fixtures de webhook/teste ou documentação antiga. Isso não exclui conteúdo no banco, histórico da conversa, perfil geral alternativo ou configuração de produção fora do checkout.
- `selectAssistantReplyProfileId` roteia perfis por `conversation.origin`, modo do canal e IDs atribuídos ao canal. O runtime então lê o perfil selecionado e seu prompt; portanto, compartilhar o mesmo número entre primeiro contato e respostas é esperado e a origem/contexto determina o perfil.
- O histórico textual da conversa é enviado ao modelo. Mensagens de saída anteriores são representadas com papel `assistant`; mensagens da equipe anteriores à primeira resposta do lead são reempacotadas na primeira mensagem `user`. Assim, uma apresentação antiga como “assistente digital do Thomas” no histórico pode influenciar respostas posteriores como contexto de fala anterior do assistente. É hipótese tecnicamente plausível, não confirmação da causa das capturas.
- O worker acrescenta orientação de fora de horário quando a agenda de negócio do canal indica after-hours, mas essa orientação é instrução ao modelo, não bloqueio absoluto de envio. A elegibilidade do runtime também considera modo/agendas do canal e agenda do perfil. No perfil de respostas observado, a janela quase contínua não bloqueava execução fora do expediente comercial esperado.
- Registros `assistant_runs` incluem `promptHash` (hash SHA-256 do prompt montado), mas não guardam o prompt em si nem o `assistantProfileId`. O registro se relaciona com conversa, inbound/outbound e evento de fila. Portanto, pode ajudar a confirmar se duas execuções usaram prompts iguais, mas não revela as instruções nem identifica diretamente o perfil. Para comprovação histórica, correlacionar `assistant_runs`, `messages`, `outbox_events`, atribuições atuais/históricas do canal e auditoria de alterações; atribuição atual não prova qual perfil estava vinculado na hora da mensagem.
- Evidência disponível confirma a agenda permissiva atual e a discrepância entre prompt visível e texto enviado nas capturas. Não confirma qual perfil/prompt gerou cada saída nem a causa específica do nome Thomas. A correlação histórica depende dos registros/dados de produção, indisponíveis nesta leitura local.

## Fontes para aprofundar

- `AGENTS.md` e `30sales-front/AGENTS.md`, `30sales-back/AGENTS.md`: regras de engenharia e segurança.
- `docs/CONTEXTO_SESSAO_30SALES.md`: continuidade, alterações recentes, pendências e limites de rollout.
- `docs/sofia_produto/README.md`: índice de especificações de domínio; cada documento deve ser lido como especificação/blueprint, não inventário automático do runtime.
- `30sales-front/src/features/` e `30sales-back/src/`: implementação atual.
