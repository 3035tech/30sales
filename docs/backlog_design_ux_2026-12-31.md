# Backlog de Design UX/UI — 30Sales

**Data:** 31 Dez 2026  
**Autor:** Auditoria técnica de interface (Claude Code)  
**Escopo:** Interface completa — `30sales-front/src/features` + `components`  
**Stack:** Vite + React + TypeScript + Tailwind + CSS tokens customizados + Lucide Icons

---

## Sumário Executivo

A plataforma tem base técnica sólida: sistema de design com tokens CSS coerente, i18n implementado (pt-BR/en), acessibilidade parcial via ARIA, skeleton loading consistente no TodayWorkspace. O problema central é **densidade excessiva de informação sem hierarquia operacional clara**: os workflows mais frequentes (qualificar lead, registrar ação no pipeline, responder pelo inbox) exigem múltiplos cliques, leitura de 10+ campos simultâneos e navegação entre modais empilhados. Para equipes BDR/SDR que executam 80–150 ações/dia, cada atrito extra multiplica por volume.

---

## Phase 1 — Crítico (bloqueadores de operação diária)

### P1-01 · Filtros em excesso sem hierarquia — AccountsWorkspace e LeadsWorkspace

**Tela:** `AccountsWorkspace.tsx`, `LeadsWorkspace.tsx`  
**Impacto:** Alto | **Esforço:** Médio

**Problema:**
- `AccountsWorkspace` expõe 6 filtros sempre visíveis
- `LeadsWorkspace` expõe 11 filtros sempre visíveis (search + business line + status + source + assignee + segment + market + min/max students + city + state)
- Filtros de baixa frequência (cidade, estado, faixa de alunos) competem visualmente com filtros de alta frequência (status, responsável)
- A barra de filtros ocupa ~25% da viewport vertical antes de qualquer dado aparecer

**Solução:**

Manter sempre visíveis (alta frequência):
- Busca por texto
- Status
- Responsável

Mover para painel colapsável "Mais filtros":
- Source, segment, market, students min/max, city, state

Indicar filtros ativos com badge numérico no botão:

```
[  🔍 Buscar empresa...  ] [ Status ▾ ] [ Responsável ▾ ]  [ Mais filtros · 3 ]  [ Limpar ]
```

**Implementação:**
- Criar componente `<FilterDrawer>` ou `<ExpandableFilters>` com collapse/expand
- Badge: `variant="primary"` com contagem de filtros ativos não-padrão
- O botão "Limpar filtros" já existe — mantê-lo posicionado ao lado do badge
- Persistir estado aberto/fechado em `localStorage`

---

### P1-02 · Modal de perfil de conta com excesso de campos

**Tela:** `AccountsWorkspace.tsx` → modal `account-profile-modal`  
**Impacto:** Médio | **Esforço:** Médio

**Problema:**
- O modal de edição de perfil contém ~15 campos incluindo `<fieldset>` completo de endereço estruturado (6 campos: linha 1, linha 2, CEP, cidade, estado, país)
- Scroll interno no modal perde contexto da conta sendo editada
- Endereço raramente é preenchido junto com segmento/porte

**Solução:**

Opção A (menor esforço): Separar em 2 tabs dentro do modal:
- **"Perfil comercial"**: segmento, porte de alunos, funcionários, banco, indústria
- **"Dados cadastrais"**: razão social, CNPJ, telefone, endereço completo

Opção B (melhor UX): Converter para slide-over (painel lateral) em vez de modal:
- Preserva contexto da tabela atrás
- Mais espaço sem scroll
- Requer `variant="drawer"` no componente `<Modal>`

**Implementação:**
- Adicionar `variant?: 'modal' | 'drawer'` ao `Modal.tsx`
- Drawer: `position: fixed; right: 0; top: 0; height: 100vh; width: min(480px, 100vw)`
- Transição: `transform: translateX(100%)` → `translateX(0)` com `transition: 320ms ease`

---

### P1-03 · Cards de métricas no TodayWorkspace sem affordance de clique

