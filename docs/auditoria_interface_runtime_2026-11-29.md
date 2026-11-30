# Auditoria visual e funcional do 30Sales

Data: 29/11/2026  
Ambiente: aplicação autenticada em produção (`sales.3035service.com`), organização 3035 Group.  
Método: navegação e interação manual no Chrome; conferência de árvore de acessibilidade, estado renderizado e console. Não foram enviados textos, apagadas mensagens, alteradas configurações, criados registros ou acionadas integrações externas.

## Escopo e cobertura

Inventário realizado nas páginas acessíveis pelo menu e suas abas/áreas principais:

| Área | Resultado da navegação / comportamento observado |
| --- | --- |
| Hoje | Carrega. No contexto atual não há número atribuído; mostra orientação para falar com gestor, KPIs zerados e filas vazias. Atualização disponível. |
| Tarefas | Abas Vencidas, Hoje e Próximos 7 dias; busca, ordenação e paginação visíveis. A aba Hoje está vazia. |
| Inbox | Lista, busca, filtros, histórico, composição, ações por mensagem, reações e estados de leitura inspecionados. Os envios e exclusões não foram executados. |
| Leads e fila | Tela carrega com zero leads; filtros e colunas ordenáveis disponíveis, além de ações de adicionar, campanhas e prévia SDR. Ações que criariam dados não foram executadas. |
| Contas | Tela carrega sem contas e sem segmentos. Busca, filtros, ordenação, paginação e gestão de segmentos estão disponíveis; não havia registros para testar ações em itens. |
| Central do closer | Cards, filtros, ordenação e fila verificados. “Conversas sem leitura” abre o filtro correspondente; os totais permanecem no estado observado. |
| Passagens para closer | Abas Na fila, Aceita pelo closer e Devolvida; todas vazias. Busca, ordenação e paginação aparecem. |
| Pipeline CRM | Alternância quadro/lista, abas de carteira, busca, ordenação e filtros disponíveis. Sem oportunidades abertas no contexto atual. |
| Canais WhatsApp | Dois canais listados, ações operacionais e separadores Geral/Monitoramento/eventos inspecionados. Não reconfigurei, desabilitei nem transferi canais. |
| Assistente | Configuração e campos visíveis; formulário não foi alterado ou salvo. Texto privado do prompt não foi copiado para este relatório. |
| Prazos do closer | Campos de prazo e notificações visíveis; sem alterações. |
| Pipelines e etapas | Abas de pipelines e etapas; etapas existentes e controles de ordenação/criação visíveis. Nenhuma alteração. |
| Linhas de negócio | Abas de visão geral, equipe e dados/status; controles de configuração visíveis. Nenhuma alteração. |
| Relatórios | Visão geral, Atividade diária, Leads, Pipeline e Uso de IA. Filtros do período e tabelas inspecionados; há dados do período em uso de IA. |
| Auditoria | Filtros por ação, registro e período; ordenação, paginação e histórico de eventos carregam. Um evento `conversation.marked_read` aparece para a conversa que ainda continuava visualmente não lida no Inbox. |
| Importações | Prévia de CSV, origem, linha, seleção de arquivo e análise; nenhum arquivo foi enviado. A página informa limite de 100 registros e que a prévia não grava dados. |
| Equipe e acessos | Dois membros listados; a área de convites exibe “Não foi possível carregar os convites”. Convites e remoções não foram executados. |
| Administração da plataforma | Abas Empresas, Integração e Uso de IA. Lista de empresas, configuração mascarada de integração e consumo exibidos; sem alterações nem testes externos. |

### Cobertura por tamanho de tela

- Desktop: navegação e conteúdo das páginas listadas inspecionados no Chrome.
- Tablet (768 px) e celular (390 px): inspeção visual específica e interações responsivas concentradas em Inbox e Central do closer, onde foi possível reproduzir os problemas listados abaixo. Outras telas ainda precisam de passagem visual explícita nesses dois tamanhos; este documento não afirma validação responsiva individual de todas as páginas.
- Alinhamento vertical e horizontal avaliado em cabeçalhos, navegação, cards, tabelas, timeline e área de resposta nas telas com evidência responsiva.

## Achados para correção

### P1 — Inbox não conclui visualmente a leitura da conversa

**Evidência:** abrir uma conversa com mensagens não lidas e chegar ao fim não removeu o separador “Mensagens ainda não lidas”, o destaque/bolinha verde na lista, nem reduziu o contador do Inbox (141 no momento observado). Ao sair e reabrir, foi necessário rolar novamente até o fim. A tela de Auditoria registrou `conversation.marked_read` para essa conversa, mostrando divergência entre o evento de leitura e o estado apresentado pelo Inbox.

**Impacto:** sinaliza trabalho pendente depois de lido e obriga a pessoa a repetir a rolagem; o contador agregado também não acompanha a ação.

