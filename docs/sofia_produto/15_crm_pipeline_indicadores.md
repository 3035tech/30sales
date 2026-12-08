# CRM, pipeline e indicadores — comportamento atual e próximos passos

Atualizado em 06/12/2026. Este documento descreve o comportamento encontrado no código do 30Sales e separa-o das capacidades desejadas na visão de produto. Em caso de divergência, contratos, migrations e código em `main` definem o comportamento executável.

## 1. Modelo funcional atual

| Registro | Relação atual | Observação |
| --- | --- | --- |
| Conta | Tenant-owned; pode relacionar várias pessoas | Contatos são relações da conta, não sua identidade principal. |
| Lead | Pertence a uma conta; pode ter vários contatos | Representa o processo de prospecção e qualificação. |
| Oportunidade | Pertence a uma conta e a um lead; tem pipeline/etapa e owner | Há unicidade por `(organization_id, lead_id)`: um lead só pode originar uma oportunidade. |
| Conversa | Pode relacionar conta e oportunidade; pode ser conciliada a um lead | Criar oportunidade pelo Inbox exige lead selecionado quando a identidade aponta para múltiplos leads. |
| Tarefa | Relacionada obrigatoriamente a um lead; pode apontar para conversa | Não possui `opportunity_id` nem `account_id` próprios. |
| Atividade/proposta | Relacionada à oportunidade | Não forma, junto das tarefas, uma timeline completa da conta. |

Todas as leituras e gravações devem permanecer dentro da organização ativa e respeitar a linha de negócio e a permissão do usuário. Chaves estrangeiras compostas e verificações no backend são parte dessa fronteira.

## 2. Funcionalidades disponíveis

### Contas e leads

- Cadastro/listagem de contas, segmentação, edição de perfil e gestão de pessoas vinculadas.
- Cadastro e acompanhamento de leads por estado; contatos múltiplos, contato principal, fatos de qualificação, revisão de duplicidade, responsável e tarefas.
- Preview de prontidão SDR e filtros por linha de negócio onde oferecidos pela tela.
- Importação de leads via CSV normalizado: prévia/reconciliação são etapas de análise; não equivalem a migração completa de CRM ou merge automático.

### Oportunidades e pipeline

- Pipelines por linha de negócio, etapas padrão e etapas customizadas, definição do pipeline padrão e gestão das etapas.
- Visões: minha carteira, todos, sem responsável, sem próxima ação, vencidas e paradas há mais de sete dias.
- Quadro e lista; busca, filtro por etapa/responsável/prazo/previsão/moeda/perda, ordenação e paginação no servidor.
- Mudança de etapa com validação das transições e registro de histórico. Oportunidade aberta exige próxima ação, prazo e data estimada de fechamento. Ganho exige valor, moeda e data real; perda exige motivo e categoria. Etapas terminais não reabrem pelo fluxo normal.
- No quadro, os cabeçalhos mostram a soma do valor das oportunidades por etapa e moeda, incluindo ganhos e perdas na visão “Todos”. Moedas diferentes não são convertidas nem somadas entre si; oportunidades sem valor ou moeda ficam fora do total.
- Detalhe de oportunidade com histórico, conversas/contexto, compromissos, atividades e propostas. A transferência de responsável é limitada a oportunidades abertas e auditada.

### Inbox ligado ao CRM

- Conversa pode iniciar oportunidade ou retorno associado ao lead correto.
- Contexto de conversa ligado à oportunidade preserva resumo, fatos confirmados e lacunas.
- Gerar resumo com IA é opcional; falha do provider não deve impedir o preenchimento manual nem ser apresentada como sucesso.

## 3. Limites e parâmetros de dados

| Recurso | Limite atual identificado | Efeito |
| --- | --- | --- |
| Página de oportunidades | API aceita `limit` entre 1 e 100; padrão da API 100; UI começa com 50 | Paginação é server-side. |
| Busca no pipeline | Até 200 caracteres | Busca por conta, contato, e-mail, telefone, oportunidade, próxima ação ou responsável. |
| Propostas | Valor positivo com até 12 dígitos inteiros e 2 decimais; moeda ISO alpha-3; envio não pode ser futuro | A proposta é versionada e vinculada à oportunidade. |
| Próxima ação | 3–500 caracteres e data/hora com offset | O backend exige a versão esperada (`expectedUpdatedAt`) para evitar sobrescrita concorrente. |
| Transição | Motivo até 1.000 caracteres; próxima ação até 500 | Mudança sem trocar etapa também exige nota. |
| Relatório de funil | Intervalo de datas inclusivo e opcionalmente uma linha de negócio | Não há máximo de duração imposto no schema atual. Carteira/aging são retratos atuais; fechamentos e eventos usam o período. |
| Visões operacionais | “Parada” usa mais de 7 dias desde a última mudança de etapa | É um limite fixo no código, não uma política configurável. |

Se qualquer limite for alterado, atualizar simultaneamente o schema Zod/backend, client tipado, controles de UI, documentação e eventual migration. Não criar limites divergentes entre a página e endpoint.

## 4. Dicionário dos indicadores atuais