**Tela:** `TodayWorkspace.tsx` → `.today-metric`  
**Impacto:** Médio | **Esforço:** Baixo

**Problema:**
- As métricas ("Vencidas", "Hoje", "Leads respondidos", etc.) são `<Button>` que navegam para outras páginas
- Visualmente parecem cards informativos estáticos
- Sem seta, sem texto de ação, sem hover state que indique interatividade

**Código atual:**
```tsx
<Button key={metric.key} onClick={() => navigate(metric.page)} className={`today-metric${metric.className}`}>
  <span>{metric.label}</span>
  <strong>{showMetric(...)}</strong>
  <small>{...}</small>
</Button>
```

**Solução:**
- Adicionar `<ArrowRight size={12} />` no canto superior direito de cada card, visível no hover
- CSS: `today-metric:hover { transform: translateY(-1px); box-shadow: var(--app-shadow-md); }`
- Adicionar `transition: transform 140ms ease, box-shadow 140ms ease` no estado base

---

### P1-04 · Status de lead/conta sem badge visual nas tabelas

**Tela:** `LeadsWorkspace.tsx`, `AccountsWorkspace.tsx` — colunas de status  
**Impacto:** Alto | **Esforço:** Baixo

**Problema:**
- Statuses (`'contacting'`, `'responded'`, `'no_response'`, `'do_not_contact'`, `'queued'`) são renderizados como texto puro na célula
- Statuses com urgência muito diferente são visualmente idênticos
- SDR não consegue fazer scan visual rápido da tabela para identificar prioridades

**Solução:**

Criar componente `<StatusBadge status={row.status} />` com mapeamento de cores semânticas:

| Status | Cor de fundo | Cor de texto |
|--------|-------------|-------------|
| `responded` | `#dcfce7` | `#16a34a` |
| `contacting` | `#dbeafe` | `#1d4ed8` |
| `queued` | `#fef9c3` | `#854d0e` |
| `no_response` | `#ffedd5` | `#c2410c` |
| `do_not_contact` | `#f1f5f9` | `#64748b` + text-decoration line-through |
| `new` | `#f8fafc` | `#475569` |
| `ready` | `#f0fdf4` | `#15803d` |
| `researching` | `#faf5ff` | `#7e22ce` |
| `paused` | `#f1f5f9` | `#94a3b8` |
| `invalid_contact` | `#fef2f2` | `#dc2626` |

**Implementação:**
```tsx
// src/components/ui/StatusBadge.tsx
export function StatusBadge({ status }: { status: LeadStatus }) {
  const { t } = useTranslation()
  return (
    <span className={`status-badge status-badge--${status}`}>
      {t(`leadStatuses.${status}`)}
    </span>
  )
}
```

CSS:
```css
.status-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--app-radius-sm);
  font-size: var(--font-size-xs);
  font-weight: 500;
  white-space: nowrap;
}
```

---

### P1-05 · InboxWorkspace — ações de mensagem inacessíveis em touch

**Tela:** `inbox/InboxWorkspace.tsx` → `.inbox-message-actions`  
**Impacto:** Alto | **Esforço:** Baixo

**Problema:**
- O menu de ações (reply, forward, copy, download) é exibido apenas no hover CSS
- Em dispositivos touch, hover não existe — ações ficam completamente inacessíveis
- Afeta usuários de tablet/mobile, parcela relevante de SDRs respondendo conversas

**Solução:**
```css
/* Adicionar ao InboxWorkspace.css */
@media (hover: none) {
  .inbox-message-actions {
    visibility: visible;
    opacity: 1;
  }
}
```

Complementar: em mobile, mostrar apenas o botão `Ellipsis` (menu contextual) permanentemente, sem mostrar todos os botões de ação individuais.

---

### P1-06 · PipelineWorkspace — preferência de view (board/list) não persiste

**Tela:** `PipelineWorkspace.tsx`  
**Impacto:** Médio | **Esforço:** Baixo

**Problema:**
- Toggle board/list é `useState<PipelineMode>('board')` — estado local
- Ao navegar para outra página e voltar, sempre retorna para board mode
- Usuários que preferem list view precisam trocar a cada sessão de trabalho