**Correção sugerida:** rastrear o cursor de leitura retornado pelo servidor e a sincronização/revalidação do resumo da lista; remover o divisor e marcador somente quando a última mensagem não lida estiver visível, atualizar contador sem duplicar decremento e preservar o cursor ao voltar à conversa. Revalidar em duas conversas e em duas sessões/usuários.

**Atualização — corrigido no código:** a causa era a divergência entre a ordem visual (`occurredAt`) e a ordem do cursor/consulta de não lidas (`createdAt`). Backend e teste de regressão agora usam a ordem da timeline; registros antigos sem ID de cursor mantêm compatibilidade. Build e teste e2e em PostgreSQL local isolado passaram. Commit `5bf565b` está em `main`. Falta validar o ciclo visual completo com frontend + API integrados em ambiente de teste e, após publicação autorizada, confirmar em runtime. A bolinha, divisor e contador são derivados da mesma consulta de conversas não lidas.

### P1 — Cabeçalho e layout do Inbox se sobrepõem ou cortam conteúdo em tablet/celular

**Evidência:** em 390 px, os controles do cabeçalho (empresa/linha de negócio) se sobrepõem. Em 768 px, o painel da conversa e controles/compositor ficam cortados horizontalmente. A disposição empilhada da lista e conversa exige rolagem vertical extensa.

**Impacto:** oculta contexto e ações e dificulta responder sem alternar rolagem ou perder a orientação.

**Correção sugerida:** reorganizar os seletores e ações do shell em linhas fluidas; em telas estreitas, tratar lista/conversa como navegação entre painéis e manter compositor e cabeçalho da conversa dentro da viewport, sem overflow horizontal da página.

### P1 — Webhook divergente em canal marcado como conectado

**Evidência:** Monitoramento mostra o canal `thomas_teste` conectado, mas também alerta “Configuração do webhook divergiu. Reconfigure para voltar a receber eventos.”

**Impacto:** a indicação de conectado pode sugerir operação normal embora eventos inbound não estejam chegando com confiabilidade.

**Correção sugerida:** corrigir a configuração do webhook fora desta auditoria e ajustar o estado do canal para destacar a falha de recebimento junto do estado de conexão. Não foi feita reconfiguração em produção.

**Investigação do código — 29/11/2026:** `connected` e `drifted` vêm de verificações independentes. `connected` consulta `/instance/connectionState/{instance}`; `webhookConfigurationStatus` consulta `/webhook/find/{instance}` e compara URL formada com `FRONTEND_URL`, header secreto, flags e a lista inteira de eventos. A tela já exibe o resultado de webhook separadamente da conexão. Portanto, “conectado + configuração divergente” significa que a sessão WhatsApp está ativa, mas a configuração consultada não coincide com o contrato esperado; não prova por si só se houve entrega de eventos. O recebimento deve ser confirmado pelos eventos Evolution registrados pelo 30Sales e por resposta de aceite do endpoint.

**Atualização da versão — 29/11/2026:** o usuário confirmou Evolution `2.3.8`. A release corrige mensagens Baileys que podiam parar de chegar ou chegar atrasadas; isso não demonstra, por si só, falha ou sucesso do webhook. O relato de configuração perdida após restart citado em hipótese anterior refere-se à `2.4.0-rc2`, portanto não explica a instalação informada.

**Hipóteses ainda abertas:** (a) a configuração foi alterada ou apagada no Evolution; (b) `FRONTEND_URL` em runtime não corresponde ao host público que encaminha `/api/v1`; (c) a comparação estrita marca divergência porque a versão do Evolution normaliza/omite campos ou retorna um conjunto de eventos diferente. A documentação Evolution confirma que `/webhook/find/{instance}` retorna a configuração efetiva; há também relato público de perda da configuração após restart numa versão `2.4.0-rc2`, mas não há evidência de que esse seja o runtime deste canal. Para concluir sem expor segredo, faltam versão do Evolution, URL/flags/eventos do `find` com valores sensíveis removidos, origem pública do `FRONTEND_URL` (somente host) e eventos recentes recebidos pelo 30Sales. Nenhuma chamada a provedor, reconfiguração ou alteração em produção foi feita.

### P1 — Total de mensagens sem custo estimado e tokens zerados no consumo de IA

**Evidência:** a tela de uso de IA informa 32 execuções, 32 chamadas sem estimativa de custo, custo “—” e tokens de entrada/saída zerados no período. O relatório de uso de IA também registra execuções e falhas, com custo estimado zero.

**Impacto:** não é possível avaliar custo nem consumo de tokens apesar de haver execuções reais.

**Correção sugerida:** verificar gravação de tokens e tabela de preços/modelos no backend; separar claramente “sem telemetria” de “zero consumo” e explicar chamadas sem preço conhecido.

### P2 — Cards e tabela da Central do closer excedem viewport estreita

**Evidência:** em 390 px há rolagem horizontal; cards, cabeçalho e tabela ficam mais largos que a área visível. Em 768 px a navegação lateral também reduz a área útil e a tabela fica cortada.

**Impacto:** colunas e ações dependem de rolagem horizontal e deixam de ser comparáveis de imediato.

