# Backlog de Melhorias de Produto

> Foco: acelerar e ajudar closers e vendedores (SDR/BDR) no dia a dia comercial.
> Última revisão: 2026-12-10

## Anexos nas oportunidades — prioridade alta

**Perfil:** Closer / gestor

**Proposta:** permitir anexar, listar e baixar documentos diretamente no card da oportunidade, com controle tenant-aware e registro de auditoria.

## Integração Google Calendar e Google Meet — prioridade alta

**Perfil:** Closer / SDR

**Problema:** agendar uma conversa com o cliente exige criar a sala no Google Meet manualmente, copiar o link e voltar ao Inbox para enviar a mensagem.

**Proposta:** cada usuário conecta a própria conta Google por OAuth. O 30Sales cria um evento no calendário autorizado com data, hora e fuso definidos pelo usuário, solicita uma nova conferência Google Meet e apresenta o link para revisão. A próxima etapa usa o link e os dados do compromisso para preparar uma mensagem no Inbox do WhatsApp, sempre sujeita à confirmação do usuário antes do envio.

**Escopo em etapas:** (1) consentimento, conexão, status e revogação da conta; (2) criação idempotente do evento com Meet e persistência do vínculo à oportunidade; (3) composição da mensagem no Inbox; (4) envio explícito pelo usuário e registro da atividade. Tokens ficam criptografados no backend, com autorização por usuário e organização.

**Fora da primeira etapa:** envio automático de WhatsApp, leitura de calendário, seleção de calendário e sincronização bidirecional.

**Impacto:** reduzir o trabalho manual para agendar reuniões e compartilhar links sem perder controle do usuário sobre a conta e a mensagem.

---

---

## Tier 1 — Alto impacto, baixo esforço

### 1 · Templates de Mensagem no Inbox
**Perfil:** SDR / BDR  
**Problema:** cada mensagem digitada do zero; personalizações feitas à mão; mesmo texto repetido 20–50x por dia.  
**Proposta:** biblioteca de templates por business line. No composer do Inbox, botão `/` abre busca por template. Variáveis `{{nome}}` `{{empresa}}` `{{produto}}` preenchidas automaticamente ou com campo de confirmação antes do envio. Templates pessoais + compartilhados por time.  
**Impacto:** SDR recupera 1–2 horas/dia; consistência de mensagem aumenta taxa de resposta.

---

### ~~2 · Score de Saúde Visível no Pipeline~~
✅ Função `opportunityHealth` (client-side, dados já presentes no DTO) classifica cada deal em `attention` (ação vencida OU 7+ dias na etapa) ou `risk` (sem `nextAction` OU última atividade >14 dias). Badge colorido (ponto 🟡/🔴 de 9px) no canto superior direito do card Kanban via `.opportunity-health-badge`. Substituiu a `stale-flag` anterior no card compact; modal mantém `stale-flag` inalterado. Implementado em `PipelineWorkspace.tsx` e `Pipeline.css`.

---

### ~~3 · Log de Atividade Rápida~~
✅ Hover bar com 4 ícones (Ligação, Reunião, Sem resposta, E-mail) no card do Kanban — desliza da base do card ao hover/focus-within; em touch sempre visível (`@media(hover:none)`). Cada botão abre o modal direto no mini-form pre-preenchido (`quickActivityMode`); "Sem resposta" pre-preenche também o campo `result`. Os mesmos 4 (+ Mensagem) aparecem no quick bar dentro do modal. Implementado em `PipelineWorkspace.tsx` e `Pipeline.css`.

---

### ~~4 · Preview da Conversa antes de Aceitar o Handoff~~
✅ Ao expandir um card de handoff, o painel de contexto busca as últimas 5 mensagens (não-internas, não-ocultas) via `api.inbox.messages` com `limit: 50` e `.slice(-5)`. Exibe ator + corpo da mensagem com estilo diferenciado por direção (inbound azul / outbound). Botão "Ver conversa completa" abre o Inbox diretamente na conversa via `onOpenInbox` prop. `HandoffsWorkspace` agora recebe `onOpenInbox?: (conversationId: string) => void`; `App.tsx` passa `navigateToPage('inbox', { conversationId })`. Busca lazy com ref de cache para não re-buscar ao colapsar/expandir. Implementado em `HandoffsWorkspace.tsx` e `HandoffsWorkspace.css`.

---

## Tier 2 — Alto impacto, médio esforço