**Solução:**
```tsx
// Inicializar com preferência salva
const [mode, setMode] = useState<PipelineMode>(
  () => (localStorage.getItem('pipeline_view_mode') as PipelineMode) ?? 'board'
)

// Salvar ao mudar
const handleModeChange = (newMode: PipelineMode) => {
  setMode(newMode)
  localStorage.setItem('pipeline_view_mode', newMode)
}
```

---

### P1-07 · LeadsWorkspace — empilhamento de modais sem contexto de etapa

**Tela:** `LeadsWorkspace.tsx`  
**Impacto:** Alto | **Esforço:** Alto

**Problema:**
- O componente tem ~60 `useState` calls e abre múltiplos modais sequencialmente:
  - Iniciar conversa → Contatos → Qualificação SDR → SDR Readiness → Enroll sequence
- Cada modal fecha o anterior, perdendo contexto
- SDR não sabe em que etapa do processo está

**Solução (design — requer build agent para implementação completa):**

Para o fluxo "iniciar conversa" (5+ passos):
- Usar wizard inline com steps indicados (`① Contato → ② Canal → ③ Mensagem`) dentro de um único modal
- Breadcrumb de etapas no topo do modal

Para "contatos + qualificação":
- Painel lateral (drawer) persistente com lead + tabs:
  - **Contatos** | **Qualificação** | **Histórico de conversa**
- Mantém contexto sem fechar e reabrir

> ⚠️ **Flag para build agent:** Requer refatoração de componente. Lógica existente pode ser mantida; apenas a estrutura de apresentação muda.

---

## Phase 2 — Refinement (qualidade de experiência)

### P2-01 · Cores hardcoded no polish.css

**Arquivo:** `src/polish.css`  
**Impacto:** Baixo | **Esforço:** Baixo

**Problema:**
```css
:is(.nav.active) {
  border-color: #dbeafe;   /* hardcoded */
  background: #eff6ff;     /* hardcoded */
  color: #1d4ed8;          /* hardcoded */
}
```

**Solução:** Adicionar tokens ao `:root` em `index.css`:
```css
:root {
  --app-nav-active-bg: #eff6ff;
  --app-nav-active-border: #dbeafe;
  --app-nav-active-color: #1d4ed8;
  --app-nav-hover-bg: #f6f8fb;
  --app-nav-hover-color: #334155;
}
```

Referenciar em `polish.css`:
```css
:is(.nav.active) {
  border-color: var(--app-nav-active-border);
  background: var(--app-nav-active-bg);
  color: var(--app-nav-active-color);
}
```

---

### P2-02 · DataTable — skeletons sem dimensionamento real

**Arquivo:** `src/components/ui/DataTable.tsx`  
**Impacto:** Baixo | **Esforço:** Baixo

**Problema:**
- Skeleton de loading usa `<span className="skeleton" />` sem width/height definidos
- Barras uniformes não representam o conteúdo real — loading parece bug em vez de estado intencional

**Solução:**
```tsx
// Larguras típicas por posição de coluna
const skeletonWidths = ['55%', '40%', '30%', '20%', '15%', '15%', '20%', '25%', '8%']

// No tbody loading:
<td ...>
  <span
    className="skeleton"
    style={{ width: skeletonWidths[colIndex % skeletonWidths.length], height: '14px', display: 'block' }}
  />
</td>
```

---

### P2-03 · TodayWorkspace — Daily Activity em posição de destaque inadequada

**Tela:** `TodayWorkspace.tsx`  
**Impacto:** Médio | **Esforço:** Baixo

**Problema:**
- A seção `today-activity` aparece **antes** dos cards de métricas e da fila de vendas
- Mostra 5 progress bars por canal — com 2–3 canais, são 10–15 progress bars simultâneos
- Numa página operacional, dados analíticos de relatório não devem ser a primeira coisa vista

**Solução:**
- Mover `today-activity` para depois dos cards de métricas e da fila de vendas
- Ou colapsar em summary com 2 métricas principais e link "Ver relatório completo →"
- O detalhe por canal pertence à tela `/reports/daily`