**Correção sugerida:** reorganizar cards em uma coluna no celular e transformar cada linha em cartão com campos prioritários e ação acessível. Em tablet, usar tabela com colunas essenciais ou recolher a navegação lateral.

### P2 — Erro 503 ao carregar avatar do Inbox

**Evidência:** o console registrou uma resposta HTTP 503 em uma requisição de avatar de conversa. O restante da tela continuou carregado.

**Impacto:** imagem de perfil pode falhar e gerar erro repetido no console.

**Correção sugerida:** confirmar a causa no endpoint/storage e garantir fallback estável sem repetição agressiva de requisições.

### P2 — Convites da equipe não carregam

**Evidência:** Equipe e acessos lista membros, mas a seção Convites mostra “Não foi possível carregar os convites”.

**Impacto:** administradores não conseguem conferir convites pendentes por essa tela.

**Correção sugerida:** inspecionar a chamada de convites e exibir um estado de erro acionável com opção de tentar novamente e manter os membros já carregados.

### P2 — Importação disponível sem fonte segura observada para validar o fluxo completo

**Evidência:** a tela aceita arquivo CSV e avisa que a prévia não grava dados, mas não havia arquivo de teste preparado. O fluxo não foi avançado.

**Impacto:** deduplicação, validações por linha, mensagens de erro e confirmação não foram auditadas em runtime.

**Próximo passo:** repetir em ambiente de teste com CSV sintético e verificar análise, duplicatas, confirmação, estado final e responsividade antes de liberar correções.

## Comportamentos verificados

- Filtros e ordenação da Central do closer atualizam a fila; “Aguardando seu aceite” pode apresentar lista vazia sem quebrar a tela.
- Busca, filtros, colunas ordenáveis e paginação aparecem nas listagens de Leads, Contas, Tarefas, Passagens, Pipeline e Auditoria.
- Abas dos relatórios e da administração da plataforma trocam o conteúdo exibido.
- A página de Auditoria apresenta eventos recentes e controles de paginação; leitura registrada é evidência útil para investigar o defeito do Inbox.
- Navegação entre as áreas principais não produziu erro visível de carregamento além dos pontos registrados.

## Limites desta auditoria

- A aplicação auditada é produção e contém dados reais. Nenhuma mensagem foi enviada, nenhuma mensagem ou registro foi apagado, e nenhuma configuração ou canal foi alterado.
- Listas vazias limitaram a verificação de detalhes de edição e estado de registros em Hoje, Tarefas, Leads, Contas, Passagens e Pipeline.
- Convites, importação confirmada, cadastro/edição, envio de mensagem, anexos e ações irreversíveis não foram executados.
- A cobertura visual responsiva detalhada está concentrada em Inbox e Central do closer; páginas restantes precisam de revisão explícita em 768 px e 390 px, incluindo alinhamento, overflow, foco/teclado e rolagem.
- A contagem de 141 não lidas e os dados de IA representam o momento da observação e podem mudar.

## Próxima sequência recomendada

1. Validar o ciclo corrigido de leitura do Inbox com frontend e API integrados em duas conversas e, se possível, dois usuários; depois confirmar após publicação autorizada.
2. Corrigir cabeçalho do shell e composição dos painéis Inbox para tablet/celular.
3. Tratar a divergência do webhook e confirmar recebimento de eventos de forma controlada.
4. Investigar custo/tokens sem estimativa no consumo de IA.
5. Resolver carregamento de convites e avatar 503.
6. Fazer uma rodada responsiva por cada rota e seção restante, depois validar fluxos de escrita em ambiente de teste com dados sintéticos.

## Passagem local com seed sintético — 29/11/2026

Esta passagem é independente da auditoria de produção acima. Ambiente: frontend e API locais, organização descartável **Acme Brasil (dados de demonstração)**, usuário UX Demo e registros sintéticos. Não foram feitas mutações, envios, uploads, exclusões ou ações operacionais com efeito externo.

### Rotas abertas

As rotas abaixo foram abertas e o título/estado renderizado foi conferido no browser; a navegação por si só não equivale a uma validação de todos os botões e fluxos internos.