### ~~5 · Checklist de Qualificação Inline no Inbox~~
✅ Painel colapsável "Qualificação · N fatos" no painel direito da conversa direta (não-grupo). Ao expandir: busca o lead pelo `accountName` via `api.leads.listPage`, carrega fatos com `api.leads.qualificationFacts`. Exibe cada fato com ✓ (confirmed, verde) / ? (unknown, amarelo) / ~ (outros) + nome da chave e valor. SDR pode clicar "Adicionar fato" para abrir formulário inline (factKey, value, evidence) que chama `api.leads.addQualificationFact` e adiciona o novo fato à lista (otimístico). Estado limpo a cada troca de conversa. Sugestão de IA após nova mensagem ficou fora do escopo desta iteração. Implementado em `InboxWorkspace.tsx` e `InboxWorkspace.css`.

---

### 6 · Resumo IA por Oportunidade (Deal Briefing)
**Perfil:** Closer  
**Problema:** antes de ligar, o closer lê atividades cronológicas brutas + conversa do inbox. Leva 3–5 minutos por deal.  
**Proposta:** botão "Briefing" na oportunidade que chama a Sofia com contexto: histórico da conversa, atividades registradas, fatos confirmados, estágio atual. Retorna: o que já foi feito, o que o lead disse sobre timing/budget, risco principal, próxima ação sugerida.  
**Impacto:** closer com 20 contas prepara uma ligação em 30 segundos.

---

### 7 · Alertas de Risco Proativos
**Perfil:** Closer / SDR  
**Problema:** leads e deals morrem no silêncio; o produto não avisa quando algo para de se mover.  
**Proposta:** novos tipos de notificação:
- "Lead X está há 10 dias sem resposta desde seu último toque"
- "Oportunidade Y não teve atividade em 14 dias"
- "Deal Z está na etapa 'Proposta Enviada' há 21 dias"
- "Lead voltou a responder depois de 7 dias de silêncio" (oportunidade de reengajamento)

**Impacto:** o produto passa a ser o olho que não dorme sobre a carteira.

---

### 8 · Busca Global (Cmd+K)
**Perfil:** Todos  
**Problema:** busca siloada por tela. Para encontrar "empresa ACME" o usuário visita 3 módulos.  
**Proposta:** atalho Cmd+K abre modal com busca unificada: leads, contas, conversas, oportunidades, contatos — com ícone identificando o tipo e link direto. Backend: endpoint único `/api/v1/search?q=`.  
**Impacto:** reduz navegação desnecessária; muito usado no dia a dia.

---

## Tier 3 — Alto impacto, alto esforço

### 9 · Timeline Unificada da Oportunidade
**Perfil:** Closer  
**Problema:** atividades do deal ficam no pipeline; conversa WhatsApp fica no inbox; handoff original fica na tela de passagens. São 3 abas diferentes para entender a história de um deal.  
**Proposta:** tab "Histórico" na oportunidade mostrando em ordem cronológica: mensagens do WhatsApp (da conversa linkada), atividades registradas, mudanças de etapa, notas internas, resultado do handoff.  
**Impacto:** onboarding de novo closer a um deal existente; coaching de gestores; auditoria de deals perdidos.

---

### 10 · Cadências de Follow-up Automáticas
**Perfil:** SDR / BDR  
**Problema:** campanhas fazem um único disparo. Follow-ups dependem de task manual criada pelo SDR. A maioria dos fechamentos acontece no 4º ou 5º toque, mas o SDR para no 1º ou 2º.  
**Proposta:** "Sequência" é uma série de toques com intervalos configuráveis:
- Dia 1: mensagem A (WhatsApp)
- Se sem resposta em 3 dias: mensagem B
- Se sem resposta em mais 4 dias: mensagem C + task para ligar

Auto-pausa quando o lead responde. Auto-cria task ao terminar sem resposta. SDR associa um lead a uma sequência com um clique.  
**Impacto:** multiplica o output do SDR sem aumentar headcount; reduz taxa de leads abandonados.

---

## Resumo de Priorização

| # | Feature | Perfil | Impacto | Esforço |
|---|---------|--------|---------|---------|
| 1 | Templates de mensagem | SDR | ████ | ██░░ |
| 2 | Score de saúde no pipeline | Closer | ████ | ██░░ |
| 3 | Log de atividade rápida | Closer | ████ | ██░░ |
| 4 | Preview no handoff | Closer | ███░ | ██░░ |
| 5 | Checklist qualificação inline | SDR | ███░ | ███░ |
| 6 | Deal briefing IA | Closer | ███░ | ███░ |
| 7 | Alertas de risco proativos | Ambos | ███░ | ███░ |
| 8 | Busca global (Cmd+K) | Ambos | ███░ | ███░ |
| 9 | Timeline unificada | Closer | ██░░ | ████ |
| 10 | Cadências de follow-up | SDR | ████ | ████ |

**Sequência recomendada para sprint inicial:** #1 → #3 → #2 → #4 (todos com dados existentes, sem novo domínio de backend).

---

---