---

### P2-04 · Variantes de Button incompletas

**Arquivo:** `src/components/ui/Button.tsx`  
**Impacto:** Médio | **Esforço:** Médio

**Problema:**
- `Button` aceita `variant="primary"` mas não tem `variant="destructive"` nem `variant="ghost"`
- Código usa `className="text-button"` como workaround para botões texto
- Botões de ação destrutiva (delete, unlink) não têm diferenciação visual sistemática

**Solução:**
```tsx
// Button.tsx
variant?: 'primary' | 'secondary' | 'ghost' | 'destructive'
```

Estilos:
```css
.btn--ghost { background: transparent; border-color: transparent; color: var(--app-muted); }
.btn--ghost:hover { background: var(--app-subtle); color: var(--app-text); }

.btn--destructive { background: #fef2f2; border-color: #fecaca; color: #dc2626; }
.btn--destructive:hover { background: #fee2e2; border-color: #f87171; }
```

Substituir usos de `className="text-button"` por `variant="ghost"` em toda a codebase.

---

### P2-05 · AccountsWorkspace — altura de linha variável na coluna Perfil

**Tela:** `AccountsWorkspace.tsx`  
**Impacto:** Baixo | **Esforço:** Baixo

**Problema:**
- Coluna `businessProfile` renderiza texto + `<small>` condicional (contagem de alunos)
- Cria rows com alturas diferentes, quebrando o ritmo visual da tabela

**Solução:**
```css
/* AccountsWorkspace.css */
.account-profile-cell {
  min-height: 52px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.account-profile-cell small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 160px;
}
```

---

### P2-06 · Ausência de timestamp de "último refresh"

**Tela:** Todos os workspaces com botão `<RefreshCw>`  
**Impacto:** Baixo | **Esforço:** Baixo

**Problema:**
- Todo workspace tem `<RefreshCw>` mas não indica quando os dados foram atualizados
- Usuário não sabe se está vendo dados de agora ou de 10 minutos atrás

**Solução:**
```tsx
// Padrão a adicionar nos workspaces:
const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null)

// Após cada refresh bem-sucedido:
setLastRefreshed(new Date())

// No JSX, próximo ao botão:
{lastRefreshed && (
  <span className="last-updated" aria-live="polite">
    {t('common.updatedAt', { time: formatRelative(lastRefreshed) })}
  </span>
)}
```

CSS:
```css
.last-updated {
  font-size: var(--font-size-xs);
  color: var(--app-muted);
}
```

---

### P2-07 · Total de registros oculto no footer da tabela

**Arquivo:** `src/components/ui/DataTable.tsx`  
**Impacto:** Médio | **Esforço:** Baixo

**Problema:**
- O texto "1–25 de 847 registros" está no rodapé do DataTable
- Fora do campo de visão quando há muitas linhas
- Usuário não sabe quantos registros existem sem rolar até o fim

**Solução:**
Exibir total acima da tabela, próximo aos filtros:
```tsx
// No DataTable, após os filtros:
{pagination.total > 0 && (
  <div className="data-table-summary-top">
    <span className="data-table-total">
      {t('table.total', { count: pagination.total })}
    </span>
  </div>
)}
```

---

## Phase 3 — Polish (refinamentos finais)

### P3-01 · Transições de abertura de modal

**Arquivo:** `src/components/ui/Modal.tsx` / CSS associado  
**Impacto:** Baixo | **Esforço:** Baixo

Modais abrem sem transição de entrada (comportamento padrão do browser):
```css
dialog[open] {
  animation: modal-in 180ms ease;
}

@keyframes modal-in {
  from { opacity: 0; transform: scale(.97) translateY(4px); }
  to   { opacity: 1; transform: scale(1)  translateY(0); }
}

@media (prefers-reduced-motion: reduce) {
  dialog[open] { animation: none; }
}
```

---

### P3-02 · Estados vazios nos workspaces de relatório com ação

**Telas:** `FunnelReportWorkspace.tsx`, `DailyActivityReport.tsx`, `ResponseWaitReport.tsx`  
**Impacto:** Baixo | **Esforço:** Baixo