| Área | Rota | Resultado observado |
| --- | --- | --- |
| Hoje | `#/today` | Carregou com métricas e conteúdo do seed. |
| Central do closer | `#/closer` | Carregou 534 itens/22 páginas; painel parcial e cards de indicadores sem valores devido a falha de API descrita abaixo. |
| Prazos do closer | `#/settings/closer-sla` | Carregou. |
| Pipelines e etapas | `#/settings/pipeline` | Carregou. |
| Leads e fila | `#/leads` | Carregou com 250 leads; paginação de 10 páginas. |
| Contas | `#/accounts` | Carregou com 250 contas; paginação disponível. |
| Canais WhatsApp | `#/settings/channels` | Carregou. Nenhum canal foi habilitado/reconfigurado. |
| Assistente | `#/settings/assistant` | Carregou. Nenhuma configuração foi salva. |
| Passagens para closer | `#/handoffs` | Carregou; nenhuma passagem foi aceita/devolvida. |
| Pipeline CRM | `#/pipeline` | Carregou. |
| Relatório do funil | `#/reports/funnel` | Carregou. |
| Auditoria | `#/settings/audit` | Carregou. |
| Importações | `#/settings/imports` | Carregou; nenhum arquivo foi selecionado/enviado. |
| Equipe e acessos | `#/settings/team` | Carregou. Nenhum convite/alteração de acesso foi feito. |
| Linhas de negócio | `#/settings/business-lines` | Carregou com quatro linhas. Nenhuma alteração foi feita. |
| Tarefas | `#/tasks` | Carregou com 9 tarefas do dia e paginação/ordenação; aba Vencidas mostrou 84 itens em aberto. Nenhuma tarefa foi concluída. |
| Inbox | `#/inbox` | Carregou com 250 conversas e histórico; ações de mensagem e envio permaneceram sem execução. |

### Tamanhos e alinhamento

- Celular: viewport responsivo confirmado em 390 px. A captura de Tarefas mostrou o cabeçalho da organização e da linha de negócio sobrepostos no topo. No Inbox, lista e conversa aparecem empilhadas, alongando a página; a área de resposta fica abaixo do histórico e exige rolagem. A tela não foi validada em aparelho físico.
- Tablet: viewport responsivo confirmado em 768 × 1024 px na Central do closer. O layout foi aberto, mas a captura visual não ficou utilizável porque o DevTools redimensionou o preview durante a interação. Portanto, o relatório não considera tablet visualmente aprovado/reprovado nesta passagem.
- A navegação das 17 rotas acima foi percorrida em viewport estreito, mas a inspeção visual detalhada em 390 px foi feita apenas em Tarefas e Inbox. Não se afirma cobertura visual individual de todas as páginas em cada breakpoint.
- Em Tarefas, a hierarquia de título, botão principal, abas, busca e tabela/cartões estava legível; o problema observado é a sobreposição no shell superior. No Inbox, filtros e paginação são acessíveis, mas a apresentação empilhada é extensa para retornar ao histórico/compositor.

### Falhas técnicas observadas

- Central do closer repete `GET /api/v1/handoffs?status=accepted&limit=100&offset=0` com HTTP 500. A UI mantém a tabela (534 registros), mas mostra `Parte da fila não carregou` e indicadores como `—`. Ao encerrar o backend local, o stack trace identificou `TypeError: row.firstActivityAt?.toISOString is not a function` em `dist/src/handoffs/handoffs.repository.js` dentro de `mapHandoff`. O dado retornado para `firstActivityAt` não é uma instância de `Date`, mas o mapper assume que seja. É uma falha reproduzível no backend local em execução; corrigir a conversão no mapper e confirmar se a versão compilada corresponde ao fonte.
- Chamadas de avatar sintético podem responder 404 porque o seed não inclui arquivos de mídia de perfil; conferir se o fallback visual é estável e evitar retry/log repetitivo.
- DevTools reportou muitos “Issues” provenientes principalmente de extensões do Chrome (ex.: erros `OperationError` em `chrome-extension://...`). Esses não foram atribuídos ao produto. Também aparecem avisos informativos do React DevTools/i18next.

### Controles e segurança do teste

- Paginação/ordenação foram conferidas nas listas com volume (Leads, Contas, Tarefas, Inbox e closer). A aba “Vencidas” em Tarefas foi acionada como filtro somente de leitura.
- Botões de concluir tarefa, aceitar/adiar/concluir passagem/evento, enviar mensagem, atribuir, salvar configurações, convidar/remover membro, importar/confirmar CSV e excluir não foram acionados. Esses fluxos precisam de teste específico com registros descartáveis e observação do estado posterior.
- Resultado desta passagem: ampla navegação funcional inicial no desktop existente e nas rotas no viewport estreito, mas auditoria visual responsiva completa de todas as telas e validação de todos os botões continuam pendentes. Resolver primeiro o HTTP 500 do endpoint de passagens e o cabeçalho móvel sobreposto.

### Atualização da falha de passagens — 29/11/2026

- O mapper em `handoffs.repository.ts` agora aceita `firstActivityAt` como `Date` ou string retornada pela consulta agregada e normaliza o valor para ISO antes de construir o DTO.
- O `EXISTS` que alimenta `isHiddenForUser` foi tipado explicitamente como booleano em `src/inbox/inbox.repository.ts`; `npm run build` do backend passou.
- Nota histórica: naquele momento a correção não estava confirmada. A validação posterior desta mesma auditoria, registrada na seção “Auditoria visual e funcional local”, confirmou respostas HTTP 200 e renderização de dados com o seed descartável.

## Fechamento do inventário de diagnóstico — 29/11/2026

O inventário abaixo reúne as ocorrências confirmadas até aqui e separa correção no código de confirmação em runtime. “Pendente” significa que ainda exige evidência controlada; não autoriza alteração ou teste em produção.