| Indicador | Fórmula/fonte | Período e leitura correta |
| --- | --- | --- |
| Oportunidades abertas | Contagem de oportunidades fora de `won` e `lost` | Retrato atual no escopo de organização/linha; não é o total histórico do período. |
| Valor aberto | Soma de `amount` por moeda, apenas para oportunidades abertas com valor e moeda | Sem câmbio/conversão e sem probabilidade ponderada. Sem valor/moeda é reportado à parte. |
| Valor por etapa no quadro | Soma de `amount` agrupada por etapa e moeda, seguindo a visão e os filtros ativos | Retrato do quadro; sem conversão cambial. Valores de ganhos/perdas aparecem na visão “Todos”; oportunidades sem valor/moeda não entram na soma. |
| Previsão | Soma do valor aberto por categoria (`pipeline`, `best_case`, `commit`, `omitted`) e moeda, quando a data estimada cai no período | Não ponderada por probabilidade; valores permanecem separados por moeda. |
| Ganhos/perdas e taxa de ganho | Fechamentos com data real no período; taxa = ganhos / (ganhos + perdas) | Só decisões fechadas entram no denominador. Mostra o resultado da janela, não conversão de uma coorte. |
| Aging da etapa | Hoje menos `stage_changed_at`, agrupado em 0–7, 8–14, 15–30 e >30 dias | Só oportunidades abertas; retrato atual, independente do período de fechamento selecionado. |
| Pendências operacionais | Oportunidades abertas sem próxima ação + oportunidades abertas vencidas; taxa = essa soma / carteira aberta atual | Os grupos são disjuntos porque prazo nulo não pode estar vencido. Mostra quantidade e taxa da carteira; a soma não é uma contagem histórica de risco. “Paradas” é outro sinal. |
| Leads por estado | Contagem atual de leads por status | Retrato atual no escopo; não filtrar pelo período de criação. |
| Tendência diária | Leads/oportunidades por criação; ganhos/perdas por data real de fechamento | Dias de operação em `America/Sao_Paulo`. Não é conversão da mesma população. |
| Coorte de leads | Leads criados por dia como denominador; transições para resposta/SDR e oportunidade observadas até o fim do período | Coortes recentes têm menos tempo de acompanhamento. Conversões posteriores ao fim do período não entram. |
| Desempenho por responsável | Carteira atual e ganhos/perdas fechados no período, agrupados pelo owner atual | A API bloqueia transferência de oportunidades terminais; portanto, no fluxo normal, o owner atual é o owner no fechamento. Se essa regra mudar, será necessário preservar atribuição histórica antes de permitir transferência pós-fechamento. |
| Handoff até primeira atividade | Média entre aceite e primeira call/meeting/email/message posterior registrada manualmente ou mensagem outbound humana com entrega reconhecida | Não mede tempo até resposta do lead nem garante que toda atividade externa tenha sido capturada. Mostra aceitos, com atividade e pendentes. |

Cada painel deve manter visível se apresenta **retrato atual** ou **eventos dentro do período**, além da linha de negócio, moeda e horário de atualização. Valores zero, indisponíveis e sem preço não podem ser tratados como equivalentes.

## 5. Ajustes priorizados

### Concluído neste slice

- As seis contagens das abas de pipeline passam a vir agregadas no endpoint de resumo (`viewCounts`), em vez de disparar seis chamadas de listagem com `limit=1` a cada atualização. A consulta mantém os filtros, tenant e escopo de linha/responsável e preserva as definições atuais de cada aba.
- O snapshot atual de oportunidades abertas permite navegar para a lista do Pipeline filtrada pela etapa selecionada e pela mesma linha de negócio. O drill-down de aging por faixa permanece pendente: a lista não expõe filtro temporal exato por tempo na etapa.

### Próximos itens

1. **Gerador de propostas:** hoje o closer anexa um PDF pronto e registra os metadados da versão. Templates por linha, pré-preenchimento da identidade comercial, geração/preview de PDF, snapshots imutáveis e revisão assistida por IA estão especificados em [`16_gerador_propostas.md`](16_gerador_propostas.md); ainda não implementados.
2. **Timeline comercial unificada:** tarefas recentes do lead vinculado à oportunidade já aparecem na timeline, identificadas como tarefas do lead e limitadas às 50 mais recentes. Não são incluídas notas de conclusão nem resumo de conversa. As versões de proposta enviadas também aparecem com valor/moeda, modelo de cobrança, data e autor; o PDF permanece para download na aba Propostas. Ainda falta agregar eventos da conversa e handoffs por conta/oportunidade sem duplicar eventos.
3. **Drill-down dos indicadores:** completar o detalhe das faixas de aging e dos demais números com os registros que os compõem e os mesmos filtros/autorização do relatório. Exibir fórmula, população/denominador, período, escopo e moeda.
4. **Política de envelhecimento:** tornar o limite de sete dias uma configuração versionada por pipeline/etapa, mantendo padrão de sete dias até existir política explícita.
5. **Janela dos relatórios:** medir volume/latência real antes de impor duração máxima; adicionar agregações por período maior apenas com definição de calendário e retenção.
6. **Histórico de owner se a regra mudar:** atualmente transferências pós-fechamento são bloqueadas. Se forem permitidas no futuro, registrar owner no fechamento/eventos com tempo efetivo antes de mudar a regra.
7. **Erros de IA no Inbox:** manter falha tipada e não transformar erro do provider em erro genérico 500; preservar resumo manual e diagnóstico redigido.

## 6. Critérios de aceitação para evolução

- Um indicador tem fonte canônica, fórmula, denominador, janela, timezone, moeda, filtros, escopo de acesso e tratamento para dados ausentes documentados.
- Drill-down reproduz a contagem/valor do indicador para o mesmo filtro e respeita tenant, membership e linha de negócio no backend.
- Listas mantêm limite máximo, paginação, busca/ordenação no servidor e filtros ao trocar de página.
- Transferências e mudanças de etapa preservam histórico suficiente para relatórios retrospectivos.
- A integração Inbox → lead → oportunidade → tarefa pode ser seguida sem depender de vínculo implícito ou inferido por nome.