# Auditoria Técnica — 2026-12-12

> Auditoria realizada em 4 dimensões: segurança, performance, UI/UX e arquitetura.
> Cobertura: `30sales-front/src/` (330+ arquivos) e `30sales-back/src/`.

---

## Risco Imediato — Corrigir esta semana

| # | Dimensão | Item | Localização | Esforço |
|---|---|---|---|---|
| ~~R1~~ | ~~Segurança~~ | ~~DNS rebinding no link preview~~ | ✅ `lookupPublicTarget` LookupFunction resolve IPs no socket, elimina race; redirect manual por hop |
| ~~R2~~ | ~~UI/UX~~ | ~~"Encerrar conversa" e "Liberar conversa" sem ConfirmDialog~~ | ✅ `ConfirmDialog` via `setPendingConversationControl('release'\|'resolve')` em `InboxWorkspace.tsx:1479` |
| ~~R3~~ | ~~UI/UX~~ | ~~"Iniciar campanha" sem confirmação~~ | ✅ `campaignStartPending` + `ConfirmDialog` mostrando `audienceLeadCount` em `CampaignsWorkspace.tsx:284` |
| ~~R4~~ | ~~Performance~~ | ~~N+1 INSERT participantes de grupo~~ | ✅ `transaction.insert().values(array).onConflictDoUpdate()` em `inbox.repository.ts:154` |
| ~~R5~~ | ~~Arquitetura~~ | ~~`profilePictureRequests` fora da classe~~ | ✅ `private readonly profilePictureRequests` como campo da classe `InboxService` |

---

## Sprint — Próximas 2 semanas

### Performance

| Item | Status |
|---|---|
| ~~P1~~ | ✅ `conversations_org_person_id_idx` já existe em `schema.ts:819` |
| ~~P2~~ | ✅ `conversations_org_account_id_idx` já existe em `schema.ts:820` |
| ~~P3~~ | ✅ `isAssistantEnabled` usa `Promise.all` para as 2 queries de settings; apenas 1 query serial inicial para buscar o canal |
| ~~P4~~ | ✅ `InboxRepository.list` usa 2 `Promise.all` aninhados em `inbox.repository.ts:658,677` |
| ~~P5~~ | ✅ Safety refresh 10s só dispara quando SSE está desconectado; notificações em 60s |
| ~~P6~~ | ✅ `navigateToPage` já em `useCallback` com `[activeBusinessLineId, navigate]` |
| ~~P7~~ | ✅ `canViewAllBusinessLines` e `allowedPages` já em `useMemo` |
| ~~P8~~ | ✅ `LeadsWorkspace` aceita `businessLines` como prop e pula fetch quando fornecida |
| ~~P9~~ | ✅ `audit_events_org_action_time_idx` já existe em `schema.ts:1298` |

### UI/UX

| Item | Status |
|---|---|
| ~~U1~~ | ✅ `<FormField required>` já em `opportunityNextAction` e `dueAt` em `InboxWorkspace.tsx:1418–1419` |
| ~~U2~~ | ✅ `WorkspaceState kind="empty"` com botão "Criar linha de negócio" já em `LeadsWorkspace.tsx:725` |
| ~~U3~~ | ✅ Zero ocorrências de `className="primary"` — padronizado em `variant="primary"` |
| ~~U4~~ | ✅ `setControlError` para erros inline no header; `notifySystemAlert` apenas para erros não-críticos de background |

### Arquitetura

| Item | Status |
|---|---|
| ~~A1~~ | ✅ `LinkPreviewService` já em `common/link-preview.service.ts`, injetado no `InboxService` |
| ~~A2~~ | ✅ `TenantAccessService` já em `common/tenant-access.service.ts` + `TenantAccessModule` |
| ~~A3~~ | ✅ `sendHumanMessage(cmd: SendHumanMessageCommand)` já usa interface tipada |
| ~~A4~~ | ✅ Sem duplicação — `displayValue` não existe mais como função duplicada |
| ~~A5~~ | ✅ Tool definition em `leads/qualification-suggestion.agent.ts`, importado pelo service |
| ~~A6~~ | ✅ `AuthRedisService` já em `SessionModule` em `session/session.module.ts` |

---

## Trimestre — Refactors estruturais

### Performance

| Item | Localização | Problema | Esforço |
|---|---|---|---|
| TP1 | `inbox/InboxWorkspace.tsx:83` | Componente monolítico com ~40 `useState` — timer de 30s dispara re-render de toda a árvore | Grande |
| ~~TP2~~ | ~~`inbox/InboxWorkspace.tsx:410`~~ | ~~`refresh` com 11 deps destrói e recria a cada filtro, disparando API no keystroke~~ | ✅ `filtersRef` estabiliza `refresh` e `loadMoreConversations`; efeito separado dispara refresh em mudança de filtro |
| TP3 | `inbox/InboxWorkspace.tsx:356` | `querySelectorAll` em todo o DOM a cada `pointerdown` para fechar menus — substituir por `useRef<Set<HTMLDetailsElement>>` | Pequeno |