| ID | Achado | Situação atual | Próxima evidência necessária |
| --- | --- | --- | --- |
| D01 | Inbox não limpava divisor de não lidas, bolinha e contador ao chegar ao fim/reabrir | Corrigido e enviado à `main` em `5bf565b`; build e teste e2e local isolado passaram. UI integrada ainda não foi validada | Testar duas conversas e dois usuários com frontend + API integrados; confirmar badge, bolinha, divisor e restauração após reabrir |
| D02 | Seletores do shell se sobrepõem em celular; Inbox exige rolagem longa e pode cortar controles em tablet | Passagem em 390/768/Desktop confirma Inbox empilhado no celular; nas tarefas anteriores o shell mobile tinha sobreposição. Há também cortes/clipping nas telas documentados abaixo | Corrigir os problemas responsivos discriminados abaixo e repetir capturas por rota |
| D03 | `GET /handoffs` retornava 500 por `firstActivityAt.toISOString()` | API validada em runtime no container descartável `30sales-ux-audit-db`: `accepted` retornou 65 e `returned` 25, sem mistura de status. Todos os 90 registros tinham conteúdo necessário; devolvidos tinham motivo de retorno. Paginação completa (7 + 3 páginas de 10) sem IDs duplicados/omitidos; totais e IDs coincidem com `/handoffs`, e a última página retorna `hasNextPage: false`. | Falta conferir visualmente os filtros/cards/controles da tela: browser automation ficou indisponível nesta sessão. Nenhuma ação de aceitar/devolver foi acionada. |
| D04 | Indicador de canal conectado coexistia com webhook Evolution divergente | Evolution 2.3.8 confirmada; UI esclarece que conexão não comprova recebimento. Nenhuma reconfiguração foi feita | Conferir `GET /webhook/find/{instance}` redigido, host público e evento recente aceito pelo 30Sales |
| D05 | Uso de IA mostrava execuções sem custo/tokens | Painel separa concluídas, falhas e pendentes; somente execuções concluídas entram em tokens/custo. Telemetria ausente aparece indisponível e é contada separadamente. Build backend/frontend passou; validação de dados reais autorizados ainda pendente | Conferir distribuição por status/modelo no banco autorizado; validar Haiku 5.5 em staging |
| D06 | Erro 503/404 em avatar e falta de fallback comprovado com mídia ausente | Fallback confirmado no código; resposta visual e repetição após 503 continuam pendentes de runtime | Com sessão local, provocar avatar ausente e erro de imagem; confirmar ícone estável e observar requests após remount |
| D07 | Equipe mostra falha ao carregar convites | Estado de erro e botão “Atualizar” já existem; causa do erro original segue sem confirmação | Com sessão local, capturar status/código da chamada de convites e validar sucesso, erro e retry usando convite sintético |
| D08 | Importação CSV não percorreu prévia até o resultado | Pendente | Rodar CSV sintético com válidos, inválidos e duplicados; conferir prévia e confirmação no banco descartável |
| D09 | Ações de escrita não foram exercitadas em todas as áreas | Pendente | Validar botões com registros descartáveis: tarefa, passagem/evento, pipeline, configuração, convite, importação e Inbox; observar estado posterior sem envio real |
| D10 | Cobertura responsiva individual não existe para todas as rotas | Pendente | Passar cada rota/aba em desktop, tablet e mobile e registrar cortes/alinhamento vertical e horizontal |

### Evidência adicional dos logs de produção enviados pelo usuário

- 09:39:24: migrations concluídas e Nest iniciou com sucesso. Isso comprova inicialização, não saúde de todas as integrações.
- 09:44:08, 11:35:08, 14:38:10 e 15:17:02: quatro `ASSISTANT_MODEL_HTTP_400`, `model_configuration`, `retryable:false`, em eventos distintos; foram para revisão. A categoria é inferida pelo código buscando “model” na mensagem do provider, não é uma classificação estruturada. Não há modelo ou texto de erro nos logs, portanto os logs isolados não provam qual parâmetro foi rejeitado.
- **Diagnóstico local de tokens/custo — 29/11/2026:** a resposta de uso só grava tokens após sucesso da geração. Uma falha HTTP antes da resposta deixa tokens e custo nulos; o worker marca a execução como `failed`. A consulta da visão de plataforma agrega todos os status, transforma soma de tokens nulos em `0` e conta custo nulo como “sem preço”; por isso falhas podem aparecer como execuções sem preço e tokens zero. O relatório diário preserva agrupamento por status, mas também mostra zero para campos nulos. Os trechos de log confirmam quatro falhas, mas não permitem afirmar se são todas as 32 execuções observadas; para isso falta conferir quantidade e status por modelo no banco autorizado.
- **Haiku 5.5:** documentação oficial confirma o ID `claude-haiku-5-5` e preços de $0.10/$0.50 por milhão de tokens até 100 mil, e $0.50/$2.50 acima desse limite. A tabela local usa esses mesmos valores; o payload atual envia o ID literal e omite `output_config.effort` para Haiku. Isso corrige a incompatibilidade conhecida no código, mas ainda não foi validado em staging, e a resposta 400 fornecida não revela se o provider rejeitou o esforço antigo ou outra configuração. Não houve chamada Anthropic neste diagnóstico.
- 10:54:20: um anexo de áudio passou por download, S3 e finalização no banco.
- 13:26–13:28: anexo de vídeo falhou ao ler a resposta do provider (`response_read_error`), repetiu até cinco tentativas e abriu circuit breaker; resultado `MEDIA_PROVIDER_UNAVAILABLE`. Investigar tamanho/tempo de resposta e coordenação do retry com o circuito. A imagem e o sticker próximos desse evento foram concluídos.
- Esses dados pertencem à produção; nenhuma carga de seed, chamada manual, reconfiguração de canal ou teste de envio foi feita nesse ambiente.