Mensagens genéricas não guiam o usuário para a ação correta. Substituir:

| Tela | Mensagem atual | Mensagem sugerida |
|------|---------------|------------------|
| FunnelReport | "Nenhum dado" | "Nenhuma oportunidade neste período. [Ver pipeline →]" |
| DailyActivity | "Sem atividade" | "Nenhum canal atribuído. [Configurar canais →]" |
| ResponseWait | "Sem dados" | "Nenhuma conversa no período selecionado." |

---

### P3-03 · TodayWorkspace — greeting com resumo acionável

**Tela:** `TodayWorkspace.tsx`  
**Impacto:** Baixo | **Esforço:** Baixo

Atual:
```
"Quarta-feira, 31 de dezembro"
```

Sugerido (linha adicional abaixo):
```
"3 tarefas vencidas · 2 leads respondidos aguardando"
```

Implementação: Calcular inline com `data.overdue.length`, `data.responded.length` após o load.

---

### P3-04 · Indicador de "fulano está digitando" no Inbox

**Tela:** `inbox/InboxWorkspace.tsx`  
**Impacto:** Baixo | **Esforço:** Médio

O `presenceState: 'composing' | 'recording' | null` já é gerenciado. Verificar se há indicador visual na thread de mensagens. Se ausente, adicionar:

```tsx
{presenceState && (
  <div className="inbox-typing-indicator" role="status">
    <span className="inbox-typing-dots" aria-hidden="true" />
    <span className="sr-only">{t('inbox.contactTyping')}</span>
  </div>
)}
```

---

## Tabela de Priorização

| ID | Item | Tela(s) | Impacto | Esforço | Phase |
|----|------|---------|---------|---------|-------|
| P1-04 | Status badges em tabelas | Leads, Accounts | Alto | Baixo | 1 |
| P1-05 | Ações de mensagem acessíveis em touch | Inbox | Alto | Baixo | 1 |
| P1-03 | Cards de métricas com affordance | Today | Médio | Baixo | 1 |
| P1-06 | Persistir view preference no Pipeline | Pipeline | Médio | Baixo | 1 |
| P1-01 | Filtros em painel colapsável | Leads, Accounts | Alto | Médio | 1 |
| P1-02 | Modal de perfil em seções/drawer | Accounts | Médio | Médio | 1 |
| P2-07 | Total de registros acima da tabela | DataTable | Médio | Baixo | 2 |
| P2-03 | Daily Activity em posição secundária | Today | Médio | Baixo | 2 |
| P2-04 | Variantes de Button (ghost, destructive) | Global | Médio | Médio | 2 |
| P2-01 | Tokens CSS para cores de navegação | polish.css | Baixo | Baixo | 2 |
| P2-02 | Skeletons com width variável | DataTable | Baixo | Baixo | 2 |
| P2-06 | Timestamp de último refresh | Todos workspaces | Baixo | Baixo | 2 |
| P2-05 | Altura de linha uniforme na tabela | Accounts | Baixo | Baixo | 2 |
| P3-01 | Transições de abertura de modal | Modal | Baixo | Baixo | 3 |
| P3-02 | Estados vazios acionáveis em relatórios | Reports | Baixo | Baixo | 3 |
| P3-03 | Greeting com resumo no Today | Today | Baixo | Baixo | 3 |
| P3-04 | Indicador de digitação no Inbox | Inbox | Baixo | Médio | 3 |

---

## Itens que requerem build agent (fora de escopo de design puro)

| Item | Motivo |
|------|--------|
| **P1-07** — Refatorar LeadsWorkspace em drawer lateral com tabs | Requer decomposição de componente de 928 linhas com 60+ useState |
| **P1-02 opção B** — Variante `drawer` no `<Modal>` | Novo padrão de componente |
| **P2-04** — Variante `destructive` no `<Button>` | Novo padrão de componente + substituição em massa |

---

*Gerado em 31/12/2026 — auditoria de código + análise de UX operacional para equipes BDR/SDR/Closer*