### UI/UX

| Item | Localização | Problema | Esforço |
|---|---|---|---|
| TU1 | Vários CSS | 17 breakpoints diferentes (420, 480, 500... 1100px) — responsividade imprevisível entre páginas | Definir 3 variáveis CSS globais (`--bp-sm/md/lg`) e migrar gradualmente | Médio |
| TU2 | `inbox/InboxWorkspace.css:11` | Cores hardcoded (`#edf2fa`, `#244a82`, etc.) em vez das CSS custom properties já definidas em `index.css` | Substituir por variáveis do design system | Pequeno |
| ~~TU3~~ | ~~`inbox/InboxWorkspace.css:160`~~ | ✅ `.inbox-context-collapsed .inbox-layout` já ajusta `grid-template-columns` e `grid-template-areas` |
| ~~TU4~~ | ~~`pipeline/PipelineWorkspace.tsx:298`~~ | ✅ `<WorkspaceState kind="empty" compact>` já usado na coluna vazia em `PipelineWorkspace.tsx:295` |
| ~~TU5~~ | ~~`pipeline/PipelineWorkspace.tsx:295`~~ | ~~Drag-and-drop sem suporte a teclado~~ | ✅ Botão "Mover etapa" adicionado ao card (abre modal direto na aba Move); CSS posicionado acima do botão de atividade |

### Arquitetura

| Item | Localização | Problema | Esforço |
|---|---|---|---|
| TA1 | `inbox/InboxWorkspace.tsx` (1.463 linhas) | God Component — mistura áudio, reply snippets, paginação, perfis de grupo, follow-up, oportunidades | Extrair hooks: `useConversationList`, `useMessageThread`, `useAudioRecorder`, `useReplySnippets`; subcomponentes: `ConversationThread`, `MessageComposer` | Grande |
| TA2 | `inbox/inbox.repository.ts` (1.308 linhas) | God Repository — queries de conversa, mensagem, tags, snippets, group participants, profile pictures tudo junto | Dividir em `ConversationRepository`, `MessageRepository`, `InboxTagRepository`, `InboxReplySnippetRepository` | Médio |
| TA3 | `pipeline/PipelineWorkspace.tsx` (906 linhas) | Mistura board view, list view, detail modal com 5 tabs, formulário de edição, propostas, timeline | `OpportunityDetailModal`, `OpportunityTimeline`, `OpportunityProposals`, `OpportunityEditForm` | Médio |
| TA4 | `inbox/inbox.service.ts:476` | Tag sync Evolution com `void` fire-and-forget — sem retry, sem queue; estado local e Evolution podem divergir após crash | Usar tabela `outboxEvents` (já existe no schema) ou BullMQ/pg-boss | Médio |
| ~~TA5~~ | ✅ `IInboxReadService` / `ILeadsReadService` com tokens de injeção já implementados |
| TA6 | `front/src/lib/api/` | Enums duplicados entre `contracts.ts` (front) e `leads.dto.ts` (back) — duas fontes de verdade | Criar pacote `shared/` ou script de codegen | Médio |
| ~~TA7~~ | ✅ `useApiQuery<T>` hook centralizado já existe em `lib/useApiQuery.ts` |
| ~~TA8~~ | ✅ `buildQueryString` já existe em `lib/api/buildQueryString.ts` |

---

## Pontos fortes confirmados

| Área | Padrão |
|---|---|
| Segurança | Webhooks Evolution e Meta com HMAC-SHA256 + `timingSafeEqual` |
| Segurança | Criptografia de credenciais AES-256-GCM com AAD vinculando `orgId:channelId` |
| Segurança | Sessões com cookies `httpOnly` via Better Auth — não localStorage |
| Segurança | Registro bloqueado sem convite ativo |
| Segurança | Zero `dangerouslySetInnerHTML` no frontend |
| Segurança | CORS com `origin: env.FRONTEND_URL`, não `*` |
| Performance | API client frontend com lazy loading por domínio via `import()` dinâmico |
| Arquitetura | Strategy + Registry pattern para providers WhatsApp (Evolution / Meta) |
| Arquitetura | Repository pattern consistente — services nunca acessam Drizzle diretamente |
| Arquitetura | `ZodValidationPipe` com `.strict()` em todos os endpoints |
| Arquitetura | Tenant isolation em 100% das queries com `organizationId` obrigatório |
| Arquitetura | Constantes de domínio centralizadas em `lib/` no frontend |