### Auditoria visual e funcional local — 29/11/2026

Passagem com Playwright no frontend/API locais e no banco descartável com seed sintético. Foram abertas as 17 áreas listadas acima nos viewports desktop (1440 px), tablet (768 px) e mobile (390 px). Não houve exceções JavaScript nem respostas HTTP 5xx nas navegações auditadas. Foram observados 404 de avatar para imagens sintéticas ausentes. O ambiente do seed tem números/canais simulados inativos e sem credenciais; por segurança, não há WhatsApp sincronizado de verdade.

| Área | Achado de layout/funcionalidade |
| --- | --- |
| Leads e fila | Tabela interna de 827 px em tablet/mobile, cortando a leitura das colunas no viewport estreito. |
| Contas | Tabela interna de 890 px; no mobile, colunas e ações ficam espremidas e textos quebram em várias linhas, tornando a leitura impraticável. |
| Central do closer | Tabela interna de 665 px no mobile; conteúdo e filtros ficam comprimidos/cortados. |
| Canais WhatsApp | Tabela interna de 940 px no tablet e 829 px no mobile, sem adaptação visível ao viewport. |
| Linhas de negócio | Overflow horizontal do documento até 484 px no mobile; ações “Configure”/“Review” ultrapassam o limite do viewport. |
| Relatórios | Overflow horizontal de 493 px no mobile, causado pela tabela acessível oculta (sr-only) com 476 px de largura. O conteúdo visível do gráfico cabe. |
| Importações | Overflow horizontal em todos os viewports: 1750 px no desktop, 1010 px no tablet e 426 px no mobile. O input de arquivo recebe largura de 100vw e empurra o documento. |
| Auditoria | Tabela interna de 770 px no mobile; IDs/colunas ficam truncados e os dados formam linhas muito altas. |
| Inbox | No mobile, lista e conversa ficam empilhadas; sobra pouco espaço vertical para o histórico enquanto o cabeçalho, busca e compositor ocupam a tela. |

Os demais documentos não tiveram overflow horizontal do documento nos tamanhos medidos; isso não significa aprovação visual de cada componente ou ação. A inspeção visual confirmou diretamente os cortes descritos em Contas, Central do closer, Linhas de negócio, Relatórios, Importações, Auditoria e Inbox. Capturas temporárias estão em `/private/tmp/30sales-audit/` e não foram adicionadas ao repositório.

### Controles e fluxos

- Abas de Canais (Canais/Monitoramento), Pipelines (Pipelines/Etapas), Linhas de negócio (Visão geral/Equipe/Detalhes) e Relatórios (Visão geral/Atividade diária/Leads/Pipeline/IA) foram clicadas e trocaram de estado sem erros de página.
- Paginação e filtros de leitura foram exercitados nas listas volumosas. A rota de Passagens do closer carregou dados e ambas as chamadas de lista/página responderam 200.
- O menu de três pontos das mensagens abre dentro da área do histórico; opções visíveis: copiar, informações, selecionar e apagar para mim. Nenhuma ação destrutiva foi executada.
- A leitura do Inbox não foi concluída: 25 conversas aparecem no filtro Não lidas; após abrir uma conversa e rolar `.inbox-messages` até o limite (31/763 px), a conversa selecionada ainda mantinha `unread` e o número total de linhas não lidas permaneceu 25. A verificação não capturou a resposta HTTP de leitura, portanto investigar se o scroll interno está sendo consumido/ancorado por outro elemento e se o evento de leitura confirma.
- O seletor de emoji/reação não foi alcançado porque não havia menu de reação renderizado; os canais sintéticos estão inativos. Envio, sincronização, convites, exclusões, importação/commit e mutações comerciais ficaram sem teste por seus efeitos, ainda que usando seed.

### Próximas correções visuais sugeridas

1. Fazer tabelas de Leads, Contas, Central do closer, Canais e Auditoria usáveis no mobile: cartão responsivo ou rolagem horizontal contida com indicação clara, preservando ações e cabeçalho.
2. ~~Remover o overflow do input de arquivo em Importações e da tabela acessível oculta em Relatórios.~~ Corrigido localmente: o input oculto e as tabelas semânticas usam clipping de 1 px e não participam da largura do documento. Build Vite passou; falta confirmar visualmente nos viewports desktop/tablet/mobile.
3. Ajustar quebra/alinhamento dos botões de Linhas de negócio e dimensionamento da tabela no closer.
4. Reprojetar a composição móvel do Inbox para dar área estável ao histórico e ao compositor sem exigir rolagem da página inteira.
5. Validar fluxo de leitura com captura da chamada `/read`, divisor, bolinha, contador e restauração do histórico.
6. Depois dos ajustes, repetir cada rota nos três tamanhos e executar fluxos de mutação exclusivamente em registros descartáveis; não testar provider nem número real nessa etapa.

## Avaliação complementar dos logs de produção — 29/11/2026

Escopo: leitura dos trechos fornecidos pelo usuário e comparação com o código presente neste checkout. Nenhum acesso, consulta ou alteração foi feito em produção.

### 1. Falhas recorrentes da assistente — prioridade alta

- Quatro eventos distintos (`eventId` diferentes) da mesma organização retornaram `ASSISTANT_MODEL_HTTP_400`, `invalid_request_error`, categoria `model_configuration` e `retryable:false`, ao longo do dia. Portanto, não são quatro tentativas transitórias do mesmo evento: cada evento elegível atingiu falha terminal e foi encaminhado para revisão humana. A resposta de fallback da aplicação deve aparecer na conversa.
- O código local agora envia literalmente o modelo solicitado `claude-haiku-5-5` e não inclui `output_config.effort` nessa chamada; Sonnet e Opus mantêm `effort: low`. A resposta HTTP 400 de produção não identifica modelo nem mensagem detalhada do provider, então a mudança remove a conversão silenciosa e a configuração de esforço potencialmente incompatível, mas não prova que essa era a causa nem que a conta aceita o ID. Confirmar em staging antes de qualquer release. [Documentação de migração da Anthropic](https://docs.anthropic.com/en/docs/about-claude/models/migrating-to-claude-4)
- A categoria `model_configuration` é extraída de uma busca textual por “model” na mensagem de erro, portanto é indicativa e não um diagnóstico estruturado do provider. Confirmar modelo efetivo por linha/perfil e revisar os parâmetros da chamada. O passo operacional seguro é reproduzir em staging com a mesma configuração; após correção, validar uma geração controlada antes de reativar automação para a organização.

### 2. Vídeos Evolution falhando ao ler o corpo — prioridade alta

- Dois anexos distintos de vídeo no mesmo canal falharam em cinco tentativas cada. Para cada tentativa registrada, as variantes `full_message` e `message_key` receberam resposta HTTP 201, mas a leitura do corpo terminou como `response_read_error` em aproximadamente 1–2,7 s. Isso aponta para interrupção/truncamento do stream depois dos headers, não para o timeout de 45 s configurado nem para uma rejeição HTTP explícita. O conteúdo/resposta do provider e causa de transporte não estão nos logs, então tamanho do vídeo, proxy, formato e queda de conexão continuam hipóteses.
- Cada variante é tentada em sequência e as falhas de transporte incrementam o breaker. O worker persistia até cinco tentativas com backoff; após o limite, o anexo ficava terminalmente `failed` e gerava notificação operacional. O breaker abre por cinco minutos após três falhas de download no processo. Os trechos mostram cinco tentativas no primeiro anexo; no segundo, a quinta falha não tem resposta do adapter, compatível com circuito aberto. Correção local: circuito aberto agora gera `MEDIA_PROVIDER_CIRCUIT_OPEN`, não uma indisponibilidade genérica; o worker persiste o anexo como pendente para tentar novamente após cinco minutos, sem encerrar só por esgotar a contagem durante a pausa do circuito. O breaker também usa a chave tenant + canal interno, impedindo que um tenant afete o circuito de outro. Build Nest e `git diff --check` passaram; sem testes.
- A imagem e o sticker do mesmo canal foram concluídos, o que mostra que o caminho Evolution/S3 funcionou para esses itens e reforça que a falha observada é específica dos vídeos/stream ou payloads, não uma indisponibilidade geral comprovada.
- Há uma diferença verificável entre os logs antigos e o código local atual: em uma tentativa final do vídeo não há log de resposta do adapter, mas o worker ainda registra `MEDIA_PROVIDER_UNAVAILABLE`. No código atual, uma chamada bloqueada pelo circuito lança `MEDIA_PROVIDER_CIRCUIT_OPEN`, é registrada com esse código e fica pendente por 300 s. Portanto, os eventos enviados não demonstram que essa correção estava ativa; é necessário confirmar o deploy que a contém antes de interpretar uma próxima ocorrência.
- Ajuste local de diagnóstico no adapter: falhas de leitura agora registram status HTTP, content type validado, `Content-Length`, bytes já lidos e código de transporte permitido. Não registra corpo, URL nem credenciais. O backend compilou com `npm run build` e `git diff --check` passou; sem testes.
- Próxima investigação em staging: correlacionar pelo `attachmentId`, consultar metadados seguros do arquivo (`sizeBytes`, duração se disponível, mime type) e logs do proxy/Evolution no instante; reproduzir com um vídeo pequeno e um maior. Os logs de produção já enviados não contêm os novos campos; eles só estarão disponíveis após publicar este diagnóstico em um ambiente e coletar uma ocorrência. Não repetir retries manualmente em produção antes de entender o stream.
- A amostra de produção mais recente enviada pelo usuário (22:57–23:29) registra quatro imagens concluídas no download, upload S3 e finalização no banco. Não há tentativa de vídeo nessa amostra. Portanto, imagem continua saudável nesse período, mas ainda não há evidência pós-ajuste para confirmar a recuperação do circuito ou do stream de vídeo.

### 3. Recibos `read` sem mensagem correspondente — prioridade média

- A reconciliação encontrou dois eventos `read`, cada um com dez tentativas e idade de 300 segundos, ainda sem mensagem outbound que corresponda ao `externalMessageId` no mesmo tenant, provider e canal. Ambos foram encerrados como `EVOLUTION_MESSAGE_STATUS_UNMATCHED`; nada foi atualizado na mensagem local (`reconciledCount:0`). IDs externos aparecem somente como fingerprints, como esperado para redaction.
- A rotina espera 60 segundos antes da primeira reconciliação, repete a cada 30 segundos e encerra após dez tentativas. Um recibo antecipado pode ser normal se a gravação outbound ainda estiver em andamento; permanecer sem correspondência após cinco minutos sugere investigar persistência do `externalMessageId`, ordem entre envio e callback, canal/instância que emitiu o recibo e duplicidade/alias de canal.
- `correlationId:null` reduz a capacidade de ligar callback, tentativa de envio e registro local. Não é suficiente para concluir que o contato leu algo incorreto: prova apenas que o webhook informou estado `read` e o matching tenant+canal+ID não encontrou uma mensagem.
- O código atual aplica recibos pendentes tanto quando a resposta do envio persiste o `externalMessageId` como quando chega o eco de mensagem outbound da Evolution. Portanto, a janela de callback chegando antes da gravação já tem reconciliação prevista; o fato de os eventos chegarem a dez tentativas sugere que nenhum desses caminhos encontrou/persistiu a combinação de organização, canal e ID externo.
- Ajuste local para as próximas ocorrências: ao esgotar as tentativas, a reconciliação faz uma busca limitada ao mesmo tenant para verificar se o ID outbound existe em outro canal. O evento de revisão agora classifica `other_channel` ou `no_outbound_in_organization`; nenhum ID bruto é adicionado ao log. Isso não altera os eventos já encerrados em produção.
- Próximo passo: para esses eventos, correlacionar fingerprints com os registros internos/provedor usando acesso restrito e sem imprimir IDs completos em logs; comparar a resposta de envio da Evolution, a gravação da mensagem e o webhook bruto já redigido. Se os casos forem isolados, registrar como recibo órfão; se recorrentes, corrigir o vínculo e revisar a estratégia de retry/matching.
- Na amostra mais recente de produção não aparece execução do `EvolutionMessageStatusReconciliationWorker`, nem novo `review_required`; ela não fornece dados adicionais para localizar os dois fingerprints antigos. A ausência dessas linhas no trecho recebido não prova que não houve execução. O diagnóstico local `matchOutcome` não pode ser aplicado retroativamente aos eventos já encerrados; os logs antigos e os recibos não foram alterados.
- O novo `matchOutcome` só aparece no log terminal emitido pelo código atualizado. Para uma nova ocorrência, guardar os campos `eventId`, `attempts`, `ageSeconds`, `channelId`, `deliveryState`, `externalMessageIdFingerprint` e `matchOutcome`; não é necessário compartilhar ID externo bruto. Para correlacionar com envio, usar `correlationId` se existir e comparar internamente o fingerprint do ID persistido. `correlationId:null` isoladamente continua inconclusivo.

### 4. Inicialização e leitura consolidada

- Migrations concluíram e o Nest iniciou/mapeou as rotas sem erro nos trechos apresentados. Isso confirma startup e aplicação das migrations, mas não readiness dos providers nem sucesso de todos os workers.
- Os itens concluídos de mídia foram baixados e armazenados no S3 e finalizados no banco. Os dois erros de vídeo foram isolados como falha terminal do anexo; os eventos da assistente foram encaminhados para revisão. Os dois recibos `read` foram arquivados para revisão sem reconciliar mensagem.
- Ordem de tratamento recomendada: (1) corrigir/confirmar incompatibilidade dos parâmetros/modelo da assistente, pois falha repetida bloqueia automação para cada entrada; (2) explicar as falhas de leitura de vídeo e evitar retries inúteis após breaker; (3) verificar se os recibos `read` órfãos são eventos isolados ou evidência de perda de vínculo de IDs.
