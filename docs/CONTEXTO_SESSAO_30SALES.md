# Continuidade da configuração inicial do SDR — 07/12/2026

## Alerta de acompanhamento para leads inbound qualificados — 01/01/2027

- A decisão de alerta do closer agora considera o histórico completo: se o lead demonstrou interesse inicial no produto e depois respondeu à qualificação com dados concretos do negócio (por exemplo, nome da escola e quantidade de alunos ou volume mensal), o agente deve enfileirar um alerta de acompanhamento ao grupo mesmo sem pedido explícito de reunião, proposta ou transferência.
- O alerta continua limitado a uma ocorrência por conversa; mensagens rotineiras isoladas não geram alerta. O código foi alterado em `assistant-language-model.service.ts`. Ainda precisa ser publicado no servidor de Dublin; nenhum deploy foi feito.

## Histórico de texto incompleto no runtime do assistente — 01/01/2027

- Os logs de Dublin mostraram `assistant_closer_monitor_decision` com `no_notify` para mensagens `unclear`/`information_request`; isso é uma decisão comercial do modelo e não prova falha na entrega. O alerta requer evidência de interesse comercial conforme as instruções do agente.
- O Inbox também mostrou a nota “Assistant could not interpret this message type (text)” embora a mensagem fosse texto. O worker agora recupera o texto do próprio evento inbound quando a cauda do histórico não termina com a mensagem do lead, registra um log técnico sem conteúdo e segue para o modelo. Sem texto utilizável, o fluxo conservador de revisão humana permanece.
- Build Nest e `git diff --check` passaram. A correção será versionada e enviada ao GitHub; ainda precisa ser publicada em Dublin para entrar em vigor.

## Criar tarefa de retorno para conversa sem lead — 01/01/2027

- Ao agendar retorno pelo Inbox, se a conversa direta tiver contato mas ainda não estiver ligada a um lead, o backend agora cria conta provisória “Empresa a identificar · <nome/telefone>”, lead de origem WhatsApp e vínculos de contato, dentro da mesma transação da tarefa. A conversa fica ligada ao novo lead; a tarefa é atribuída ao usuário que agendou. Se já houver lead único para esse contato/linha, ele é reutilizado; múltiplos leads continuam exigindo resolução explícita.
- O modal de retorno usa como padrão o usuário logado e permite escolher outro membro elegível da linha. A API lista membros por conversa e valida novamente tenant, linha ativa e papel no backend antes de atribuir a tarefa. Tenant e linha continuam sendo validados; criação do lead, vínculo da conversa, tarefa e auditoria são atômicos e idempotentes pela chave da solicitação. Builds Nest/Vite e `git diff --check` passaram. Não houve testes, commit, push ou deploy; publicação é no servidor local de Dublin.

## Autoativação do assistente em conversas inbound — 29/12/2026

- Diagnóstico em produção via Chrome: o canal `inbound` (+5551989028528) estava ativo, conectado e com webhook Evolution confirmado às 14:58; o perfil `Inbound - Ads` estava habilitado, associado ao canal e disponível 00:00–23:59. O Inbox registrou a mensagem de teste às 10:41, mas a conversa permaneceu “Assistente pausado”, sem responsável.
- Causa no backend: conversas diretas começam pausadas e `assumeConversationForAssistant` não permitia autoassumir conversa `origin=inbox` para canal `operationMode=inbound` (nem `hybrid`). O evento era encerrado antes de iniciar execução do modelo.
- Corrigido localmente para autoassumir conversas diretas inbound/híbridas, preservando bloqueio de pausa manual e comportamentos de campanha/prospecção. Adicionados quatro testes de regressão. Jest (4 testes), build Nest e `git diff --check` passaram.
- Não alterei configurações operacionais nem publiquei o backend. A conversa de teste existente pode exigir nova mensagem após a publicação, pois o evento original já foi processado. Próximo: obter autorização explícita para deploy e validar uma nova mensagem controlada.

## Persistência das sessões do simulador — 27/12/2026

- O simulador agora tem fluxo de leitura, gravação automática e exclusão no backend. Sessões guardam mensagens, observações humanas, avaliação da IA, sugestões aprovadas e a revisão do prompt; tenant, linha de negócio e perfil são validados no backend. O histórico legado de `localStorage` é migrado para o banco na primeira abertura por linha.
- Adicionada a migration Drizzle `0156_assistant_simulation_sessions.sql`; ela ainda não foi aplicada. Builds Nest e Vite passaram e `git diff --check` passou. Não foram rodados testes nem acesso ao banco.
- Próximo: aplicar a migration no ambiente de desenvolvimento e fazer uma verificação manual de criar, reabrir, avaliar e excluir sessão; decidir a política de retenção automatizada antes de guardar esse histórico em produção.

## Seleção de lead/contato no SDR random — 16/12/2026

- O worker agora procura, via consulta lateral Drizzle, leads `ready` que tenham ao menos um contato aprovado com telefone válido. Escolhe o destinatário apto priorizando contato primário e depois os mais antigos; assim um contato secundário aprovado pode ser usado se o primário não estiver apto. Filtra bloqueios/conversas antes da seleção aleatória do lead.
- A outbox persiste o `leadContactId` escolhido e a validação pré-envio confirma exatamente esse contato e telefone, ainda no tenant e linha corretos. Build Nest e `git diff --check` passaram; testes, banco/provider de produção, commit, push e deploy não foram executados.
- Próximo: validar a query com PostgreSQL compatível (a implantação anterior já apresentou erros SQL em produção), depois acompanhar logs `scheduled` → `provider_send_started` → `provider_send_completed` e confirmar conversa no Inbox. Handoff detalhado em `docs/CONTEXTO_SDR_RANDOMICO.md`.

## Exclusão de canais conectados à Evolution — 15/12/2026

- A exclusão de canal Evolution agora desativa o canal no 30Sales, solicita a remoção da instância pelo adapter Evolution e arquiva o cadastro somente após confirmação. A chamada é idempotente para instância ausente; o histórico de conversas é preservado. Se a remoção externa falhar, o canal permanece desativado e a tela oferece nova tentativa.
- A confirmação da interface avisa que a ação desconecta o WhatsApp e o botão explicita “Excluir e desconectar”. Durante a chamada mostra estado de progresso; se a Evolution falhar, o diálogo permanece aberto para nova tentativa e a tela atualiza o canal desativado. Membership/permissão é revalidada antes e depois da chamada externa. Builds Nest/Vite e `git diff --check` passaram; sem testes, commit, push ou deploy.

## Perfil da empresa no detalhe da oportunidade — 15/12/2026

- O resumo da oportunidade exibe dados do perfil compartilhado da empresa. O editor já permitia corrigir CNPJ, quantidade de alunos, colaboradores e uso de sistema anterior; agora também permite editar razão social e setor principal, que antes só apareciam como “não informado”. As alterações continuam usando o endpoint de perfil da conta e refletem nos leads e oportunidades ligados à mesma empresa.
- Build de produção do frontend passou após restringir o tipo do setor às opções válidas; `git diff --check` passou. Sem testes, commit, push ou deploy.

## Meta diária no gráfico de mensagens — 15/12/2026

- O gráfico mensal de mensagens enviadas agora sobrepõe uma linha tracejada com a soma da meta diária de contatos dos responsáveis selecionados. A legenda e o tooltip identificam que a referência é de contatos; a linha só aparece quando todos os responsáveis selecionados têm meta configurada, evitando totais parciais.
- O endpoint mensal agrega a meta diária atual dos canais por responsável. Build Nest/Vite e `git diff --check` passaram; sem testes, commit, push ou deploy.

## Falha ao preparar resumo da oportunidade — 15/12/2026

- A chamada Anthropic usa agora os IDs 5.5 configurados sem mapeá-los para a geração anterior. Como os modelos 5.5 não aceitam chamada forçada de ferramenta, o runtime usa `tool_choice: auto` com instrução explícita e schema estrito. Haiku roda com pensamento desativado para reservar saída ao objeto estruturado; o limite de saída subiu de 1.800 para 4.096 tokens.
- Corrigidos também os nomes Sonnet/Opus exibidos como geração 5 em vez de 5.5. Build Nest e `git diff --check` passaram. Não rodados testes, chamadas reais ao provider, commit, push ou deploy.
- A captura mostra 502 na rota `assist`; a tela converte falhas do provider para esse status. O código continha payload incompatível com Sonnet/Opus 5.5; não foi possível confirmar se esse era o modelo da requisição capturada nem conferir o log específico porque a sessão AWS expirou. `ERR_QUIC_PROTOCOL_ERROR` da rota `/conversations/events` é erro de transporte separado e não foi reproduzido.

## Limite de prompt dos agentes — 15/12/2026

- Removido o limite antigo de 16 mil caracteres e o corte silencioso do system prompt em 20 mil caracteres. A UI/API aceita até 4 milhões de caracteres como proteção de payload; a capacidade efetiva é validada por tokens com o endpoint oficial `messages/count_tokens` da Anthropic.
- A validação permite até 900 mil tokens contando instruções internas e schema da ferramenta, reservando margem dentro da janela de contexto de 1 milhão para histórico e saída. O JSON parser de configuração dos agentes foi ampliado para 16 MiB, isolado das demais rotas.
- Builds de Nest e Vite passaram; `git diff --check` passou. Não foi feita chamada real ao contador Anthropic, nem teste, commit, push ou deploy.

## Fechamento do agente de primeiro contato — 14/12/2026

- Especificação funcional registrada em `docs/sofia_produto/17_agente_primeiro_contato.md`: o agente aborda novos leads, testa uma ou duas variações de abertura (a mensagem base é usada quando não há variações), classifica respostas, bloqueia opt-out, pausa diante de interesse/incerteza e encaminha casos para revisão humana. O piloto não envia follow-up por silêncio e não aumenta quotas automaticamente.
- Estado de código conferido: campanhas já atribuem variantes A/B deterministicamente e balanceadas por canal/lead, retêm `variantIndex` na outbox e medem atribuição, envio, entrega e resposta inbound. A interface do agente continua sendo template-only; inbound classificado, interesse revisado e handoff precisam de fechamento/instrumentação antes de chamar o fluxo de agente SDR completo.
- Próxima fatia técnica sugerida: fechar o retorno inbound (classificação tipada + opt-out/pausa + fila/handoff idempotente) e acertar prontidão/preview de campanha. Nenhuma configuração real foi alterada e nenhuma mensagem foi enviada.

## Responsável na edição da oportunidade — 11/12/2026

- O formulário de edição permite à gestão alterar o responsável entre closers elegíveis da mesma linha de negócio; a atribuição é salva na mesma transação da edição, com validação de papel/tenant/linha, auditoria e notificação ao novo responsável. Implementação original incluída em `1da8e8a`.
- Ajuste local: closer pode se atribuir a oportunidade sem responsável; API limita a lista de elegíveis ao próprio usuário e valida atomicamente que a oportunidade ainda está sem dono. Closer não pode remover ou substituir outro responsável. Builds Nest/Vite passaram; sem testes, commit, push ou deploy.

## Google Meet nas oportunidades — 10/12/2026

- Evolução em tarefas: tipo `google_meet` gera um espaço Meet e persiste o link ligado à tarefa; lista e agenda mostram o link, com ação para tentar novamente se a criação falhar. Na agenda, a tentativa pode ser feita sem sair do detalhe e o link aparece assim que criado. Builds Nest/Vite e `git diff --check` passaram; migration Drizzle `0144_workable_major_mapleleaf.sql` permanece pendente, sem push, deploy ou OAuth real.
- Fluxo local implementado: conexão OAuth Google em Perfil → Integrações; geração direta de espaço/link Meet a partir do card de oportunidade; gravação e listagem dos links gerados por oportunidade. A migration `0141_noisy_ares.sql` cria `google_meet_links`; migration `0142_yummy_iron_man.sql` adiciona índice tenant-first para encontrar conversas diretas associadas à oportunidade.
- Evolução local: formulário de início/término no card agenda evento no Google Calendar conectado com conferência Meet; persistência por oportunidade inclui ID do evento, link, início/término UTC, fuso e chave idempotente. Repetição após timeout recupera o mesmo evento. Status do Perfil sinaliza se as permissões Meet/Calendar foram concedidas; contas antigas precisam reautorizar. Migration aditiva Drizzle `0143_sharp_phil_sheldon.sql` gerada, ainda não aplicada.
- Link agendado aparece no card com horário e fuso; a mensagem preparada para Inbox inclui data/hora e link. O usuário continua revisando e enviando manualmente. Requer habilitar Meet REST API e Calendar API no Google Cloud e os escopos OAuth Meet + `calendar.events`.
- Polimento: o link salvo usa os horários confirmados pelo Calendar (inclusive ao recuperar uma tentativa repetida), o formulário fica bloqueado durante a criação e os principais erros de permissão/conferência/persistência exibem orientações específicas. Reautorização reutiliza o refresh token salvo se o Google não devolver um novo. Builds Nest/Vite e `git diff --check` passaram; sem testes ou OAuth real.
- No card, o usuário pode escolher uma conversa direta vinculada e abrir o Inbox com uma mensagem contendo o link como rascunho. O usuário revisa e envia manualmente. O rascunho transita via `sessionStorage` por conversa e é removido após ser carregado.
- Builds Nest e Vite passaram após agendamento; `git diff --check` passou. Migrations 0140–0143 ainda não foram aplicadas; sem teste funcional com OAuth real, sem envio de mensagem, commit, push ou deploy. Antes de usar, configurar credenciais OAuth Google e `GOOGLE_OAUTH_REDIRECT_URI` no ambiente, habilitar as duas APIs, aplicar migrations e validar a URI de callback autorizada no Console Google.
- Tratamento de falhas de rede e payloads excessivos/inválidos no token exchange, consulta OpenID e criação de espaço Meet foi tipado com códigos estáveis e mensagens de usuário; nenhum corpo de resposta de provider é registrado em log. Builds Nest/Vite passaram após o ajuste. Não rodar migrations ou conectar contas sem credenciais Google de ambiente.
- Cartões do relatório de atividade agora usam container queries para se adaptar à largura real do painel; tabela limita a largura do wrapper e conserva rolagem horizontal. Build Vite e `git diff --check` passaram. A captura sugere erros de extensão do Chrome e uma mudança transitória de rede para as fontes, sem indicação suficiente de erro do 30Sales nesses logs.

## Reabertura de oportunidades perdidas e anexos — 10/12/2026

- Closer e gestão podem reabrir uma oportunidade perdida pelo menu de etapa ou arrastando o card para uma etapa ativa; motivo obrigatório de ao menos 3 caracteres é salvo no histórico. O estado ganho continua bloqueado e cards ativos mantêm a autorização de movimentação original.
- Aba Anexos no card: upload, listagem e download de PDF/JPEG/PNG, até 15 MiB. Arquivos no storage privado; banco mantém organização, oportunidade, autor, tipo/tamanho e auditoria de upload/download. Consultas e operações revalidam organização e acesso à linha no backend.
- Polimento do upload: erros de carregamento e gravação são separados, campo de arquivo limpa após sucesso, MIME vazio do navegador não impede o upload quando a extensão é permitida (assinatura é validada no servidor) e arquivos no storage são removidos se a persistência dos metadados falhar.
- Migration aditiva `0140_google_connections_and_opportunity_attachments.sql` gerada pelo Drizzle; ainda não aplicada. Ela também inclui tabelas de groundwork OAuth Google ainda sem fluxo de conexão montado.
- Builds de frontend e backend passaram; `git diff --check` passou. Testes automatizados não foram executados e a migration não foi aplicada. Próximo: completar o fluxo de conexão OAuth Google; o groundwork atual só cria configuração, tabelas e serviços auxiliares, sem endpoints nem interface de conexão.

## Ordenação e data das conversas no Inbox — 09/12/2026

- A lista agora permite manter a prioridade atual (conversas aguardando resposta primeiro), ordenar por mensagens mais recentes ou por mais antigas. A ordenação é aplicada no backend antes da paginação e continua consistente ao carregar mais itens; prioridade continua sendo o padrão.
- O horário da lista mostra só a hora para mensagens de hoje; para ontem mostra “Ontem”/“Yesterday”, para os últimos seis dias o dia da semana e para datas anteriores uma data curta localizada. Frontend e backend compilam; `git diff --check` passou; sem testes ou deploy.

## Capacidade de webhooks Evolution — 09/12/2026

- Logs de produção confirmaram recusas `503` quando as duas vagas por processo estavam ocupadas (`inFlight=2`, `maxConcurrency=2`). O padrão de `EVOLUTION_WEBHOOK_MAX_CONCURRENCY` e `.env.example` foi aumentado para 6, com log do valor efetivo no startup. O limite configurado continua respeitado; valores definidos explicitamente no ambiente de produção precisam ser atualizados para 6. Alteração local, sem build, testes ou deploy neste ajuste.
- O limite vale por processo/pod, não globalmente. Observar saturação do pool do banco e novos `evolution_webhook_rejected` após publicação; reduzir o valor se a latência/espera do DB piorar. Não há manifest de deployment no workspace.

## Fotos de perfil Evolution bloqueadas — 09/12/2026

- Causa localizada no classificador IPv6 de `assert-public-evolution-target.ts`: o teste do prefixo global `2000::/3` comparava o resultado do deslocamento com `0x2000`, embora o prefixo reduzido correto seja `0x1`. Isso fazia os IPv6 públicos do CDN do WhatsApp serem tratados como não públicos. Corrigida a comparação, mantendo a rejeição de faixas privadas/reservadas. Build Nest e `git diff --check` passaram; sem testes ou deploy.

## Reavaliação versionada da espera no Inbox — 07/12/2026

- Hierarquia das ações no cabeçalho: resolver recebe verde suave, pausar automação âmbar e liberar permanece neutro. Foco visível e rótulos acessíveis permanecem; build Vite e `git diff --check` passaram.
- Avaliações `needs_reply`/`uncertain` feitas por regras anteriores em conversas humanas abertas são reenfileiradas uma vez por versão, em lotes de até 25. Eventos usam chave idempotente versionada; o resultado persiste o modelo e a versão das regras. Avaliações resolvidas e conversas sem espera não são reprocessadas. Build Nest e `git diff --check` passaram; sem testes ou deploy. Ao implantar, os casos elegíveis consumirão chamadas Anthropic.
- A fila e o cabeçalho do Inbox agora distinguem avaliações `uncertain` com o rótulo localizado “Revise se o contato aguarda retorno” / “Review reply status”. A espera continua ativa até a resposta humana ou uma avaliação resolvida; build Nest e Vite passaram. Sem testes ou deploy.
- Conversas abertas que a IA marcou como resolvidas agora podem ser recolocadas na fila pelo dono da conversa. O backend revalida tenant, acesso à linha, modo humano, estado aberto, última inbound sem resposta posterior e assessment ainda resolvido; alteração de assessment, auditoria e notificação da UI são atômicas. A correção recebe marcador humano para não ser sobrescrita pelo backfill. Builds Nest/Vite e `git diff --check` passaram; sem testes, migration ou deploy.

## Acesso de relatórios para closer — 07/12/2026

- A role closer agora vê Relatórios na navegação e passa pela autorização de leitura de relatórios da API. O escopo de dados continua limitado às linhas de negócio acessíveis ao usuário; sem acesso administrativo global. Alteração local, ainda sem build/testes, commit ou publicação.

## Diagnóstico de mídia Evolution — 07/12/2026

- Logs do download agora incluem tamanho original recebido no webhook (quando conhecido), `Content-Length` esperado/validade, bytes lidos, limite e bytes restantes na falha. Códigos de transporte seguros e tipo/nome padronizado do erro consideram até quatro níveis de `cause`; nenhum conteúdo, base64, nome de arquivo ou credencial é logado. Alteração local, sem testes/build solicitados.
- A transcrição de áudio inbound agora registra início, falha da chamada OpenAI ou falha ao persistir o texto, e só registra `completed` depois de salvar `transcriptText`. Esgotamento de crédito OpenAI notifica os gestores da organização e todas as contas com role de super admin, no contexto da organização afetada; deduplicado por provedor/organização/usuário/dia. A transcrição outbound também envia essa notificação. Alteração local, sem testes/build/commit/publicação.

## Respostas rápidas manuais do SDR e espera por resposta — 07/12/2026

- Correção do expediente no Inbox: `GET /conversations/channels` devolvia canais ativos com `businessHours: []`, `scheduleExceptions: []` e SLA padrão, embora as configurações estivessem salvas. Agora a resposta inclui agenda, exceções e limites SLA persistidos com escopo da organização e linhas acessíveis; isso corrige o rótulo falso “Expediente não configurado” e o cálculo de tempo de espera. O preview da conversa também envolve o texto em um elemento flexível para exibir reticências ao truncar. Builds Nest e Vite passaram; sem testes, commit ou publicação.
- Respostas rápidas gerenciadas por linha de negócio no Inbox manual. O gestor cria/edita/exclui título, categoria e texto; o SDR clica e o texto é inserido no rascunho para revisão e envio manual. Não há envio automático. Commit `3a83c44` enviado para `origin/main`; migration `0135` versionada, ainda depende de aplicação no ambiente.
- Resumo privado considera todo o histórico textual/transcrito, sem limite de 60 mensagens, em blocos com consolidação hierárquica. Commit `41a03c1` enviado para `origin/main`. A captura de 07/12 mostrou 502 do Cloudflare na rota `assist`; validar disponibilidade e latência após publicar. Mensagens internas e anexos sem texto/transcrição não entram no resumo.
- Implementado localmente, ainda sem commit/publicação: fila pessoal de conversas em atendimento humano aguardando resposta. O indicador parte da última mensagem inbound sem outbound posterior registrado fora de falha/pedido pendente; notas internas e tentativas falhas/em andamento não encerram a espera. “Minhas” e “Aguardando minha resposta” são filtrados pela identidade da sessão no backend; a fila prioriza a espera mais antiga e mostra duração atualizada.
- Tratamento semântico da espera implementado localmente: Anthropic Haiku avalia o histórico recente de conversas humanas com espera pendente. Só remove o destaque quando há evidência clara, com confiança alta, de que a equipe encerrou o assunto e o contato apenas agradeceu/se despediu/reagiu; perguntas, solicitações, reclamações não resolvidas, confirmações e retornos prometidos continuam aguardando. Baixa confiança, falha, saldo indisponível ou configuração ausente mantêm a conversa destacada. O resultado é persistido por mensagem, processado por outbox e também aplicado às notificações de atraso e ao relatório. Logs contêm metadados agregados, sem conteúdo da conversa. A avaliação recebe a indicação de histórico truncado (mais de 30 mensagens ou limite de texto); além da instrução ao modelo, o código agora impede deterministicamente o resultado `resolvido` quando esse histórico está incompleto. Logs incluem completude e tamanho agregado do contexto. Backfill não sobrepõe ciclos. Eventos obsoletos viram inconclusivos, e o salvamento revalida que a conversa ainda está humana/aberta e que a mensagem continua sendo a última recebida. Esgotamento de crédito gera alerta e fica elegível para uma nova tentativa após 60 minutos, sem retry agressivo; atualização do evento e da avaliação é atômica. Falhas de polling/notificação têm log seguro. Migrations Drizzle `0137`/`0138` aditivas geradas e ainda não aplicadas. Build Nest passou e `git diff --check` passou; sem testes, commit, push ou deploy.
- Diagnóstico adicional do polling SLA: o log de produção enviado ainda traz somente `RangeError`, compatível com uma imagem anterior às alterações locais de diagnóstico. O backend agora registra mensagem, contexto e stack trace limitado tanto para falha geral do polling como para erro de avaliação por conversa; valida data de espera e fuso IANA, pula candidatos inválidos e continua avaliando os demais. Build Nest e `git diff --check` passaram.
- O painel Hoje do SDR apresenta a quantidade de conversas aguardando resposta e a idade útil da mais antiga; o cartão abre a fila pessoal já filtrada no Inbox. Inbox e Hoje mostram tempo útil conforme horário semanal/exceções no fuso do número. Sem horário semanal configurado, indicam que o expediente não está configurado. Limpar filtros remove o parâmetro de fila da URL para não reativá-lo ao recarregar.
- Relatório local em Relatórios → Tempo de espera, acessível a owner/admin/manager/analyst e closer (com escopo das linhas de negócio do closer): por atendente e número, mostra respostas/pendências, média e mediana do tempo concluído e idade das pendências. Mede minutos dentro do horário semanal e exceções do canal, no fuso do número; somente mensagens recebidas durante o expediente iniciam espera contabilizada, e mensagens internas/saídas não confirmadas não encerram o relógio. Números sem horário semanal aparecem como não configurados e ficam fora dos tempos. O cálculo aplica a configuração atual ao período histórico; não há versionamento de expediente.
- Próximo passo: revisão final do diff. `git diff --check` passou; build/testes não foram solicitados e não foram rodados. Não aplicar migration em ambiente, publicar/deployar nem enviar mensagens sem autorização.

- O usuário está preparando a primeira operação autônoma do agente SDR. A tela do perfil (capturas de 06/12) mostrava o agente habilitado, modelo Claude Haiku 5.5 · Anthropic, uso de transcrição habilitado, agenda de primeiro contato 09:00–17:00, limite de 60 contatos/dia, sábado/domingo desabilitados e bloqueio de feriados habilitado. Fuso configurado era `America/Sao_Paulo`; o campo foi removido da UI, mantendo o valor persistido.
- O perfil tinha zero variações da primeira mensagem. A própria interface informa que, sem variações no perfil, a campanha usa sua mensagem de abertura. Portanto, verificar a mensagem da campanha antes de adicionar variações; nenhuma mensagem foi cadastrada ou enviada nesta sessão.
- O prompt carregado na captura tinha 67.847 caracteres, acima do limite de 16.000 para prévia/salvamento. A UI bloqueia essas ações e mostra o excesso. Não truncar nem reescrever automaticamente; é preciso recuperar/revisar o conteúdo completo e condensar preservando as regras importantes.
- Recomendada operação piloto de 10–15 contatos/dia antes de aumentar o teto atual de 60. Esse valor é sugestão, não configuração aplicada; confirmar com o usuário/operador antes da alteração. Revisar também o texto de abertura, vínculo do número correto, descadastro/opt-out, pedido de humano e roteamento do handoff.
- O usuário pediu continuar a revisão pelo Chrome. CUA falhou repetidamente em 06/12 e 07/12 com `The browser access host is unavailable` e inventário vazio. Nenhuma alteração de configuração foi feita no CRM. Após reiniciar o notebook, primeiro obter novo estado CUA, abrir a aba já autenticada e conferir os valores atuais antes de editar; não usar dados locais/de produção por outro meio.
- Polimento da agenda realizado e publicado: commit `f52c653 style(agents): compact outreach schedule` enviado para `origin/main`. CSS reduz os campos de início/fim/limite e posiciona os três checkboxes na mesma linha em telas largas, quebrando responsivamente em telas menores; rótulos pt-BR/en atualizados para `Qtde contatos/dia` / `Contacts per day` e `Bloquear feriados` / `Block holidays`. Build Vite passou; permanece aviso do chunk principal acima de 500 kB. Este commit não alterou configurações de produção.
- Próximo passo: após reinício, inspecionar no Chrome o perfil SDR, mensagem de abertura/campanha e número associado; trabalhar no prompt completo com revisão humana e configurar piloto somente depois de confirmar os parâmetros. Manter atendimento de opt-out/handoff verificado antes de liberar volume maior.

# Revisão CRM, pipeline e indicadores — 06/12/2026

## Desafio de autenticação 2FA — 06/12/2026

- A ativação do 2FA funcionava, mas o retorno do plugin Better Auth navegava para `/two-factor` como caminho do site. O frontend usa `HashRouter`, e a página de desafio é `#/two-factor`; por isso o navegador voltava à tela comum de login, sem campo para código, enquanto `/api/v1/session` corretamente respondia 401 antes da validação do segundo fator.
- Corrigido o callback para mudar o hash para `#/two-factor`, preservando o desafio temporário criado pelo Better Auth. Build de produção do frontend passou; `git diff --check` verificado. Não testado com conta real nem implantado; o novo bundle precisa ser publicado para corrigir o ambiente.
- Polimento da etapa: ao abrir o desafio, o primeiro dos seis campos recebe foco automaticamente; permanece compatível com preenchimento/cópia dos seis dígitos, teclas direcionais e envio automático no último dígito. O primeiro campo aceita até seis caracteres para permitir autofill OTP do sistema, e distribui os dígitos visualmente. Build de produção passou; sem teste com conta real.

## Menu da conta no cabeçalho — 06/12/2026

- O avatar com inicial no topo agora abre um menu acessível com nome/e-mail, atalho para o perfil e ação de sair. O logout limpa o contexto de organização de plataforma, usa o client central da API e recarrega a sessão após sucesso; falha mostra erro localizado. Labels disponíveis em pt-BR/en.
- Build de produção do frontend passou; Vite mantém aviso de chunk principal acima de 500 kB. `git diff --check` verificado em seguida. Sem testes, commit ou push nesta alteração.

## Validação de campos do frontend — 06/12/2026

- Revisão dos controles de entrada mostrou que `type="tel"` e `inputMode="numeric"` não impedem letras por si só. O `TextField` compartilhado agora normaliza toda entrada numérica para dígitos; campos telefônicos editáveis usam `PhoneField`, que limita o tamanho e marca formatos incompletos/inválidos para impedir o envio.
- Aplicado aos telefones de perfil de conta e emissor da linha de negócio; metas diária/mensal aceitam apenas inteiros e o salvamento já limita valores a 1–10.000. CPF/CNPJ do perfil de proposta agora têm tamanho e caracteres compatíveis com o documento, e o DTO Nest valida dígitos e comprimentos (11/14) e telefone (8–15 dígitos, ou E.164). O salvamento normaliza documentos já formatados.
- Campos obrigatórios com apenas espaços agora são inválidos no controle compartilhado, preservando espaços em senhas.
- CPF e CNPJ agora passam pela validação dos dígitos verificadores na API; os formulários de conta e dados da linha mostram o erro no campo e impedem o salvamento. O `TextField` aplica limites padrão de 254 caracteres para e-mail, 2.048 para URL e 200 para busca, mantendo limites mais específicos declarados por cada formulário.
- A API também valida telefones enviados em leads, contatos de lead, reconciliação do Inbox, importações e perfil de conta: aceita dígitos com pontuação comum e exige 8–15 dígitos. `PhoneField` já sanitiza a digitação e rejeita letras/quantidade inválida; o formulário de emissor da linha também usa esse controle.
- Limites numéricos foram alinhados nesta etapa: alunos/funcionários no perfil e filtro de contas aceitam inteiros de 0 a 10.000.000 tanto no frontend quanto na API; valores monetários do pipeline exibem o máximo aceito pelo DTO (12 dígitos inteiros e 2 decimais). Exceções de agenda limitam o seletor ao intervalo máximo de 31 dias que a API já exige.
- A rota de envio de contato pelo Inbox agora valida o telefone com o mesmo schema (8–15 dígitos e sem letras), e os filtros por quantidade de alunos em Leads passaram a ter o mesmo intervalo de 0 a 10.000.000 na API e na interface. O fuso horário do perfil de agente limita a entrada aos 100 caracteres aceitos pelo DTO; validação semântica de timezone já existia no backend.
- Uploads também foram conferidos: importação rejeita CSV vazio, extensão/MIME incompatíveis, arquivos acima de 512 KiB e mais de 100 registros; registro de PDF da proposta bloqueia extensão/MIME incompatíveis e arquivos acima de 16 MiB antes da requisição (a API ainda verifica a assinatura real do PDF). Logo da linha já limitava 2 MiB e validava assinatura PNG/JPEG no backend; anexos do Inbox já limitavam 16 MiB no navegador e backend.
- Builds de produção do frontend e backend passaram após as últimas validações; `git diff --check` passou. Testes automatizados não rodados. A auditoria ampla segue incompleta: ainda é necessário percorrer os formulários restantes e revisar regras condicionais e validações por campo versus DTO.
- Build de produção do frontend e build Nest passaram; `git diff --check` passou. Testes automatizados não rodados. Sem migration, commit, push ou deploy.
- Continuação da auditoria: o limite diário de primeiros contatos do agente não tinha teto no formulário nem no DTO, apesar de persistir em `integer` PostgreSQL. Agora o frontend e o schema de resposta limitam a 2.147.483.647; o DTO da API aplica o mesmo máximo. Builds de frontend e backend passaram e `git diff --check` passou; testes automatizados não rodados. A varredura permanece incompleta; offsets de paginação sem máximo apareceram em várias listagens e precisam de revisão coordenada para não criar limites incompatíveis com paginação existente.
- Polimento de Agentes: modelo, habilitação e uso de transcrição agora ficam alinhados na mesma faixa; a agenda não expõe mais o fuso horário, preservando o valor atual/default no estado salvo; início, fim e limite diário usam controles com largura máxima de 230 px e responsividade para tablet/mobile. Build frontend passou; `git diff --check` passou. Sem teste visual no Chrome, testes automatizados ou commit/push.
- Captura posterior do perfil mostrou que o bundle ao vivo ainda exibe o layout antigo e carregou um prompt existente de 67.847 caracteres, acima do limite API de 16.000, causando HTTP 400 na prévia. O frontend agora mostra erro localizado no campo com quantidade a remover e bloqueia prévia/salvamento enquanto ultrapassar o limite; o conteúdo antigo não é truncado automaticamente. Build frontend passou; `git diff --check` passou. Necessário publicar o bundle para a interface ao vivo refletir os ajustes; não editar ou reduzir o prompt de produção sem revisão explícita do conteúdo.
- Polimento do limite do prompt: contador usa separadores numéricos do idioma e mostra o quanto ainda cabe ou excede o máximo, com estado de excesso em destaque. Campo, bloqueio de prévia e bloqueio de salvamento permanecem localizados em pt-BR/en; conteúdo preexistente não é alterado.
- A varredura total dos formulários ainda continua. Próximos alvos: revisar formatos condicionais e limites de conteúdo composto em Inbox/importação/canais e conferir inputs nativos de arquivo e controles fora das features principais. Checksum de CPF/CNPJ, caracteres/comprimento de telefone, faixas de conta, moeda e duração de exceção de agenda estão cobertos nos fluxos citados.

## Otimização da Central do closer — 06/12/2026

- A busca de oportunidades, handoffs, eventos, tarefas e conversas não lidas ainda combina todos os registros no navegador, mas as páginas de cada fonte agora são carregadas em blocos de até quatro chamadas concorrentes, mantendo os limites, filtros, ordenação, contagens e deduplicação atuais. Isso reduz a espera sequencial nas contas com muitas páginas; não reduz o volume total transferido e não substitui o próximo passo de endpoint agregado/paginado no backend.
- Build de produção do frontend passou; `git diff --check` passou. Vite ainda avisa chunks acima de 500 kB. Sem testes automatizados, commit, push ou deploy.
- Próximo: desenhar consulta agregada/paginada tenant-scoped que una as fontes sem truncar totais, preservando acesso por linha e as ações atuais; medir latência/volume antes de adicionar índices ou cache. Redis já existe como armazenamento secundário Better Auth; PostgreSQL continua persistindo sessões.
- O `ProposalRichEditor` (cerca de 458 kB) agora é carregado sob demanda ao abrir a aba de propostas, com estado de carregamento localizado pt-BR/en. Build frontend passou; `PipelineWorkspace` gerado ficou em ~62 kB, mas a entrada segue em ~629 kB e mantém o aviso do Vite. O chunk grande remanescente exige inspeção separada antes de novas divisões.

## Template padrão de proposta por linha — 06/12/2026

- A edição do modelo padrão está fora da oportunidade: **Configuração → Linhas de negócio → selecionar uma linha → Propostas**. A aba também mantém perfil do emissor e logo. Gestão pode carregar o modelo atual e publicar nova versão imutável (documento rich text até 40 KiB); closer com acesso à oportunidade carrega a versão da linha e pode personalizar a cópia comercial sem alterar o modelo.
- API tenant-scoped e gestão autorizada para publicação; cada versão salva autor/data e auditoria sem registrar conteúdo do documento. O endpoint da oportunidade retorna a versão publicada para a linha do pipeline. Prévia/geração rejeitam modelo que mudou desde o carregamento; o número da versão usada entra no snapshot do PDF gerado.
- Migration aditiva `0133_long_star_brand.sql` gerada pelo Drizzle para tabela versionada de templates; ainda não aplicada. Não executar em produção até o fluxo de deploy/migration aprovado.
- Builds backend e frontend passaram; Vite ainda avisa bundle acima de 500 kB. `git diff --check` passou; testes automatizados não foram rodados. Sem commit, push ou deploy nesta continuação.
- Próximo: confirmar visualmente o caminho na tela e avaliar limite/preview paginado e blocos contratuais reutilizáveis. Não é necessário entrar em uma oportunidade para editar o template padrão.

## Gerador de propostas: primeiro slice — 06/12/2026

- Continuação: gestão configura nome do emissor, documento/CNPJ, e-mail, telefone e endereço na aba Propostas das Linhas de negócio. API dedicada exige permissão gerencial e tenant ativo; auditoria registra apenas se foi configurado e quais campos mudaram, sem copiar valores cadastrais ao log. O gerador busca os dados pela linha associada à oportunidade, imprime os dados no PDF e salva-os no snapshot imutável da versão. Campos opcionais mantêm compatibilidade com linhas já existentes; sem emissor informado, usa o nome da linha.
- Migrations aditivas `0129_yummy_tyrannus.sql` (campos opcionais) e `0130_loving_hemingway.sql` (limites de tamanho) geradas via Drizzle; não aplicadas. Rollback é remover as novas colunas/constraints depois de confirmar que nenhuma versão de aplicação depende delas; dados cadastrais preenchidos depois precisam ser exportados antes de qualquer remoção.
- `npm run build` passou no backend e frontend após perfil de emissor; `git diff --check` passou. Vite alerta chunks maiores que 500 kB; testes automatizados não rodados. Sem aplicação de migration, commit, push ou deploy.
- Limites conhecidos: logo, modelos configuráveis e versões publicadas de templates ainda não implementados. Próximo slice: upload seguro do logo da linha e inclusão na prévia/PDF, depois template configurável com publicação/versionamento.
- Continuação: botão de prévia renderiza PDF em memória por endpoint `POST /:id/proposals/preview`, com validação Zod e autorização tenant-scoped de edição; não salva no S3, não grava versão e responde com `Cache-Control: no-store`. O PDF temporário abre em modal responsivo e o blob local é revogado ao fechar. Prévia e geração final compartilham o renderer.
- Implementado na oportunidade: editor rico com formatação, títulos, listas, alinhamento, tabelas e campos dinâmicos; gera PDF privado pelo storage S3 existente, salva snapshot/hash e cria versão `generated`. Ação explícita registra envio e atualiza para `sent`; anexar PDF pronto permanece disponível. Metadata e arquivo continuam vinculados à oportunidade e sob autorização/escopo tenant do backend.
- Migration Drizzle `0128_breezy_junta.sql` adiciona estado e snapshot da proposta, mantendo registros existentes como `sent`; ainda não aplicada. Documento funcional atualizado em `docs/sofia_produto/16_gerador_propostas.md`.
- `npm run build` passou no frontend e backend; `git diff --check` passou. O Vite mantém aviso de chunks acima de 500 kB (PipelineWorkspace 519 kB e index 624 kB). Não foram rodados testes automatizados, aplicada migration, commitadas, enviadas ou implantadas mudanças.
- Limites conhecidos: template inicial embutido; ainda sem editor administrativo de templates e identidade/logo por linha, rascunhos persistidos, paginação de páginas dentro do modal, canal/data de envio, visualização inline de versões salvas ou variações por IA. Próximo: configuração de templates/identidade por linha e revisão do tamanho dos chunks, preservando snapshot imutável e controles de tenant/permissão.

- Nova especificação funcional: o closer cria a proposta dentro da oportunidade usando template padrão e identidade (logo/dados) da linha, pré-preenche dados comerciais, revisa prévia, opcionalmente pede variação textual à IA, gera PDF e mantém snapshots/versionamento imutável. O PDF final fica em bucket S3 privado, associado à oportunidade; acesso por download/visualização auditado e URL assinada curta, nunca link público permanente. Geração e envio são estados distintos; no primeiro corte, o closer baixa e envia pelo canal manualmente. Fluxo atual continua aceitando PDF pronto anexado. Detalhes em `docs/sofia_produto/16_gerador_propostas.md`, indexado no README e no guia CRM. Apenas documentação; ainda sem código/migration.

- Capturas do Inbox mostraram requisições de avatar retornando `503` em série, enquanto a lista continuava funcional. A causa provável era o adapter tratar `401/403` do CDN de imagem do WhatsApp como falha de serviço; agora esses status são cacheados como foto ausente (cache negativo existente: até 24 h), mantendo o fallback visual. Falhas transitórias continuam `503`. Builds ainda precisam ser rodados após a alteração. Não houve deploy.

- Continuidade da timeline: propostas comerciais registradas agora são carregadas junto a mudanças de etapa, atividades e tarefas do lead. Cada versão aparece com valor/moeda, modelo de cobrança, data de envio e autor; o PDF continua na aba Propostas. Ao registrar uma proposta, a timeline recarrega os eventos sem precisar reabrir a oportunidade. Builds ainda precisam ser rodados após a alteração; sem deploy.

- Continuidade: timeline da oportunidade agora carrega atividades e mudanças de etapa junto das até 50 tarefas mais recentes do lead associado. Endpoint exige leitura do pipeline e revalida tenant, papel, responsável/linha; a consulta une tarefa e oportunidade pelo mesmo lead e organização. Resposta exclui notas de conclusão e resumo da conversa. Contratos frontend/backend tipados e builds passaram; sem testes automatizados. Próximo: adicionar outras fontes da timeline (propostas, eventos de conversa e handoffs) e avaliar acesso fino de conteúdo por perfil antes de expor novos detalhes.

- O snapshot de oportunidades abertas por estágio no relatório agora permite abrir o Pipeline com aquela etapa selecionada e a mesma linha de negócio. O atalho usa a listagem existente; autorização continua sendo revalidada no backend. Aging por faixa segue sem drill-down exato, pois a lista ainda não oferece filtro por tempo na etapa.
- O indicador antes chamado “Ações que pedem atenção” foi renomeado para “Pendências operacionais” e agora mostra quantidade e taxa sobre a carteira aberta. A fórmula soma negócios abertos sem próxima ação e vencidos; os grupos são disjuntos e a métrica não representa negócios únicos em risco em janela histórica.
- Falhas do modelo em operações manuais do Inbox agora têm código estável (`ASSISTANT_GENERATION_FAILED`), status HTTP 502 para rejeições/erros de resposta e 503 para falhas recuperáveis. O log inclui workflow e diagnósticos agregados allowlisted; não expõe mensagem bruta do provider, prompt ou histórico. Build backend passou; teste com Anthropic depende de nova tentativa no ambiente após rollout autorizado.

- Criado `docs/sofia_produto/15_crm_pipeline_indicadores.md`, com mapa das relações atuais (incluindo oportunidade única por lead e tarefas associadas ao lead), funcionalidades, limites de entrada/paginação, dicionário dos KPIs e próximos itens priorizados. Indexado no README do produto.
- Pipeline agora recebe as seis contagens das abas no resumo agregado, removendo seis chamadas extras de listagem `limit=1` a cada atualização. A agregação preserva filtros e o escopo: perfis sem acesso gerencial continuam restritos à carteira própria/linhas permitidas; não há ampliação de acesso.
- `npm run build` passou no backend e frontend; `git diff --check` passou. Nenhum teste automatizado foi executado. Sem migration, commit, push ou deploy.
- Revisão adicional: `assignOwner` recusa oportunidades `won`/`lost`; no fluxo normal o owner atual já é o owner no fechamento. Não é necessária snapshot migration enquanto essa regra for mantida. Mais de uma oportunidade por lead segue como decisão de produto, sem migração aprovada.
- Próximo: implementar timeline/drill-down mantendo o tenant e filtros da linha de negócio; depois avaliar política de aging configurável e limites de período com métricas de volume/latência.

## Revisão da consulta de IA do Inbox — 06/12/2026

- Revisado o caminho de resumo/pergunta privada e o resumo usado no agendamento de retorno/oportunidade. A busca carregava o histórico inteiro sem limite, apesar de o Inbox visual paginar mensagens; agora busca apenas as 60 mensagens humanas mais recentes.
- O payload limita instruções configuradas a 16.000 caracteres, campo `system` completo a 20.000, histórico a 40.000 caracteres no total e 4.000 por mensagem. Mensagens antigas são removidas primeiro; mensagem longa mantém metadado do ID e o trecho final. Pergunta: 1.200 caracteres; saída máxima: 1.800 tokens. Limites funcionais e de autorização estão em `docs/sofia_produto/13_consulta_ia_inbox.md`.
- Erros HTTP incluem categoria de detalhe allowlisted e métricas agregadas (quantidade/tamanho das mensagens, prompt e schema); request ID e código aninhado são aceitos sem guardar a mensagem bruta do provider.
- Limitação: logs anteriores não têm o detalhe necessário para atribuir a causa exata dos 400 já ocorridos. A mudança corrige crescimento sem limite e melhora o diagnóstico do próximo erro; confirmação depende de nova tentativa após rollout autorizado. Nada foi implantado.

## Lembretes de tarefas e continuidade da Central — 05/12/2026

- Continuidade CRM: previsão de fechamento adicionada à oportunidade como `date` (data civil, sem horário), exigida para manter o negócio em etapa aberta. Relatórios de funil e coortes usam `America/Sao_Paulo`, inclusive limites de consulta; formulários, filtros diários, calendário, Inbox, handoffs, fila do closer e notificações exibem/interpretam prazos nesse fuso. Migration `0124_icy_blazing_skull.sql` gerada, ainda não aplicada. Linhas e responsáveis são os eixos disponíveis; o modelo não tem entidade de equipe separada. Builds frontend/backend passaram; `git diff --check` passou. Sem testes, commit, push ou deploy.

- Implementado em aberto localmente: notificações persistentes de tarefas nos marcos de 1 hora, 30 minutos e 1 minuto antes do prazo, com deduplicação por tarefa/usuário/marco e notificações do sino/toast; migration `0123_cooing_virginia_dare.sql` ainda não aplicada. Builds frontend/backend e `git diff --check` passaram na implementação dos lembretes; sem testes, commit, push ou deploy.
- Continuidade desta sessão: a Central do closer mantém `businessLineId` e o tipo de item (`queueKind`) na URL; a busca por texto permanece fora da URL para não expor nomes de leads em histórico/links. Itens mostram responsável quando o DTO já fornece esse dado (o DTO de tarefa ainda não expõe responsável). Build frontend e `git diff --check` passaram antes desse último ajuste; refazer build.
- Permanecem no working tree as melhorias recentes do calendário, definição de agentes configuráveis/SDRs humanos nos documentos de produto e mudanças dos lembretes; preservar tudo.
- Próximo recorte: enriquecer contexto do closer (conversa, fatos, compromissos e próxima ação juntos) e seguir para relatórios acionáveis do gestor e saúde operacional com recuperação guiada. Antes de alterar escopos ou consultas, revisar a autorização do backend e manter filtros da linha de negócio.

# Padrão visual de abas — 02/12/2026

- Usar o componente compartilhado `Tabs` em todas as telas com abas. O padrão visual é navegação textual em linha, com divisor discreto e sublinhado azul na aba ativa; não usar estilo de botão. Preservar rótulos localizados, semântica tab/tablist/tabpanel, teclado, foco visível e rolagem horizontal em telas estreitas.

# Preferência de notificações — 02/12/2026

- O sino deve destacar ações importantes, como handoffs, SLA, falhas operacionais e atribuições. Mensagens comuns recebidas no Inbox, inclusive grupos, não devem gerar notificações individuais no sino; avisos legados desse tipo devem ser ocultados. Pedidos de handoff originados pela IA permanecem visíveis como notificação própria.

# Otimização dos builds de imagem — 01/12/2026

- O usuário consultou o cluster Dublin: há um único nó `dublin`, arquitetura `amd64`. O GitOps local tem uma aplicação front e uma back, sem seletor de arquitetura.
- Workflows locais ajustados para publicar somente `linux/amd64`, remover setup QEMU e usar cache BuildKit GitHub Actions com escopo independente por imagem; PRs importam cache sem exportá-lo. Documentação de imagens atualizada.
- Commit `cf21391 ci(images): cache amd64 builds` foi enviado para `main`; `actionlint` não está instalado e não houve mudança no repositório GitOps. A medição do build frio/aquecido está registrada na seção abaixo.

## Tipos de tarefa e medição do cache — 02/12/2026

- Commit `9b8da83 feat(tasks): type follow-up activities` enviado para `main`. A enum `task_type` contém `general`, `follow_up`, `call`, `meeting`, `email`, `message` e `research`; tarefas antigas recebem `general`. Tarefas de retorno pelo Inbox/IA, handoff, oportunidade e retorno criado ao concluir outra tarefa são `follow_up`. A tela permite classificar e filtrar por tipo; índice tenant-first cobre tipo, status e prazo. Migration `0109_chilly_johnny_blaze.sql` ainda não aplicada.
- Workflows de imagem após o push passaram: frontend e backend. Comparação de uma execução anterior ao cache (`46721312125` frontend, `46721312052` backend), primeiro build com cache (`46729395662` frontend, `46729395762` backend) e build aquecido (`46866899981` frontend, `46866899957` backend): etapa de imagem frontend 138s → 55s → 23s; backend 631s → 126s → 45s. Tempo total do job na amostra aquecida: frontend 42s e backend 66s. Amostra observacional, não garantia de tempo futuro.
- A enum deixa disponível a seleção futura de `follow_up`; scheduler não foi implementado. Próximo passo do rollout desta mudança exige aplicar migrations `0105`–`0109` antes de iniciar uma versão que dependa delas. Não houve rollout GitOps nem teste automatizado neste slice.

## Indicadores pessoais de contatos — 01/12/2026

- A página Hoje mostra contatos distintos do dia e do mês com as metas diária/mensal do canal vinculado ao usuário. A consulta continua em escopo `mine`, limitada no backend ao responsável do número e às linhas de negócio acessíveis.
- O perfil closer também pode abrir Hoje pelo menu; Central do closer continua sendo sua página inicial. A visão de equipe e configuração das metas continuam reservadas a owner/admin/manager; analyst consulta relatórios sem editar metas.
- Build do frontend e `git diff --check` passaram. Alterações locais ainda sem commit, push ou deploy. SDR/closer só verão o próprio número quando ele estiver atribuído ao usuário; canal sem responsável continua visível na visão de equipe.

## Metas de contatos por canal — 30/11/2026

- O relatório de Atividade diária agora pode incluir canais sem usuário responsável, permitindo acompanhar um SDR pelo número mesmo sem acesso ao 30Sales. A contagem diária é de conversas diretas distintas com mensagem humana de saída confirmada no dia; o acumulado mensal conta cada conversa uma vez no mês até a data selecionada. Ecos Evolution sincronizados do WhatsApp são elegíveis.
- Configuração por canal agora tem metas independentes diária e mensal. A migration `0102_brave_puppet_master.sql` adiciona essas metas e copia a antiga meta diária de novos contatos para a nova meta diária, preservando o valor configurado. As colunas antigas permanecem para compatibilidade.
- Builds `npm run build` do backend e frontend passaram; `git diff --check` passou. Migration não aplicada e nenhuma publicação/deploy feita; o ambiente online não terá o ajuste até rollout com a migration.

## Diagnóstico do webhook Evolution — 29/11/2026

- O status “conectado” vem de `/instance/connectionState/{instance}`; a configuração do webhook é verificada separadamente por `/webhook/find/{instance}`. A checagem compara callback derivado de `FRONTEND_URL`, header secreto, flags e lista completa de eventos. A tela de monitoramento já mostra os dois sinais separados, então conexão aberta não confirma que eventos estejam chegando.
- O usuário confirmou que a instância usa Evolution `2.3.8`. Essa release corrige recebimento atrasado de mensagens em instâncias Baileys, mas isso não confirma que o callback esteja acessível nem que a configuração lida pelo 30Sales coincida. O relato de perda de configuração após restart é da `2.4.0-rc2` e não deve ser tratado como explicação para este canal.
- A hipótese de falso positivo segue aberta: host público diferente, campos normalizados/omitidos ou eventos efetivamente configurados diferentes da allowlist. Para fechar, faltam a resposta redigida de `GET /webhook/find/{instance}` (ocultar caminho sensível da URL e valor do header; manter host, nomes dos campos e eventos) e eventos recentes do ledger do 30Sales mostrando aceite HTTP. Não recebemos evidência operacional de staging/produção neste turno; nenhuma chamada ou mudança externa foi feita.

## Diagnóstico do uso de IA e tokens — 29/11/2026

- A visão de plataforma agrega todos os `assistant_runs`, inclusive os `failed`; tokens nulos viram zero pela consulta e custo nulo entra na contagem “sem preço”. O relatório diário separa status, mas também exibe zero para tokens nulos. Falhas antes da resposta do provider não têm telemetria de uso; isso explica como execuções falhas aparecem sem custo e com tokens zero, mas os quatro 400 enviados não comprovam a composição das 32 execuções do painel. Confirmar status/modelo no banco autorizado antes de concluir a distribuição.
- A categoria `model_configuration` nos logs é uma heurística local sobre o texto do erro e não identifica o parâmetro rejeitado. O payload atual envia `claude-haiku-5-5` e omite `output_config.effort` para esse modelo. A Anthropic documenta esse ID e preços de $0.10/$0.50 por milhão de tokens até 100 mil e $0.50/$2.50 acima; a tabela local coincide. A correção de payload ainda precisa de uma geração sintética controlada em staging. Nenhuma chamada externa ou alteração de produção foi feita.
- A visão da plataforma foi ajustada para separar contagens concluídas/falhas/pendentes; falhas e pendências não entram nos totais de tokens/custo. Execuções concluídas com telemetria incompleta são contadas à parte e mostradas como indisponíveis quando não há dados de tokens. Chamadas manuais auditadas continuam como concluídas e reportam telemetria ausente quando não registrada.
- O relatório diário do SDR IA agora também conta apenas execuções concluídas como respostas/transcrições, separa falhas e pendências e exibe custo indisponível quando não há estimativa; custo parcial informa quantas execuções ficaram sem preço.
- Inspeção do adapter: tokens são lidos de `usage.input_tokens` e `usage.output_tokens`, mas o contrato do provider os aceita como opcionais; em respostas bem-sucedidas sem `usage`, persistimos `null` e custo fica indisponível. Erros Anthropic não têm tokens; o adapter conserva request ID/tipo e reduz o corpo do erro a uma categoria, sem registrar mensagem bruta. A categoria `model_configuration` usa correspondência textual ampla e não informa o campo rejeitado.
- Builds `npm run build` do backend e frontend passaram antes do último ajuste apenas de tradução no conteúdo acessível; refazer build do frontend. Nenhum teste automatizado, acesso ao banco de produção ou chamada ao provider foi feito. Staging continua necessário para validar Haiku 5.5 e telemetria real.

## Overflow em Importações e Relatórios — 29/11/2026

- O item 2 da lista de correções responsivas foi ajustado: o input real de arquivo em Importações não herda mais a largura aplicada aos campos visíveis; tabelas acessíveis ocultas do Relatório ficam recortadas sem ocupar largura do layout.
- `npm run build` do frontend e `git diff --check` passaram. O build mantém o aviso existente de chunk JavaScript acima de 500 kB.
- Próximo: confirmar visualmente o overflow nos três viewports; depois seguir para o item 3 (ações de Linhas de negócio e tabela da Central do closer). Sem commit/push.

## Cursor de leitura e badge do Inbox — 29/11/2026

- Corrigida a divergência entre a ordem exibida no histórico (`occurredAt`) e a ordem do cursor de leitura/consulta de não lidas (`createdAt`). O cursor agora acompanha o histórico visual; a consulta preserva o comportamento de registros antigos sem ID de cursor.
- Teste de regressão em `30sales-back/test/business-lines-isolation.e2e-spec.ts` cobre mensagens cuja ordem de chegada ao banco difere da ordem temporal e confirma que o cursor explícito e o cursor “até a mais recente” zeram a lista de não lidas. Build, migrations idempotentes no banco local isolado `30sales_test` e teste focado passaram. O fluxo visual com frontend e API integrados ainda precisa ser confirmado.
- Commit `5bf565b fix(inbox): align read cursor with timeline` enviado para `main`; sem deploy.
- Próximo: validar duas conversas e, se possível, dois usuários no ambiente local integrado; depois confirmar badge global, ponto na lista, divisor e restauração ao reabrir após a publicação autorizada.

## Correção da lista de passagens do closer — 29/11/2026

- A auditoria local do seed encontrou HTTP 500 em `GET /api/v1/handoffs?status=accepted...`. Stack trace: `row.firstActivityAt?.toISOString is not a function` no mapper de `handoffs.repository.ts`.
- O mapper agora aceita `Date | string | null` para o timestamp agregado e normaliza para ISO.
- Build `npm run build` do backend passou após tipar como booleano o `EXISTS` usado para `isHiddenForUser`.
- Atualização posterior: com o seed sintético no banco local descartável, `/api/v1/handoffs` e `/api/v1/handoffs/page` retornaram 200 e a tela renderizou dados. Ver a seção “Auditoria visual local” e o relatório para lacunas de conteúdo/filtros ainda pendentes.
- Validação de API concluída no container descartável `30sales-ux-audit-db`: filtros `accepted` (65 registros) e `returned` (25) não misturam status; conteúdo essencial dos cards está presente e os devolvidos têm motivo. Com limite 10, percorri todas as 7 + 3 páginas: 90 IDs únicos, contagens e ordem iguais entre `/handoffs` e `/page`, e `hasNextPage: false` na última página. Nenhuma mutação foi executada. A inspeção visual dos controles ainda aguarda browser automation disponível.

## Auditoria visual local — 29/11/2026

- Com seed sintético no banco descartável, foram percorridas as 17 rotas em Playwright em desktop (1440), tablet (768) e mobile (390). Sem erros JavaScript ou HTTP 5xx; avatares sintéticos ausentes respondem 404.
- Passagens do closer agora confirmadas em runtime: chamadas `/api/v1/handoffs` e `/page` retornam 200 e a tela renderiza itens.
- Achados responsivos detalhados em `docs/auditoria_interface_runtime_2026-11-29.md`: tabelas cortadas/ilegíveis em Leads, Contas, Central do closer, Canais e Auditoria; overflow horizontal em Linhas de negócio, Relatórios e Importações; Inbox empilhado com pouco espaço vertical no celular.
- Teste de leitura do Inbox reproduziu marcador persistente: selecionada conversa não lida, scroll em `.inbox-messages` ficou em 31/763 px; a classe `unread` e total 25 continuaram. Capturar chamada `/read` na próxima investigação.
- Abas clicadas e menu de ações da mensagem inspecionado sem executar ações destrutivas. Reação não validada porque seed não tem canal ativo. Nenhum provider real foi conectado, sincronizado ou acionado.
- Próximo passo: corrigir os achados de layout e o cursor de leitura; depois repetir toda rota nos três viewports e testar mutações apenas em registros sintéticos descartáveis.

## Avaliação dos logs de produção — 29/11/2026

- Quatro eventos distintos da mesma organização falharam na Anthropic com HTTP 400 não retryable e foram para revisão. Conforme orientação do usuário, o código agora envia literalmente `claude-haiku-5-5`, exibe Claude Haiku 5.5 e omite `output_config.effort` somente para esse modelo; Sonnet/Opus preservam `effort=low`. A aceitação do ID e a resolução dos 400 precisam ser confirmadas em staging com configuração autorizada; não houve chamada externa nem alteração em produção.
- Dois vídeos no mesmo canal Evolution falharam lendo o corpo após HTTP 201, em ambas as variantes, em cinco tentativas cada. Imagem/sticker passaram; provável falha específica do stream de vídeo/proxy/payload. Adicionei ao adapter local status, content type, Content-Length, bytes lidos e código de transporte seguro às falhas de leitura. Corrigi também o retry: `MEDIA_PROVIDER_CIRCUIT_OPEN` deixa o anexo pendente por cinco minutos e não o encerra pelo limite de tentativas enquanto o circuito está aberto; a chave do breaker agora inclui organização e canal interno. `npm run build` e `git diff --check` passaram; sem testes ou chamadas externas.
- Dois recibos `read` terminaram sem correspondência após dez tentativas/300 s. A implementação já aplica recibos pendentes ao persistir resposta de envio ou eco outbound da Evolution. Adicionei diagnóstico terminal, tenant-scoped, para diferenciar ID outbound encontrado em outro canal de ID sem outbound na organização; isso vale para futuras ocorrências, não altera os dois eventos existentes.
- Nova amostra de produção recebida depois disso contém quatro anexos de imagem concluídos em todas as etapas (`evolution_download`, `s3_upload`, `database_finalize`), sem nova tentativa de vídeo nem saída do reconciliador de status. Isso confirma o caminho de imagem nesse intervalo, mas não valida o circuito de vídeo nem esclarece os dois recibos antigos. Para fechar: observar uma próxima tentativa de vídeo com o diagnóstico atualizado e obter, para novos recibos órfãos, `matchOutcome` (`other_channel`/`no_outbound_in_organization`) ou correlação segura com envio e mensagem persistida. Eventos antigos permanecem inalterados.
- Detalhamento e limitações em `docs/auditoria_interface_runtime_2026-11-29.md`. Análise somente leitura dos logs fornecidos; sem acesso ou ação em produção.

## Cobertura do seed para auditoria de UI — 29/11/2026

- `scripts/seed-ux-demo.ts` mantém os 250 registros existentes e adiciona cobertura v3 idempotente com quatro canais Evolution simulados em estados conectado, conectando, desconectado e desconhecido, distribuindo conversas entre eles. Todos os canais ficam inativos, sem credenciais e com nomes `SIMULADO`; não há sincronização real nem envio externo.
- Cada conversa ganha exemplos de mensagem de mídia recebida, nota interna e saída com estados de entrega variados; uma em cada cinco recebe reação vinculada a uma mensagem existente. Uma amostra recebe anexos fictícios de imagem, documento, áudio, vídeo e sticker, em estado de falha para validar o componente de erro sem depender de arquivos externos. Mensagens ricas de enquete e cartão também foram adicionadas.
- O histórico das oportunidades ganha etapas intermediárias para permitir inspeção da linha do tempo; as 250 oportunidades existentes cobrem as 10 etapas comerciais. Build Nest e `git diff --check` passaram. A carga foi executada no banco local descartável; os achados da passagem visual estão no relatório `docs/auditoria_interface_runtime_2026-11-29.md`.

## Hierarquia operacional da Central do closer — 29/11/2026

- A fila principal agora exclui conversas não lidas por padrão; o contador persistente abre essa lista quando acionado. Isso evita que volume de conversas esconda tarefas, eventos e passagens que pedem ação.
- Contadores são derivados da base completa carregada, sem mudar ao aplicar busca ou filtro; antes, eram calculados sobre as linhas já filtradas.
- A faixa de indicadores virou compacta e o estado vazio explica que conversas não lidas continuam acessíveis. Textos pt-BR/en alinhados.
- Alterações em `CloserQueueWorkspace.tsx`, `.css` e catálogo i18n. `git diff --check` passou; sem build ou teste visual nesta etapa.

## Restaurar Inbox no fim do histórico — 29/11/2026

- A restauração guardava apenas `scrollTop` absoluto. Quando chegavam mensagens enquanto a conversa estava fechada, reabrir restaurava a posição antiga em vez do fim atualizado.
- A posição por conversa agora registra também se o usuário estava no fim. Ao reabrir, esse estado rola até o fim atual; posições intermediárias continuam sendo preservadas e a regra de primeiro item não lido continua valendo quando não há posição salva.
- Ao chegar ao fim, a leitura avança no backend até a mensagem inbound mais recente; a lista e o contador global de conversas não lidas são atualizados após confirmação.
- Alteração local em `InboxWorkspace.tsx`; `git diff --check` passou. Sem build ou testes automatizados nesta etapa.

## Ações e seletor de reação no Inbox — 29/11/2026

- Removida a contenção de pintura `content-visibility:auto` dos balões, que podia recortar os controles posicionados para fora deles. Em telas estreitas, os balões reservam espaço lateral para as ações; o seletor adapta as colunas à largura disponível e ganha camada/foco visível ao abrir.
- Os controles agora ocupam lados opostos: lead inbound com reação à direita e ações à esquerda; mensagem outbound da equipe com reação à esquerda e ações à direita.
- Polimento: alvos de ação compactos com transição curta (respeitando movimento reduzido), camada acima das mensagens vizinhas, foco visível e menu de ações abrindo para dentro do balão em mensagens inbound.
- Alteração local em `InboxWorkspace.css`; validar visualmente em tela estreita e desktop.
- Ajuste seguinte com base na captura: o seletor de reação fica limitado a 228px com grade compacta; o diálogo de informações da mensagem fica limitado a 460px de largura e 420px de altura.

## Reanálise de convites e avatares — 30/11/2026

- O fallback do avatar já é explícito: enquanto não há imagem, aparece o ícone; se a URL de objeto falhar ao renderizar, o `onError` retorna ao ícone. O backend guarda ausência confirmada por 24 horas e resposta válida por 30 dias. Erros transitórios 503 não são armazenados; um novo mount pode tentar novamente. A resposta visual e repetição após erro ainda precisam de validação no browser autenticado.
- A tela de equipe já separa erro de convites dos membros e exibe botão para atualizar. `teamApi.listInvitations` usa o endpoint organizacional do Better Auth; sessão, membership, permissão ou falha HTTP/contrato podem rejeitar a chamada. O repositório local contém o usuário sintético como owner, mas as credenciais locais salvas não autenticaram nesta retomada; não foi possível capturar status/corpo da resposta nem validar retry.
- Nenhuma causa raiz para a falha original foi confirmada; não alterei permissões, senha ou dados. D06/D07 permanecem abertos para validação runtime. O relatório `docs/auditoria_interface_runtime_2026-11-29.md` foi atualizado com a evidência estática e o próximo passo autenticado.

## Exclusão local de mensagem no Inbox — 29/11/2026

- “Apagar para mim” continua sendo individual e não chama o provider. A mensagem agora permanece como tombstone “Mensagem apagada para você”, com conteúdo/anexos/metadados redigidos na resposta da API e evento de auditoria tenant-scoped. A exclusão enviada pelo provider já aparece como “Mensagem apagada”.
- Não existe comando de exclusão para todos no adapter atual; não apresentar essa opção até haver suporte/confirmação externa.

## Destino Evolution privado bloqueado no envio — 29/11/2026

- A tentativa para Sofia falhou no preflight SSRF, antes de qualquer chamada à Evolution: `TARGET_NOT_PUBLIC` no canal `a7f52ba0-7bf3-4204-8ce8-89f882a1117a`. As mensagens da interface são compatíveis com esse bloqueio; não indicam erro do frontend nem rejeição do provider.
- Adicionada exceção operacional por hostname DNS exato em `EVOLUTION_ALLOWED_PRIVATE_HOSTS`. O guard de DNS só aceita endereços privados para hostnames explicitamente listados; a mesma exceção é aplicada à validação da URL na configuração global e nas credenciais. IPs literais, curingas e hostnames não listados seguem bloqueados.
- Para liberar o envio no ambiente, identificar o hostname da URL Evolution cadastrada e configurar somente esse hostname na variável do backend, em seguida atualizar/reiniciar o deployment. A URL e a chave da integração não aparecem nos logs fornecidos, então essa configuração ainda não foi aplicada nem validada em produção.
- `git diff --check` passou. Sem build ou testes automatizados nesta etapa.

## Atividade diária por vendedor e número — 28/11/2026

- Implementado indicador “Meu ritmo de hoje” na página Hoje, com contagem separada de novos contatos diretos e conversas de dias anteriores continuadas, barras de progresso e metas por número.
- Em Relatórios foi incluída visão diária de equipe, com filtro de data/unidade de negócio, contagem por responsável e número, progresso de metas e configuração de responsável/metas do canal para perfis de gestão.
- A API `GET /api/v1/reports/daily-activity` aplica tenant, permissões e escopo de linhas acessíveis. O cálculo usa conversas diretas únicas com mensagem outbound elegível no fuso do canal; inclui mensagens aceitas/entregues/lidas e ecos outbound Evolution. A migration Drizzle `0099_daily_channel_activity.sql` adiciona responsável e metas ao canal; ainda não aplicada.
- Polimento: o relatório deixa a data explícita, mostra totais de equipe, barras de progresso por pessoa/canal, preserva a visão de resultados se a configuração de canais falhar e recolhe os controles de gestão em uma seção expansível. Formulário diferencia erro/sucesso, desabilita salvar sem mudanças e mantém layout responsivo.
- Builds Nest/Vite e `git diff --check` passaram. Vite ainda alerta que o bundle principal excede 500 kB. Nenhum teste automatizado, inspeção visual, aplicação de migration, commit, push ou deploy foi executado.
- Limite conhecido: relatórios de datas passadas atribuem atividade ao responsável atual do canal. Se o número mudar de vendedor, será necessário registrar histórico efetivo de atribuição para reconstruir corretamente quem era responsável em cada dia.

## Navegação em abas nos relatórios — 28/11/2026

- Relatórios foi dividido em Visão geral, Atividade diária, Leads, Pipeline e Uso de IA. Filtros de período e linha ficam persistentes acima das abas. Implementada navegação por setas, Home/End, foco acessível e rótulos pt-BR/en; trocar de aba não refaz as consultas.
- Canais e Campanhas já tinham abas, conforme revisão. Inbox permanece como espaço integrado de atendimento; não dividido nesta alteração.
- Build Vite e `git diff --check` passaram. Sem inspeção visual em navegador ou testes automatizados; sem commit/push.
- O working tree já continha alterações do usuário, incluindo migrations `0097`/`0098` e mudanças de fotos de perfil, Inbox e Evolution; foram preservadas.

## Leitura e posição do histórico no Inbox — 28/11/2026

- A posição de rolagem do histórico agora fica memorizada por conversa durante a sessão; ao voltar, a timeline retoma de onde estava. Na primeira abertura, tenta posicionar no primeiro item não lido e só avança o cursor de leitura para mensagens inbound que entram na área visível.
- Removida a marcação automática de todo o histórico como lido ao abrir uma conversa. Avançar até o final atualiza o cursor gradualmente e limpa o indicador quando o último item não lido for efetivamente visto.
- Fotos de perfil do Inbox são buscadas sob demanda pela API Evolution, baixadas com limite/tipos MIME permitidos e armazenadas no S3 privado em `profile-pictures/{organizationId}/{personId}` — prefixo distinto dos anexos recebidos. O PostgreSQL guarda chave, MIME e data de consulta; cache positivo dura 30 dias e ausência de foto 24h. Nova rota de stream revalida tenant e acesso à linha; UI carrega apenas para conversas diretas Evolution e mantém o ícone fallback em grupos, outros providers ou falhas.
- Implementação separada em adapter Evolution, repository tenant-scoped, coordenação no InboxService, controller e prefixo próprio na abstração S3. Migration aditiva `0098_puzzling_talisman.sql`; builds backend/frontend passaram. Sem testes automatizados ou validação visual no navegador; Vite mantém o aviso existente de chunk principal acima de 500 kB.

## Diagnóstico dos erros de produção e prontidão operacional — 28/11/2026

- Logs apresentados em 27–28/11 confirmaram migrations e inicialização Nest bem-sucedidas; os sintomas recorrentes ainda são `ASSISTANT_MODEL_HTTP_400`, recibos Evolution não conciliados e falhas de transporte/leitura ao baixar vídeo.
- Código local agora resolve os nomes de modelo persistidos para IDs Anthropic ativos e exibe os nomes corretos na configuração. A resposta HTTP de erro do provider é lida com limite de 4 KiB, sem registrar mensagem bruta; logs estruturados incluem request ID, tipo e categoria segura para identificar a causa real dos HTTP 400 após rollout.
- Logs de download Evolution agora separam falha de rede, leitura de corpo e timeout e incluem somente códigos de transporte allowlisted, duração, limite de tempo, variante da requisição e tipo de mídia. Falhas de transporte passam a ser persistidas como provider indisponível, para acionar a política de retry/circuit breaker apropriada.
- Eventos de recibo Evolution enviados para revisão incluem canal, correlation ID, estado e fingerprint SHA-256 truncado do ID externo; o ID em claro não é logado. Correlação segue restrita por tenant, canal, provider e ID exatos.
- `npm run build` do backend e `git diff --check` passaram. Não houve testes automatizados, acesso a payloads novos de produção, chamada a provider ou rollout. Causas exatas de 400 e de falhas de vídeo ainda exigem observação dos novos campos após publicar o código; corrigir a causa com base nesses dados.
- O working tree já continha alterações de usuário em backend/frontend e migration `0097`; elas foram preservadas. As alterações seguem sem commit/push.

## Retomada da inspeção visual e funcional no Chrome — 25/11/2026

- Pedido: percorrer a aplicação no Chrome, revisar layout e funcionalidades em diferentes tamanhos de tela e exercitar fluxos com dados de teste. O usuário autorizou cadastrar registros, com a restrição explícita de não mexer no Inbox, que contém dados de produção. Evitar também envios reais e efeitos externos.
- A tentativa foi bloqueada antes de navegar: `cua.getState()` retornou `Sky Computer Use native pipe startup failed` e `The browser access host is unavailable`; `cua.getApp("Google Chrome")` falhou com o mesmo erro. O Chrome foi reaberto por solicitação do usuário, mas o conector continuou indisponível. Nenhum registro foi criado ou alterado.
- Ao retomar, restabelecer o controle do Chrome pelo CUA e conferir qual sessão/empresa está ativa. Fazer uma varredura ampla das páginas e fluxos, testando layouts desktop e estreitos/responsivos. Criar dados de teste somente fora do Inbox, identificar o que foi criado para permitir limpeza segura depois e não enviar mensagens nem executar efeitos externos.
- Correções anteriores foram commitadas e enviadas em `6582eb3` (`fix: polish AI and pipeline errors`); builds frontend/backend passaram. A branch `main` estava limpa e sincronizada com `origin/main` antes desta anotação.

## Intervalo de segurança da sincronização do Inbox — 25/11/2026

- Reduzido de 30 para 10 segundos o refresh de segurança da lista e conversa aberta enquanto o Inbox está visível. A entrega primária continua sendo por webhook/SSE.

## Investigação da sincronização de mensagens enviadas pelo celular — 25/11/2026

- Fluxo esperado: Evolution publica `MESSAGES_UPSERT`; o adapter distingue `key.fromMe`, registra mensagens recebidas pelo cliente como inbound e eco de mensagens enviadas pelo aparelho como outbound; transação grava a conversa/mensagem e emite `sales_inbox_updates`; o Inbox atualiza por SSE e mantém refresh periódico de segurança.
- `MESSAGES_UPSERT` e `MESSAGES_SET` estão na configuração do webhook. O suporte a ecos outbound está no commit `3552fde` (24/11), incluído em `origin/main` local; `MESSAGES_SET` histórico também preserva `fromMe`.
- Não foi possível confirmar o que aconteceu com a mensagem específica: CloudWatch não tem grupo identificável como `30sales` nesta conta/sessão e não há acesso à tela de eventos do canal neste contexto. Diagnóstico pelo sistema: em Canais → Eventos, filtre família Mensagem e confira próximo ao horário do teste por `evolution.messages.outgoing_echo` (outbound) ou `messages.upsert` (inbound), status e código de falha. Sem evento aponta para entrega/configuração/conexão do webhook; evento processado sem mensagem visível aponta para consulta/filtros/acesso do Inbox.
- Consulta read-only de grupos CloudWatch não encontrou grupo 30Sales. Nenhum código alterado nesta investigação.

## Menu lateral recolhível — 25/11/2026

- Navegação lateral agora pode ser recolhida em telas largas para liberar espaço para o conteúdo. O modo compacto mantém os destinos por ícones, conserva nomes acessíveis e a preferência fica salva no navegador; em telas móveis segue o menu existente.
- Build de produção frontend e `git diff --check` passaram. Sem inspeção visual em navegador ou testes automatizados.

## Polish da observabilidade de mídia — 25/11/2026

- Painel de saúde de mídia em Canais agora distingue carregamento, erro, fila limpa e resultados; mantém a última informação visível se a atualização falhar, separa tipo/estado, contagem e detalhes, e se adapta a telas estreitas.
- Anexos com falha no Inbox têm estado e diagnóstico em linhas separadas, com destaque visual discreto para a falha.
- Build de produção Vite e `git diff --check` passaram. Sem captura visual em navegador ou testes automatizados.

## Observabilidade do processamento de mídia — 25/11/2026

- Worker de anexos agora emite logs estruturados por attachment com início, etapa e resultado, tentativa, canal, tenant, tipo de mídia e correlation ID determinístico (ID do attachment). Não registra conteúdo, URL assinada, credencial ou chave S3.
- Falhas persistem código seguro e etapa (validação, credenciais, descriptografia, requisição/resposta Evolution, S3 ou finalização no banco). O Inbox mostra tentativas e causa técnica localizada para anexos indisponíveis.
- Em Canais → Eventos, painel de saúde resume falhas inbound e anexos pendentes/processando há mais de 15 min por tipo, incluindo etapa e horário mais antigo; atualiza automaticamente a cada minuto ou manualmente. Consultas limitadas a tenant, canal e linha acessível.
- Migration aditiva `0086_misty_wolfsbane.sql` adiciona `last_error_stage`; ainda não aplicada. Builds Nest/Vite, `drizzle-kit check` e `git diff --check` passaram. Testes automatizados, webhook real e rollout não executados.

## Download de áudio e espaço vertical do Inbox — 25/11/2026

- O código usa o bucket S3 privado `30sales`, na região `eu-west-1`, com chave `{organizationId}/{attachmentId}`; PostgreSQL guarda metadados/status e referências. As credenciais AWS continuam vindo da cadeia padrão do SDK e precisam ser fornecidas pela infraestrutura. Downloads autorizados verificam o tenant e auditam acesso.
- O endpoint de conteúdo agora retorna o MIME salvo no anexo, em vez de sempre `application/octet-stream`, para que o player de áudio receba o tipo correto. MIME é validado antes de ir ao header. Isso corrige reprodução de blobs disponíveis; não recupera anexos que falharam no worker ou cujo objeto não existe.
- Cabeçalho e breadcrumb do Inbox ficaram mais compactos, e o limite de altura da conversa foi aumentado para reaproveitar o espaço vertical.

## Preview e leitura de conversas no Inbox — 24/11/2026

- A lista agora preserva previews de texto/emoji e exibe nome de arquivo em mídia; reação cifrada ganha rótulo localizado em vez de parecer conversa sem mensagens. O emoji de uma reação cifrada não pode ser mostrado porque não vem descriptografado pela Evolution.
- O cursor de leitura considera mensagens que cruzam a área visível, inclusive quando o topo está parcialmente cortado; a API atualiza o ponto lido por usuário. Builds Nest/Vite e `git diff --check` passaram.
- O workflow da imagem backend com a migration `0084` concluiu com sucesso; build de imagem não confirma aplicação da migration nem rollout do serviço.

# Contexto de continuidade — 30Sales

## Menu de ações da mensagem no Inbox — 29/11/2026

- O menu dos três pontos agora mede a área disponível dentro do histórico e abre acima ou abaixo da mensagem conforme o espaço. Alinha para o lado que cabe na conversa e limita a altura com rolagem própria, evitando que ações fiquem escondidas pelo rodapé do Inbox.
- Alterações em `30sales-front/src/features/InboxWorkspace.tsx` e `.css`. Build de produção Vite/TypeScript e `git diff --check` passaram; sem inspeção visual em navegador nesta alteração.

## Seed ampliado para auditoria de interface — 29/11/2026

- `30sales-back/scripts/seed-ux-demo.ts` agora gera o conjunto `ui-demo-v2`, aditivo e idempotente, no tenant de demonstração já existente `Acme Brasil (dados de demonstração)`. Não cria um segundo tenant nem altera organizações reais; a própria empresa teste é esse tenant e os registros sintéticos são contas/contatos/leads dentro dele.
- Volume por carga: 250 contas, contatos e leads; 250 tarefas, oportunidades, conversas, handoffs, eventos do closer, notificações e eventos de auditoria; 750 atividades e fatos de qualificação; 1.166 mensagens; 84 propostas; 30 campanhas em rascunho com 300 vínculos de audiência; 4 linhas de negócio, 6 segmentos, 6 etiquetas, 8 perfis de assistente, 25 anexos em estado de falha para validar o estado visual, 10 conversas em grupo e 40 participantes. Isso permite navegar além da primeira página de 25 itens nas listagens principais.
- O canal é fictício, inativo e sem credenciais. Campanhas ficam exclusivamente em rascunho; assistentes ficam desativados. O seed não cria jobs, outbox/inbox de processamento, execuções de agente, credenciais, sessões, nem objetos em storage, evitando efeitos externos e dados operacionais falsos.
- Comandos no diretório `30sales-back`: `DEMO_DATABASE_URL=... DEMO_ORGANIZATION_ID=... DEMO_ACTOR_USER_ID=... DEMO_SEED_CONFIRM=LOAD_SYNTHETIC_DATA_IN_LOCAL_UX_DB npm run db:seed:ux-demo`; a URL precisa apontar para `localhost`/loopback, porta `55432`, banco `30sales`, e a organização/membro são validados pelo script. Para configurar login em uma instalação local limpa, usar `npm run db:seed:ux-demo-user` depois da carga v2. Atualização: a carga sintética foi executada no banco descartável local para a auditoria registrada neste documento; a nota anterior de indisponibilidade é histórica.
- Verificação: `git diff --check` passou. `npm run build` chegou ao Nest e apontou um erro TypeScript preexistente em `src/inbox/inbox.repository.ts:656` (`row.isHiddenForUser` inferido como `unknown`); não alterei esse código fora do escopo.

## Menu e ações de mensagem no Inbox — 28/11/2026

- A fileira de emojis deixa de aparecer automaticamente. Ao passar o mouse ou focar uma mensagem, o botão de reação abre o seletor completo; a posição vertical e o alinhamento horizontal consideram a área rolável do chat. O seletor fecha ao reagir, clicar fora ou pressionar Esc.
- Menu de três pontos oferece responder, encaminhar texto com destino selecionado e confirmação explícita, baixar anexos, copiar, consultar horário/direção/status de entrega, selecionar mensagens e apagar para mim. Seleção permite copiar ou apagar várias mensagens de uma vez; falhas parciais mantêm os itens não removidos selecionados.
- Polish: barra de seleção reserva altura acima da timeline e permanece em uma linha com rolagem horizontal em telas estreitas; botões de seleção têm rótulos acessíveis individuais. Encaminhamento informa quando não há destino disponível, atualiza a fila após envio e orienta conferir o destino quando o resultado fica incerto.
- Fixar/favoritar mensagem e apagar para todos não são oferecidos: não há comandos/provider capability e persistência local da mensagem que garantam esse comportamento. Encaminhamento suporta texto; anexos continuam com download individual.
- Build Vite e `git diff --check` passaram. Vite manteve o aviso conhecido de bundle principal acima de 500 kB. Sem teste automatizado ou inspeção visual no navegador.

## Hardening após pentest estático — 28/11/2026

- Evolution inbound valida canal ativo e segredo antes do parser JSON de 140 MB. Requisições Evolution autenticadas têm concorrência limitada por processo (`EVOLUTION_WEBHOOK_MAX_CONCURRENCY`, padrão atual 6); sobrecarga recebe 503 e `Retry-After`. O corpo continua limitado a 140 MB para compatibilidade, enquanto seu hash é calculado no parser sem guardar uma segunda cópia do Buffer.
- Chamadas de saída Evolution agora resolvem e validam DNS e conectam ao IP público validado, mantendo o hostname original para TLS; redirects seguem bloqueados. Abrange configuração/conexão de canal, descoberta, health check, inbox/mensagens, etiquetas, fotos, mídia e consultas de enquete.
- Better Auth declara explicitamente `X-Forwarded-For` e CIDRs confiáveis. Em produção, `TRUSTED_PROXY_CIDRS` é obrigatório e validado; preencher com os IPs/CIDRs reais do ingress, configurar o proxy para sobrescrever/encaminhar corretamente o header e impedir acesso direto ao pod. Não há manifests GitOps/Kubernetes/Helm neste workspace para atualizar, então esse valor deve ser definido no secret/config do deployment.
- Backend compilado com `npm run build`; `git diff --check` passou. Não foram executados testes automatizados, chamadas a providers, migrations ou deploy. O limite de 140 MB permanece. Mudanças locais de outras frentes foram preservadas.

## Ações por mensagem no Inbox — 25/11/2026

- Reações rápidas por mensagem agora aparecem diretamente abaixo da mensagem para quem pode responder, sem abrir o menu de emoji.
- Adicionada ação “Apagar para mim”: oculta a mensagem apenas para o usuário atual, preservando visibilidade para a equipe/contato. Persistência isolada por tenant, usuário e mensagem, com migration aditiva `0087_talented_lorna_dane.sql`.
- Exclusão para o lead ainda não foi exposta. A Evolution possui endpoint de exclusão para todos; Meta Cloud não oferece essa operação pelo adaptador atual. Antes de habilitar, precisa validar atributos da chave externa persistida (especialmente mensagens de grupo e mensagens enviadas pelo celular) e refletir confirmação/resultado incerto sem marcar falsamente como apagada.
- Builds backend e frontend passaram; `git diff --check` passou. Não houve teste automatizado, chamada a provider, aplicação da migration nem deploy.

## Foco do compositor de resposta/nota no Inbox — 25/11/2026

- Alternar entre “Resposta” e “Nota interna” agora move o foco para a caixa de texto, posicionando o cursor pronto para digitação. Sem alteração no conteúdo digitado ou no fluxo de envio.
- Build Vite e `git diff --check` passaram; não houve verificação visual em navegador.

## Reconciliação de recibos Evolution — 25/11/2026

- Investigação dos avisos do `EvolutionMessageStatusReconciliationWorker` identificou uma janela de corrida: campanhas e respostas do assistente gravavam o ID externo depois do envio sem consumir recibos de status que chegaram antes. Inbox já fazia essa associação.
- A associação foi centralizada em `pending-message-statuses.ts` e aplicada aos três caminhos. Ela exige organização, canal, provider Evolution e ID externo exatos, preserva progressão monotônica do estado e atualiza o ledger redigido; worker continua como fallback.
- `npm run build` do backend passou; `git diff --check` passou. Sem acesso aos eventos de produção ou execução de testes automatizados nesta sessão, então não é possível confirmar se todos os avisos anteriores foram causados por essa corrida. Após deploy, acompanhar novos avisos e revisar os eventos que já foram para análise.

## Diagnóstico de resposta de mídia da Evolution — 25/11/2026

- Logs de produção mostram anexos de áudio falhando cinco vezes em `evolution_response` com `MEDIA_PROVIDER_RESPONSE_INVALID`; não há evidência de chegada à etapa S3. A consulta AWS Logs nesta sessão não encontrou grupos acessíveis.
- Adapter Evolution agora registra, por variante (`full_message`/`message_key`), status HTTP, content type validado, tamanho do corpo, chaves de topo, tipo/tamanho do campo base64 e categoria segura de erro. Nenhum corpo, credencial ou URL é registrado. O correlation ID do attachment atravessa o provider.
- Novos logs mostram HTTP 201 e base64 válido, mas o schema rejeitava `mimetype` com parâmetro `codecs=opus`. O validador agora aceita esse parâmetro seguro; logs também identificam campos de resposta inválidos sem revelar valores.
- Build Nest executado após a alteração; sem teste automatizado, chamada real à Evolution, migration, commit, push ou deploy.

## Estado visível de falha ao enviar mídia — 24/11/2026

- O Inbox usava o mesmo check para mensagens aceitas e com falha. Falhas agora exibem X vermelho e rótulo localizado; resultado incerto usa ícone/estado âmbar. O check discreto continua indicando aceite/entrega/leitura.
- A ação de recuperação de anexo fica restrita a mídia recebida; não é oferecida para arquivos outbound sem fonte recuperável.
- Build Vite e `git diff --check` passaram. Sem inspeção visual em navegador nem envio de áudio real.

## Leitura progressiva no Inbox — 24/11/2026

- O cursor de leitura segue por usuário e conversa, agora com o ID da última mensagem inbound efetivamente visível; o backend valida tenant/conversa e só avança o cursor, inclusive quando mensagens compartilham o mesmo timestamp.
- A lista retorna o ID da primeira mensagem não lida. Ao abrir a conversa, a timeline posiciona nesse ponto e mostra um divisor localizado. Conforme a pessoa percorre mensagens inbound visíveis, o cursor avança; mensagens que chegam abaixo da área lida continuam não lidas.
- Migration aditiva `0084_inbox_message_read_cursor.sql`, ainda não aplicada. Builds Nest/Vite, `drizzle-kit check` e `git diff --check` passaram. Sem teste automatizado ou inspeção visual em navegador.

## Altura da busca no histórico do Inbox — 24/11/2026

- Corrigida a grade da conversa: o template tinha quatro faixas para cinco filhos, então o espaço flexível estava sendo atribuído à busca e comprimindo a timeline. A busca agora ocupa apenas sua altura natural; o espaço disponível vai para as mensagens.
- Reduzido também o padding vertical da faixa de busca.
- Build de produção Vite e `git diff --check` passaram; sem teste visual em navegador.

## Reações cifradas no Inbox — 24/11/2026

- `encReactionMessage` contém a chave da mensagem-alvo, além do payload e IV cifrados. A normalização agora persiste o ID externo do alvo em metadata tipado e deixa de classificar o evento com alvo válido como mensagem não suportada.
- A timeline mostra um marcador localizado de reação; o emoji permanece explicitamente indisponível enquanto a Evolution não fornecer a descriptografia.
- Builds de produção Nest e Vite e `git diff --check` passaram; sem webhook real nem teste automatizado nesta fatia.

## Polimento visual do histórico do Inbox — 24/11/2026

- Removidos os rótulos redundantes “Equipe” e “Contato” dos cabeçalhos de mensagens. O horário permanece; notas internas mantêm a identificação do autor e mensagens de grupo continuam mostrando o participante quando disponível.
- Tiques de entrega reduzidos para 12 px e aproximados do balão, mantendo o rótulo acessível por leitor de tela.
- Eventos Evolution `encReactionMessage` deixam de expor o nome técnico; o fluxo atual preserva o alvo e mostra um marcador localizado.
- Build de produção Vite e `git diff --check` passaram; não houve teste visual em navegador nem validação com webhook real.

## Atualização resiliente da conversa aberta — 24/11/2026

- O Inbox recebe atualizações imediatas por SSE; antes desta correção, a consulta periódica de 30 s só existia quando o stream reportava erro. Uma atualização recebida enquanto a busca de mensagens estava em andamento era descartada pela guarda de request em voo.
- A recarga agora enfileira uma consulta adicional quando há concorrência e mantém reconciliação de segurança a cada 30 s enquanto o Inbox está aberto/visível. O SSE segue como caminho imediato; a consulta de segurança também atualiza a lista e as mensagens abertas.
- Build de produção Vite e `git diff --check` passaram; sem teste automatizado ou validação em navegador.

## Status visual das mensagens no Inbox — 24/11/2026

- Removido o rótulo redundante “Recebida” das mensagens inbound. Mensagens outbound continuam mostrando relógio enquanto solicitadas, um check após aceite, dois checks após entrega e dois checks azuis após leitura.
- Build de produção Vite e `git diff --check` passaram; sem validação visual em navegador.

## Painel de dados do lead no Inbox — 24/11/2026

- Painel lateral de dados do lead fixado à área visível da janela em desktop, com altura própria e rolagem; impede que o painel fique parcialmente fora do Inbox quando aberto. Em telas menores continua no fluxo responsivo abaixo do histórico.
- Build de produção Vite e `git diff --check` passaram; sem validação visual em navegador.

## Mais histórico visível no Inbox — 24/11/2026

- Aumentada a altura útil do painel de conversa com base no viewport e reduzidos padding/altura inicial do compositor, reservando mais tela para a timeline. Em larguras menores, permanece o layout responsivo existente.
- Build de produção Vite e `git diff --check` passaram; sem validação visual em navegador.

## Recuperação manual de mídia inbound no Inbox — 24/11/2026

- Anexos inbound que falharam ainda com mídia cifrada de origem agora podem ser reenfileirados por ação compacta no próprio cartão. A API exige contexto ativo da organização, verifica mensagem não apagada, status terminal e material-fonte preservado; atualiza estado em transação, registra auditoria e notifica a timeline. Não tenta reenviar conteúdo ao contato.
- Builds backend Nest e frontend Vite e `git diff --check` passaram; testes automatizados, inspeção de logs da instância e implantação não executados.
- Limite: a recuperação depende da mídia de origem ainda estar preservada; se o provider não conseguir mais fornecê-la, o item falhará novamente e precisará de diagnóstico operacional.

## Recuperação de áudio recebido da Evolution — 24/11/2026

- Captura real mostrou mensagem de áudio recebida na timeline, mas o attachment terminou como `failed`. A Evolution v2.3.7 tem relato upstream de falha em `getBase64FromMediaMessage` para alguns áudios recebidos de iOS; o fluxo atual buscava somente usando o objeto enviado pelo webhook.
- O adapter agora faz uma segunda tentativa usando a chave da mensagem para a Evolution recuperar o objeto persistido na instância. Limite de resposta, timeout, validação base64, checksum e armazenamento tenant-scoped permanecem iguais.
- Build Nest e `git diff --check` passaram. Não houve acesso à mensagem real no provider, testes automatizados ou envio real. Uma attachment que já chegou ao estado terminal `failed` não é reprocessada automaticamente; validar com novo áudio após o rollout ou criar uma ação autenticada de reprocessamento se a recuperação retroativa for necessária.

## Envio de áudio WebM pela Evolution — 24/11/2026

- A captura de `MEDIA_TYPE_UNSUPPORTED` veio da API antes de qualquer chamada à Evolution. O código atual aceita `audio/webm`; o workflow do backend do commit `31d3a60` concluiu a publicação da imagem com sucesso (`45508650225`), incluindo esse suporte e o hotfix de DI. A publicação da imagem não comprova rollout no cluster.
- O adapter Evolution agora envia áudio em multipart para `sendWhatsAppAudio`, preservando o arquivo, o nome e o MIME original, mantendo também o campo base64 esperado pelo endpoint. Isso evita perder metadados do WebM no transporte backend→Evolution.
- Build Nest e `git diff --check` passaram. Não foram executados testes automatizados, chamada real à Evolution, sincronização manual do ArgoCD ou envio de mensagem.
- Próximo passo: commit/push e acompanhar a publicação da alteração do adapter pelo workflow normal; após rollout autorizado, repetir um envio de voz e inspecionar eventual rejeição posterior do provider.

## Polimento da onda de áudio no Inbox — 24/11/2026

- A prévia antes do envio usa player compacto, waveform com menos barras, menor altura e contraste mais suave; a gravação ao vivo também ocupa menos altura e usa tons mais discretos. Players do histórico e da janela de anexo mantêm tamanho normal.
- Build de produção do frontend e `git diff --check` passaram. Sem teste visual em navegador nesta fatia.

## Evolução das seis frentes Evolution/Meta — 24/11/2026

- Reconciliação durável Evolution implementada sobre o ledger `inbox_events`: recibos fora de ordem ficam pendentes e um worker periódico, tenant/channel-scoped, tenta associá-los à mensagem outbound. Após tentativas limitadas sem correspondência, ficam como falha revisável com código estável. Quando o retorno do envio traz o ID externo atrasado, o caminho de confirmação também reabre o evento pendente ou dead-letter e o conclui, preservando correlation ID. Nenhum reenvio automático e nenhuma migration.
- A tela Canais oferece reprocessamento manual apenas para recibo Evolution que esgotou tentativas por falta de mensagem correspondente. A command exige permissão de gestão, revalida tenant/linha/canal em transação, registra auditoria e zera a contagem de tentativas; payload inválido não pode ser repetido. O reprocessamento trata somente o recibo, nunca reenvia a mensagem.
- Builds Nest/Vite e `git diff --check` passaram. Testes automatizados não executados nesta fatia. Sem provider real, migration, commit, push ou deploy.

- Diretriz de escopo atualizada: priorizar a Evolution. Meta fica restrita aos contratos e assinaturas de adapter necessários para manter a arquitetura preparada; novas capacidades e comportamento específico da Cloud API ficam adiados.
- O correlation ID do request agora é acrescentado aos payloads redigidos de todos os registros de evento criados/atualizados por `WebhooksRepository`, incluindo mensagens, recibos, contatos, chats e grupos. Não há inclusão do payload original nem dados pessoais adicionais.
- Builds Nest/Vite e quatro suítes focadas (14 testes) passaram após a alteração anterior; `git diff --check` passou. Não houve conexão com provider real.
- O monitoramento agora consulta o webhook remoto Evolution e compara callback, segredo, opções e lista de eventos com o esperado. A interface diferencia configuração confirmada, divergente, ausente e consulta indisponível. A verificação periódica ocorre enquanto a aba Monitoramento está aberta; ainda não há alerta proativo em background.
- Após essa fatia: build Nest, build Vite e duas suítes focadas (7 testes) passaram. Sem migration ou chamada real à Evolution.

- O ledger de webhooks da tela Canais ganhou filtros server-side por estado/família e busca por evento/erro/correlation ID. O ID de correlação sanitizado é incluído quando há contexto da requisição em eventos genéricos e nos caminhos específicos de mensagens, status, contatos, chats e grupos. O escopo continua tenant + canal + linha acessível; o payload bruto não é exposto.
- Envelope adapters Evolution/Meta foram extraídos para `provider-webhook-envelope.adapters.ts`; normalizam lote/evento e validam segredo/assinatura. Fixtures sintéticas cobrem os envelopes e adapters.
- Corrigido o contrato frontend para aceitar metadata Evolution opcional de reply/reação, evitando rejeitar respostas com metadados parciais durante o carregamento do histórico.
- Verificações: build backend Nest, build frontend Vite, `drizzle-kit check`, `git diff --check` e 4 suítes focadas (14 testes) passaram. O teste e2e de PostgreSQL exige `BUSINESS_LINES_TEST_DATABASE_URL` apontando para banco de teste e ainda não foi executado.
- Status honesto das seis frentes: conteúdo e sincronização Evolution têm cobertura parcial; recibos fora de ordem com retry/dead-letter/manual replay, filtros de ledger e verificação de deriva do webhook durante monitoramento estão implementados. Confirmação ponta a ponta de callbacks continua pendente. Capacidades Meta específicas estão adiadas por escopo. Ver [`sofia_produto/08_eventos_integracoes_evolution_meta.md`](sofia_produto/08_eventos_integracoes_evolution_meta.md).
- O hotfix de DI do `WebhooksService` foi publicado em `main` no commit `34bd2bd` após o log de produção mostrar `Object` no token dos adapters; build e teste de resolução Nest passaram. O workflow de build/publicação estava em andamento na última consulta, sem sincronização manual do ArgoCD.
- Cobertura local adicional confirma que `MESSAGES_UPDATE` encaminha recibo `READ` e que `SEND_MESSAGE_UPDATE` sem mensagem correspondente é guardado para reconciliação. Duas suítes focadas passaram (7 testes). A validação real ponta a ponta e a conferência do ledger seguem pendentes até haver callback de instância Evolution autorizada; nenhuma mensagem real foi enviada.
- Próximo gate: acompanhar o workflow/rollout normal e validar callback Evolution em instância autorizada, confirmando a movimentação dos recibos no ledger.

## Reprodução e prévia de áudio no Inbox — 24/11/2026

- O player de áudio do Inbox usa controles próprios de play/pause, tempo atual/duração e busca por teclado ou ponteiro. Calcula uma forma de onda real com Web Audio para clips até o limite configurado; gravações maiores continuam reproduzíveis com uma trilha de progresso leve, sem decodificar tudo na memória.
- O mesmo player é usado para a prévia do arquivo escolhido antes do envio, mensagens de áudio no histórico e a janela de prévia do anexo. O blob segue vindo do endpoint autenticado/tenant-scoped; URLs temporárias são revogadas ao descartar o arquivo ou desmontar o player. Os textos de controles estão nos catálogos pt-BR/en; limites e parâmetros ficam em `inboxConstants`.
- Build Vite passou após a implementação. Não foi acrescentada gravação pelo microfone nem transcodificação de codecs: o envio continua pelo fluxo de arquivo de áudio suportado pelos adapters e a reprodução depende do codec suportado pelo navegador.

## Evolução das seis frentes do Inbox/WhatsApp — 24/11/2026

- **Sincronização e dedupe:** fixtures cobrem ecos `fromMe` tanto em `MESSAGES_UPSERT` quanto em `MESSAGES_SET`. Reconciliação agora também considera envios com anexo: só associa quando há exatamente um candidato pendente com texto, janela de ±2 minutos e conjunto de anexos compatível; candidatos ambíguos continuam sem associação heurística. A confirmação com payload redigido da instância Evolution segue pendente.
- **Conteúdo de mensagem:** cartão `externalAdReply` agora preserva título, corpo e link HTTP(S) para o Inbox; tipos desconhecidos preservam o nome técnico sanitizado e exibem uma mensagem localizada, em vez de parecerem uma mensagem vazia. Link malformado, fora de HTTP(S), com credenciais embutidas ou acima do limite é descartado. URL de thumbnail remota não é buscada diretamente, evitando SSRF e exposição de credenciais; a prévia dependerá de mídia recebida pelo adapter.
- **Adapters Evolution/Meta:** normalização de mensagens e status e operações de envio/mídia já passam por adapters. A consulta comum de participantes deixou de exigir JID `@g.us`; cada adapter valida seu ID externo. O serviço de webhook ainda faz autenticação e roteamento de envelopes por provider, e envio para grupo Meta permanece bloqueado.
- **Grupos:** participantes são consultados pelo adapter e snapshots são tenant-scoped. IDs Meta podem ser opacos e participantes sem telefone permanecem suportados. Ainda faltam callbacks reais de ciclo de vida e validação de grupo Meta elegível antes de ativar ingestão completa.
- **Escala do histórico:** busca no servidor, paginação de mensagens em blocos de 100 e lista de conversas paginada já estão implementadas. Carregamento progressivo mantém o scroll; os testes atuais desta fatia não medem latência/volume em dados representativos.
- **Entrega/rollout:** migrations `0082`–`0083` permanecem geradas, sem aplicação confirmada. Builds Nest/Vite, `drizzle-kit check`, `git diff --check` e duas suítes focadas (9 testes) passaram com variáveis fictícias. Nenhum payload/envio real, migration compartilhada, commit, push ou deploy nesta fatia.
- Próximos gates objetivos: validar mídia e `externalAdReply` com amostra redigida da Evolution; adicionar testes de integração do dedupe com anexos e tenant; extrair verificação/parse de envelope para adapters; confirmar capacidades e callbacks Meta no ambiente elegível; medir histórico com volume representativo; executar migrations e smoke test pelo rollout normal autorizado. Não afirmar paridade ou rollout concluído antes desses gates.

## Ecos de mensagens enviadas pelo WhatsApp móvel — 24/11/2026

- A normalização Evolution preserva `key.fromMe` em `MESSAGES_UPSERT` e `MESSAGES_SET`. Ecos são gravados como mensagens outbound da equipe, com mídia cifrada, sem unread/notificação/automação de inbound; um contato novo em envio direto cria conversa em modo humano. O Inbox identifica a origem como “Equipe · WhatsApp”; a metadata registra somente `provider_echo`, pois a Evolution não informa qual dispositivo originou a mensagem.
- Dedupe usa ID externo escopado por tenant/conversa. Se o eco chegar antes da confirmação do envio do Inbox, reconcilia a única mensagem outbound pendente de mesmo texto na mesma conversa e dentro de ±2 minutos; mensagens ambíguas não são associadas por heurística.
- Após o polish, builds de produção backend Nest e frontend Vite passaram e `git diff --check` passou. Sem testes automatizados, webhook real, migration, commit, push ou deploy nesta fatia.
- Limite: não se identifica qual dispositivo/usuário vinculado enviou a mensagem; a Evolution só informa que saiu da conta conectada. A importação de histórico Evolution continua limitada às conversas retornadas/normalizadas pelo provider e às regras de retenção da instância.

## Evolution e Inbox — mensagens, adapters, grupos e histórico — 24/11/2026

- Exibição de mensagens: anexos disponíveis de imagem, áudio e vídeo são carregados sob demanda na timeline; imagens de cartões Evolution aparecem no cartão; documentos/PDF continuam abrindo ou baixando pelo fluxo autenticado. Mensagens de localização, contatos e respostas interativas preservam o conteúdo normalizado no texto visível.
- Separação de providers: envio de texto, reply, reação, mídia, contato, consulta de participantes e download inbound passam por adapters Evolution/Meta; normalização de mensagens e recibos recebidos também saiu de `WebhooksService`. Cada adapter declara capacidades, sem habilitar reply a grupos Meta enquanto o envio desse fluxo não está suportado.
- Grupos: conversas conservam nome/JID, mensagens identificam autor Evolution e o painel de detalhes mostra participantes. Nova tabela tenant-scoped persiste participantes, telefone/nome, papel admin e presença; snapshots atualizam o estado completo e `GROUP_PARTICIPANTS_UPDATE` registra entradas, saídas e mudanças de admin com dedupe.
- Resiliência do painel de grupo: se a consulta de participantes ao provider falhar, a API devolve o último snapshot persistido com `stale: true`; a interface informa que a lista pode estar desatualizada.
- Históricos extensos: a timeline tem busca no servidor em texto e transcrição, carrega mensagens em páginas de 100 e aplica `content-visibility` às bolhas fora da viewport. A listagem de conversas continua paginada no servidor. Índice de mensagens inclui timestamp e ID para ordenar estável.
- Migrations Drizzle geradas `0082`–`0083` para participantes e ajuste do índice. Builds de produção frontend e backend passaram; `git diff --check` passou. Nenhum teste automatizado, webhook/envio real, migration aplicada, commit, push ou deploy nesta fatia.
- Limites: validação visual com payload real de campanha e mídia permanece pendente; Meta Groups/identidade de membros dependem da elegibilidade e capabilities do produto Meta configurado. A migration precisa ser aplicada pelo fluxo normal de rollout.

## Recibos WhatsApp isolados por provider — 24/11/2026

- A normalização de status Evolution e Meta saiu de `WebhooksService` para adapters específicos. Contrato `WhatsappMessageStatusDto`, hash/idempotência, timestamp, eventos não correspondentes e progressão monotônica no repository permanecem iguais; leitura da equipe continua separada do recibo de leitura do contato.
- Build Nest e `git diff --check` passaram. Testes automatizados, webhook real, commit, push e deploy não foram executados.
- Próximo passo arquitetural: extrair normalização de mensagens recebidas por provider, preservando o comando canônico tenant-aware e sem habilitar ingestão de grupos Meta antes da compatibilidade de identidade/metadata.

## Imagens de cartões no Inbox — 24/11/2026

- Imagens de mensagens Evolution com conteúdo rico de cartão agora são apresentadas dentro do cartão no Inbox. O blob autenticado só é solicitado quando a imagem se aproxima da viewport; falha mantém um placeholder e as ações de abrir/baixar.
- Build Vite e `git diff --check` passaram. Testes automatizados, payload novo real, commit, push e deploy não foram executados.

## Indicador de leitura no Inbox — 24/11/2026

- A leitura segue armazenada por usuário no backend. Após a confirmação do endpoint, a conversa agora remove imediatamente o indicador local de não lida; a fila sincroniza em segundo plano e mantém a regra de filtro “Não lidas”. Falha ao registrar leitura preserva o indicador.
- Conversas não lidas destacam nome e prévia; ações de resposta/reação ficam fora da área de texto do balão no desktop e permanecem visíveis e alcançáveis em telas pequenas.
- Build frontend e `git diff --check` passaram; sem testes automatizados.

## Inbox com mais área e cartões Evolution — 24/11/2026

- Inbox ampliado para usar a altura disponível: lista de conversas mais larga, histórico com rolagem própria, painel de lead/contato sobreposto quando aberto e carregamento de mensagens anteriores em blocos de 100. Ao abrir uma conversa, a timeline posiciona no fim; atualizações ao vivo preservam páginas de histórico carregadas.
- Lista agora mostra nome, telefone, horário e prévia da última mensagem com ticks de saída. Balões de saída usam verde e exibem ✓/✓✓, com ✓✓ azul para lida; responder e reagir ficam junto ao balão, e a fileira redundante de emojis do compositor foi removida.
- Webhook Evolution reconhece conteúdo de template hidratado como cartão (título, texto e URL segura) e tenta preservar a imagem como anexo para exibição/abertura autenticada. Inbox renderiza o cartão e ação externa apenas para URLs HTTP(S). Meta mantém contrato canônico independente, sem ativar grupos Meta.
- Builds de frontend e backend e `git diff --check` passaram nesta fatia. Testes automatizados, validação com novo payload real da Evolution, envio e deploy não foram executados.

## Clareza de status e limite diário — 24/11/2026

- Ajustados os textos da configuração de canais para explicitar que o limite conta envios do número, ignora mensagens recebidas, inclui envios aguardando confirmação e exclui falhas confirmadas. O contador agora se chama “Envios computados hoje”; o reinício continua exibindo a meia-noite e o fuso configurado.
- Inbox distingue “Lida pelo contato” (status do envio) de “Não lidas pela equipe” (leitura da conversa pelo usuário). O estado `received` permanece próprio das mensagens inbound.
- O valor `1 de 500` da captura não prova divergência: ele pode incluir outro envio do dia que não está marcado como falha. A regra no backend conta mensagens outbound do canal com status diferente de `failed`; para confirmar um caso específico seria necessário comparar os registros daquele canal.
- Build Vite e `git diff --check` passaram. Não rodei testes automatizados nem alterei a lógica do contador.

## Arquitetura Evolution × Meta para Inbox — 24/11/2026

- A intenção é integração completa por adapters para ciclo de entrada/saída, anexos, contatos, grupos, estado do canal e capacidades; a Inbox e as regras tenant-aware permanecem no domínio 30Sales. Decisões e lacunas estão em [`sofia_produto/14_adapters_integracao_whatsapp.md`](sofia_produto/14_adapters_integracao_whatsapp.md).
- Fatia local atual: contratos/registry para envio de texto, mídia, contato e download inbound; consulta de participantes Evolution e Meta; prévia autenticada de anexos na Inbox. Meta Groups API existe para empresas elegíveis com OBA, então não assumir incompatibilidade geral com grupos.
- Ainda aberto antes de considerar a separação completa: extrair normalização/autenticação de webhooks por provider; generalizar ingestão, identidade/metadata e persistência de grupo (incluindo BSUID Meta); permitir envio Meta a grupo apenas via capacidade elegível; cobrir estados/status, mídia e tipos de mensagem por contratos canônicos. Nenhuma chamada real ou deploy.
- Ordem ajustada após rastrear `WebhooksService` até `WebhooksRepository`: primeiro generalizar o comando de entrada e persistência canônica (provider, identidade, mídia, tipo e metadata); depois mover autenticação/normalização de envelopes para adapters. A extração isolada agora deixaria lógica duplicada ou habilitaria incorretamente grupos Meta no ramo hardcoded como Evolution. Próxima fatia precisa manter a ingestão de grupos Meta bloqueada e provar mensagens individuais dos dois providers sem mudança semântica.
- Primeiro ajuste dessa etapa: `recordIncomingMessage` agora persiste uma conversa de grupo sob `input.provider` (inclusive busca/deduplicação da conversa), registra metadata na chave do provider e associa anexos ao provider correto. Grupos Meta continuam sem normalização/ingestão ativada e envio permanece bloqueado. Builds Nest e Vite e `git diff --check` passaram; sem testes automatizados, migration, envio real ou deploy.
- Frontend Vite passou após prévia de imagem/vídeo/áudio/PDF; backend Nest passou após correção de narrowing tenant-safe e consulta de membros. Sem testes automatizados conforme escopo desta rodada; executar ambos os builds novamente após as alterações finais.

## Respostas citadas e reações no Inbox — 24/11/2026

- O compositor oferece atalhos de emoji para enviar como texto. Mensagens com ID externo permitem resposta citada e reação por emoji; a API valida o alvo no mesmo tenant/conversa, rejeita mensagem apagada ou sem ID externo e exige uma única sequência de emoji para reação.
- Evolution envia replies com `quoted` e reações por `sendReaction`; WhatsApp Cloud usa `context.message_id` e o tipo `reaction`. O registro do Inbox mantém metadata da citação/reação e o retorno da mensagem inclui o ID externo para ações posteriores. Não há migration.
- Builds Nest e Vite passaram; `git diff --check` passou. Testes automatizados e envio real não foram executados. Rollout não iniciado.

## Fixtures de webhooks Evolution — 24/11/2026

- Adicionados testes com payloads sintéticos redigidos: `PRESENCE_UPDATE` de grupo mantém tenant/canal/JID/participante no roteamento; `MESSAGES_SET` com `isLatest`/`progress` enfileira mensagens diretas e de grupo com identificadores externos consistentes.
- Backend: 11 suítes/42 testes, build Nest, `drizzle-kit check` e `git diff --check` passaram com variáveis fictícias de teste. Sem conexão real à Evolution e sem migration/deploy.

## Acompanhamento do rollout — 24/11/2026

- Argo CD consultado em modo somente leitura: `sales-back` estava saudável, mas sincronizado à revisão GitOps `3e4da26` e rodando a imagem `main@sha256:b778b3bb…`, ainda sem evidência de conter os commits recentes do Inbox. O evento de startup probe recusada visto antes não se repetia no estado atual.
- O workflow de publicação do backend acionado pelo commit `de8f3ac` continuava `in_progress`; GitHub Actions ainda não disponibilizava logs do passo de build. Nenhum deploy foi iniciado.
- Permanecem sem confirmação: aplicação das migrations `0079`–`0081` no banco de teste e entrega de payload real da Evolution 2.3.7. A sessão não tem `DATABASE_URL`/`TEST_DATABASE_URL` nem payload real redigido; fixtures sintéticos não fecham esses gates.
- Estado de migration remoto continua não confirmado: `DATABASE_URL` e `TEST_DATABASE_URL` não estão configuradas localmente. Os fixtures validam o formato implementado, não substituem webhook real da versão 2.3.7.

## Continuação — presença Evolution no Inbox — 24/11/2026

- Eventos `PRESENCE_UPDATE` reconhecem `composing` e `recording` para conversas Evolution existentes. O backend publica um evento SSE efêmero; a interface mostra “Digitando…”/“Gravando áudio…” e limpa após 10 segundos ou ao trocar de conversa.
- A busca sempre inclui organização, canal e identificador externo; JIDs `@lid` sem correspondência telefônica segura são ignorados. Não cria conversa nem persiste presença. Cada entrega SSE revalida membership e acesso à linha. Limitado a 20 participantes por evento de grupo.
- Builds de produção Nest e Vite passaram; `git diff --check` passou. Não foram executados testes automatizados nem validado webhook real da Evolution. Sem migration ou deploy.

## Verificação Evolution e Inbox — 24/11/2026

- Inventário de integração atualizado: presença `composing`/`recording` e sincronização de nomes por `CONTACTS_SET` estavam descritas incorretamente como eventos sem handler. `MESSAGES_SET` já importa mensagens de conversas conhecidas, inclusive grupos; tipos já normalizados incluem texto, mídia, localização, contatos, botões/listas, enquetes, reações e citações.
- Backend: 10 suítes/40 testes passaram usando variáveis fictícias de teste; o primeiro disparo sem `DATABASE_URL`/`BETTER_AUTH_SECRET` falhou na validação de ambiente antes dos testes. `drizzle-kit check` passou. Frontend build passou.
- GitHub Actions do commit `d0c0f07`: frontend publicado com sucesso ([run 45441291258](https://github.com/3035tech/30sales/actions/runs/45441291258)); backend ainda em andamento na última consulta ([run 45441291271](https://github.com/3035tech/30sales/actions/runs/45441291271)). Esses workflows publicam imagens, não aplicam migrations nem fazem deploy.
- Estado remoto das migrations `0079`–`0081` não foi consultável nesta sessão. O contexto anterior registra que foram geradas, sem confirmação de aplicação; confirmar no banco de teste depois do rollout autorizado. Nenhum webhook real/payload redigido da instância ficou disponível; smoke test permanece pendente. Não enviar mensagem nem fazer deploy sem autorização específica.

## Continuação — conversas de grupo e enquetes Evolution no Inbox — 24/11/2026

- A timeline reconhece `pollCreationMessage`, V2 e V3, extraindo pergunta e até 20 opções para metadata estruturada já compatível com `messages.provider_metadata`. Não interpreta votos criptografados; renderiza opções na conversa.
- Webhook Evolution agora aceita grupos `@g.us`, mantém o participante como metadata do autor, e cria conversa sem contato/lead e sem automação. Inbox lista o nome do grupo, envia texto/mídia para o JID e notifica membros autorizados da linha/organização. Grupos só respondem via Evolution; canais Cloud seguem individuais.
- Migration aditiva `0081_evolution_groups.sql` modela tipo, nome e destinatário externo da conversa; gerada, não aplicada. Histórico opcional continua compatível com lotes anteriores e só acrescenta mensagens a conversa já conhecida. Builds Nest/Vite, `drizzle-kit check` e `git diff --check` passaram. Testes automatizados não executados; nenhum payload real da Evolution foi usado.
- Limites conhecidos: sem título no primeiro evento, grupo usa JID até chegar um evento de metadados; votos de enquete criptografados não são interpretados; grupos não passam por Sofia/automação nem entram em leads. Próximo gate: build/typecheck, sem aplicar migration nem fazer deploy.

## Continuação — nomes de grupos via eventos Evolution — 24/11/2026

- `GROUPS_UPSERT`/`GROUP_UPDATE` atualizam título e JID de grupos já conhecidos na mesma organização/canal. Eventos são deduplicados no ledger e atualizam a timeline via SSE; não criam conversas sem mensagens nem importam agenda de grupos. `GROUP_PARTICIPANTS_UPDATE` continua somente no ledger.
- Histórico `MESSAGES_SET` pode reconciliar mensagens de grupo quando a conversa já existe; conversas desconhecidas continuam sem criação retroativa. Sem migration nova. Builds Nest/Vite, `drizzle-kit check` e `git diff --check` passaram. Nenhum evento real foi enviado/testado.

## Continuação — envio de texto e metadata Evolution — 24/11/2026

- Captura do Inbox mostrou recusa do provider após a preparação local do envio. O adapter Evolution enviava `textMessage: { text }`; o DTO oficial de `sendText` espera `number` e `text`. Corrigido o payload para `{ number, text }`, sem envio real para validar.
- Nova fatia local: mensagens Evolution inbound agora extraem metadata tipada para reação (ID da mensagem alvo + emoji) e resposta citada (ID + trecho textual limitado a 2.000 caracteres). Metadata é persistida em `messages.provider_metadata`, incluída no contrato/API e apresentada na timeline com texto citado localizado em pt-BR/en. Sem guardar o payload bruto do provider.
- Migration aditiva `0080_evolution_message_metadata.sql` gerada; não aplicada. Rollback seguro removendo a coluna nova; rollback de código deixa coluna nula sem afetar leitores antigos. Payloads `MESSAGES_SET` previamente enfileirados seguem válidos via metadata opcional/default nulo.
- Builds Nest e Vite e `drizzle-kit check` passaram; `git diff --check` passou. Testes automatizados não executados. Mudanças locais, sem commit, push, migration compartilhada ou deploy.
- Próximo: suporte a grupos/JID e presença; ampliar tipos ricos do Inbox; validar payload `MESSAGES_SET` com evento redigido/seguro da instância 2.3.7. Aplicar migrations `0079` e `0080` somente pelo rollout autorizado.

## Continuação — estado de chats Evolution — 24/11/2026

- Conversas diretas já existentes sincronizam `archived`, `pinned`, `unreadCount` e remoção via `CHATS_SET/UPSERT/UPDATE/DELETE`. O estado técnico do provider não substitui status comercial nem leitura por usuário; a exclusão remota preserva conversa/mensagens. Chats sem conversa correspondente e grupos permanecem no ledger. A versão Evolution 2.3.7 usada pelo ambiente tem issue upstream que descarta `archived`/`unreadCount` antes do webhook; o receptor é best-effort e não consegue recuperar campos que o provider não envia.
- O Inbox expõe badges de arquivada/fixada/removida e contador do WhatsApp, pt-BR/en. Migration aditiva `0078_evolution_chat_state.sql` gerada; não aplicada em ambiente compartilhado.
- Builds Vite/Nest e `drizzle-kit check` passaram nesta rodada; testes automatizados não foram executados.
- `MESSAGES_SET` agora usa a tabela específica `evolution_history_batches`: lotes de até 25 mensagens normalizadas, cifradas com AAD tenant/canal, deduplicação, lease recuperável, retry exponencial limitado a cinco tentativas e expurgo do payload após sucesso/falha terminal. O worker só importa inbound para conversas diretas existentes, atualiza a timeline sem reabrir conversa e não gera outbox, notificações ou eventos de closer. Migration `0079_evolution_history_batches.sql` gerada, não aplicada. Build Nest e `drizzle-kit check` passaram; sem testes automatizados, commit, push ou deploy.
- Ainda pendentes: grupos/JID no envio e Inbox, presença, reações/citações estruturadas, tipos ricos e confirmação de payload real de MESSAGES_SET na instância 2.3.7. A migration 0079 precisa ser aplicada antes que o worker possa processar lotes no ambiente.

## Continuação — integração Evolution e webhooks — 24/11/2026

- Implementação adicional Evolution → Inbox: recibos `SEND_MESSAGE_UPDATE` agora passam pelo reconciliador existente; `MESSAGES_EDITED` atualiza texto quando o conteúdo chega legível; `MESSAGES_DELETE` marca tombstone e oculta corpo/transcrição/anexo na interface; IDs do evento são deduplicados e a timeline recebe notificação live. Eventos com hífens são normalizados para o nome canônico. Localização e vCard básicos são renderizados como texto. Migration aditiva `0077_evolution_inbox_message_tombstones.sql` adiciona `messages.is_deleted`; contratos/API e Inbox mostram estado apagado localizado.
- Builds Nest e Vite passaram; `drizzle-kit check` passou. Não rodei testes automatizados nem validei evento real na Evolution. A árvore permanece local, com as mudanças anteriores desta integração também presentes; sem commit, push, alteração do Manager ou deploy.
- Ainda fora da sincronização: importação de histórico por `MESSAGES_SET` (precisa lote/job limitado para não bloquear callback nem reprocessar conversas antigas), estado de chats/arquivamento/leitura, grupos, presença, respostas/citações, botões/listas/enquetes/reação estruturada, e edição cujo texto a Evolution 2.3.7 não fornece. A release 2.3.8 reporta correção de mensagens recebidas em atraso quando a instância fica aberta; avaliar atualização pelo GitOps antes de atribuir perdas de inbound ao 30Sales.

- Revisado o cadastro e fluxo de callbacks Evolution v2.3.7. O backend passa a confirmar cada configuração com `GET /webhook/find/{instance}`, conferindo URL, cabeçalho secreto, modos e lista integral de eventos. O inventário documenta `MESSAGES_EDITED` e `SEND_MESSAGE_UPDATE`, aceitos no schema/API da tag 2.3.7 mesmo ausentes da lista da interface Manager.
- Corrigida a associação de recibos de entrega fora de ordem: status que chega antes do retorno do envio fica no ledger sem corpo/número e é reconciliado quando o ID externo é persistido; status tardio segue o processamento normal. O ID externo do evento mantém deduplicação entre os dois caminhos.
- Validação backend: build passou; Jest passou com 10 suítes/40 testes; `git diff --check` passou. Foi alinhado um teste antigo ao comportamento atual de exclusão local sem chamar DELETE remoto. Nenhum teste real de envio pelo Inbox foi feito: a sessão anterior não tinha conversa para o telefone de teste e nenhuma mensagem adicional foi enviada.
- Alterações locais, sem commit, push, configuração no Evolution online ou deploy. Para confirmar callback fim a fim, é necessário retomar com conversa de teste existente no Inbox e configuração Evolution acessível; repetir configuração por Canais agora também valida a leitura de retorno.

## Continuação — métricas de campanha — 23/11/2026

- Actions do commit `48f3c9f` concluiu com sucesso o build/publicação do backend: [run 45152646443](https://github.com/3035tech/30sales/actions/runs/45152646443). Nenhum deploy foi executado.
- Corrigida a atribuição da métrica de reuniões: reunião ligada a oportunidade criada antes da mensagem outbound não conta como resultado da campanha. A mesma regra vale para o detalhe por lead; oportunidades criadas e ganhos já exigiam criação após a mensagem. Estados de entrega e tipo de atividade usados por essas consultas agora vêm de constantes de domínio.
- Cobertura em PostgreSQL descartável: oportunidade marcada como ganha antes da campanha, reunião posterior à mensagem; a campanha mantém enviados/entregues em 1 e contabiliza reuniões, oportunidades criadas e ganhos em 0. `test:business-lines` passou com 16/16; backend `npm run build`, Jest unitário (8 suítes/28 testes) e `git diff --check` passaram. Container temporário removido.
- Próximo: revisão, commit/push e verificar Actions da correção. A paridade completa ainda depende dos exports aprovados do n8n, baseline Twenty/Chatwoot, integração de agenda, providers configurados e smoke autenticado em teste. Sem migration compartilhada, deploy ou mensagens reais.

## Continuação do fechamento Sofia — 23/11/2026

- Corrigida a janela de revogação de acesso nas commands mutáveis do Inbox: autorização, membership da organização, estado da linha e associação usuário-linha são revalidados dentro da transação. Locks `FOR SHARE` na linha e memberships serializam as commands com remoção/alteração dos vínculos. A atribuição também confirma o vínculo atual do responsável na mesma transação.
- Teste de integração PostgreSQL reproduz revogação entre leitura de acesso e `claim`; a operação retorna `not_found` e não assume a conversa. Suíte `test:business-lines`: 15/15; backend `npm run build` e Jest unitário: 8 suítes/28 testes passaram; `git diff --check` passou.
- Próximo: remover o PostgreSQL temporário, rever diff, commit/push e conferir Actions. Isso não remove os bloqueios externos de paridade Sofia descritos abaixo; sem deploy nem migration em ambiente compartilhado.

## Validação do candidato para teste Sofia — 23/11/2026

- Cobertura adicional de qualificação: o teste de integração cria dois fatos para o mesmo lead sem sobrescrever o anterior, confirma dois eventos de auditoria e bloqueia leitura/escrita por outra organização. `test:business-lines` passou com 14/14 casos após aplicar migrations num PostgreSQL descartável; container removido.
- Branch `feature/lead-qualification-data`, commit `4f4ac23`, sincronizada com `origin`; árvore limpa antes deste registro.
- GitHub Actions de build/publicação passaram para frontend e backend no SHA `4f4ac23`: [frontend](https://github.com/3035tech/30sales/actions/runs/45145556300), [backend](https://github.com/3035tech/30sales/actions/runs/45145556374).
- Validação local repetida: `npm run build` passou no frontend e backend; `npm test -- --runInBand` passou com 8 suítes/28 testes; `npm exec drizzle-kit check` passou.
- Banco PostgreSQL Docker descartável, criado apenas para este teste e removido ao final: as migrations completas do repositório foram aplicadas com sucesso; `test:business-lines` passou com 13/13 casos. A primeira execução sem schema preparado falhou por falta de `auth.organization`; após aplicar as migrations ao banco vazio, a suíte passou. Nenhum dado ou ambiente compartilhado foi usado.
- **Resultado:** código pronto para iniciar QA em ambiente de teste. Isso não comprova paridade completa da Sofia nem prontidão para produção: continuam pendentes exports aprovados dos workflows n8n, baseline/reconciliação de Twenty e Chatwoot, definição e validação da agenda, configuração dos providers e smoke autenticado no ambiente de teste. Não houve deploy, envio de mensagens ou migration em ambiente compartilhado.

## Polish após revisão do fechamento — 23/11/2026

- Candidato local consolidado no commit `265ef2f` (`feat(crm): add lead qualification history`); árvore limpa após a consolidação. Sem push, aplicação de migration em ambiente compartilhado ou deploy.
- Corrigido um `\\n` literal no CSS de contatos da conta, que invalidava o seletor de ações/estilos novos; regras foram separadas e a lista agora empilha conteúdo e ação em telas estreitas.
- Ficha de contatos/qualificação de leads invalida a consulta inicial anterior ao trocar de lead ou fechar o modal, evitando respostas atrasadas exibirem dados da ficha errada.
- Migration `0075_dear_wendell_rand.sql` recebeu o nome descritivo `0075_account_people_revocation.sql`, com tag correspondente no journal; SQL permanece idêntico. `drizzle-kit check` confirmou a cadeia.
- Escopo de importação corrigido: removidos os novos endpoints de resolução de candidatos, mapeamento CSV de fatos, lógica de escrita/atualização, controles de UI e contratos/i18n correspondentes. O preview/import existente foi preservado; esta versão não altera qualificação via importação. Builds front/back e `drizzle-kit check` passaram após a remoção; `git diff --check` passou.
- Validação após o polish: builds de produção front e back passaram; oxlint focado em `LeadsWorkspace.tsx` passou sem erros e registrou seis avisos preexistentes de `setState` em efeitos; `git diff --check` passou. Nenhum teste foi executado nesta rodada.
- Estado de release permanece conforme a seção abaixo: alterações locais, sem commit/push/deploy ou aplicação de migrations em ambiente compartilhado.

## Fechamento para produção — 22/11/2026

- Corrigidos erros TypeScript que impediam os builds: constantes de segmento de conta centralizadas, tipos de fatos de qualificação alinhados aos enums existentes, consultas Drizzle reformatadas e estados de paginação tipados como `number`; exportado o contrato de paginação de fatos e preservada a tipagem dos leads importáveis.
- Comparações de status/resultado nos arquivos alterados foram alinhadas a enums/constantes; a busca no diff não encontrou comparação nova direta com literal string ou número.
- Validação local atual: builds de produção passaram no backend e frontend; Jest passou com 8 suítes/28 testes; `npm exec drizzle-kit check` passou; `git diff --check` passou; oxlint do frontend terminou sem erros, mas mantém avisos em hooks/efeitos e pureza de renderização.
- `npm audit --omit=dev --audit-level=high` do frontend encontrou zero vulnerabilidades. O audit do backend reportou quatro vulnerabilidades moderadas ligadas ao `drizzle-kit`/`esbuild`; não foi aplicado `npm audit fix --force` porque propõe downgrade incompatível. Confirmar a classificação no lockfile e resolver sem mudança breaking antes de remover o gate de dependências.
- A branch é `feature/lead-qualification-data`, baseada no commit `b129355`; as alterações desta rodada continuam locais. Não houve commit, push, migration em banco compartilhado, envio de mensagens ou deploy. Push nesta configuração publica imagens GHCR automaticamente.
- Nova busca confirmou que este checkout contém as especificações/mapeamentos, mas não os exports de workflows n8n nem snapshots operacionais de Twenty/Chatwoot; `.github/workflows` contém apenas builds/publicações de imagem e não há manifesto GitOps no checkout. Portanto, push geraria imagens, mas não comprovaria deploy ou rollout.
- **Release segue bloqueada.** Ainda não há revisão do diff completo para definir o escopo exato, evidência dos exports/workflows ativos do n8n, baseline de dados e histórico do Chatwoot/Twenty, configuração/validação de providers em ambiente, CI para estes arquivos locais, aplicação planejada das migrations `0072`–`0075`, smoke autenticado com dados de teste, nem confirmação de saúde do ambiente/GitOps. A importação geral de leads não é objetivo deste fechamento e não deve ser ampliada sem retomada explícita.
- Próximo passo seguro: revisão do escopo e das migrations; depois preparar plano do ambiente alvo, backup/janela e aceite de operação. Só então executar a sequência aprovada de migration, publicação e smoke. Não declarar esta versão pronta para produção enquanto os gates acima não tiverem evidência.

## Revisão de UX dos fluxos principais — 20/11/2026

- Inbox em telas até 760 px agora apresenta a fila primeiro, depois a conversa e por fim os dados do contato. Selecionar uma conversa leva à área de leitura e o cabeçalho permite voltar à fila. Mensagens/conversas preservadas continuam visíveis quando uma atualização falha; os estados de erro oferecem retentativa explícita.
- Histórico de mensagens usa `role="log"`, `aria-relevant="additions text"` e `aria-atomic="false"`, para leitores de tela anunciarem novas mensagens sem tratar toda a conversa como um único bloco atômico.
- Pipeline, lista de linhas comerciais e cadastro/lista de canais oferecem retentativa junto dos erros, inclusive quando ainda não há dados carregados. O checklist do onboarding permite repetir a consulta quando a leitura de configuração falha.
- O painel de notificações fecha com `Esc` ou clique fora, devolve foco ao acionador no fechamento por teclado, oferece retentativa mantendo os resultados anteriores e, em telas até 640 px, fica ancorado dentro das margens do viewport (incluindo safe area).
- A configuração da Evolution já cobria carregamento, falha de leitura com retentativa, teste diferenciado por credencial/endereço e estados de salvar/sucesso; formulário e painel adaptam para uma coluna em telas pequenas. A ordem visual responsiva foi conferida no CSS, mas ainda precisa de inspeção autenticada no navegador.
- Checklist de configuração de linha comercial agora mostra números nas etapas pendentes e destaca a próxima etapa obrigatória (`aria-current="step"`); itens concluídos permanecem marcados e leads opcionais para inbound não bloqueiam a sequência.
- Erro reportado no Chrome: o chunk com hash de `PlatformWorkspace` respondeu 404 e a importação lazy deixou a tela vazia. A causa exata (cache ou pods em versões diferentes na publicação) não pode ser determinada pela captura. Foi adicionado Error Boundary ao redor das rotas, com recuperação localizada pt-BR/en, botão de recarregar e ilustração local WebP (`public/illustrations/support-recovery.webp`, ~141 KB); o fallback não importa componentes compartilhados pesados.
- `npm run build` passou, oxlint de `main.tsx` e do Error Boundary passou sem avisos, e `git diff --check` passou. Não foi possível reproduzir o 404 via navegador nesta sessão. Sem commit, push, deploy ou acesso à AWS.
- `npm run build` do frontend passou; `git diff --check` passou. Oxlint amplo completou sem erros, mantendo avisos sobre efeitos, relógio e dependências em várias telas. Chrome remoto e aplicação autenticada não estavam disponíveis, então os estados visuais não foram exercitados ao vivo. Sem commit, push, deploy ou AWS.

## Isolamento operacional entre linhas — 20/11/2026

- Navegação principal reorganizada em cinco áreas recolhíveis: Rotina, Clientes, Vendas, Configuração e Gestão. O grupo da página atual abre automaticamente; usuários podem abrir/recolher pelo teclado e as rotas continuam filtradas pelas permissões já existentes. Configuração de etapas do pipeline agora está listada junto das demais configurações. Build frontend passou e `npx oxlint src/App.tsx` ficou sem avisos. A inspeção visual no Chrome não ocorreu porque o host de acesso ao navegador estava indisponível.
- Pipeline: removido o seletor local de linha, que duplicava o seletor global do topo. A escolha do pipeline continua na página e, se pertencer a outra linha, atualiza o contexto global; a lista, board e closers disponíveis usam essa mesma linha da URL. `npm run build` passou. A revisão visual continua pendente porque o host do Chrome segue indisponível.
- Passagens para closer: formulário de criação extenso agora fica recolhido até a pessoa pedir “Preparar passagem”; depois de salvar, fecha e a lista solicitada é atualizada. Os filtros de situação foram semanticamente ajustados para grupo de botões pressionáveis, sem declarar `tablist` sem suporte a navegação por setas. Build e `git diff --check` passaram; oxlint da tela aponta avisos já existentes sobre relógio/data, debounce e dependências de hook.
- Leads: ação principal “Adicionar lead” aparece antes das ações secundárias; a barra agora permite quebra de linha em telas estreitas em vez de forçar os botões numa linha horizontal. Build e `git diff --check` passaram.

- A tela de oportunidades filtra closers disponíveis pela linha comercial selecionada; a API também valida membership ativo na mesma linha ao atribuir responsável. O seletor preserva o responsável atual como informação se ele não pertence à linha, e permite remover a atribuição.
- O teste de integração cobre tentativa de movimentação por membro de outra linha e tentativa gerencial de transferir oportunidade para pipeline de outra linha; a oportunidade permanece sem alteração. Também comprova concorrência otimista: duas transições com o mesmo estado esperado produzem uma única mudança e um histórico. Falha ao registrar histórico reverte a atualização da oportunidade. `test:business-lines` passou com 13 testes em PostgreSQL Docker descartável local, incluindo reconciliação de métricas sintéticas por linha, organização e moeda.
- Relatório reconciliado: numa janela de um dia UTC, Linha Alpha: 2 leads, 2 oportunidades criadas, 1 aberta, 1 ganha / USD 150; Organização A (Alpha + Beta): 3 leads, 3 oportunidades, 1 aberta, 2 ganhos / USD 150 + EUR 200. Uma oportunidade da Organização B (GBP 999) foi excluída. A coorte Alpha usou n=2 (2 respondidos, 1 convertido para SDR, 2 com oportunidade); empresa n=3 (2, 1, 3). Asserções estão na suíte de integração.
- Definições e falhas documentadas em `sofia_produto/11_portfolio_linhas_negocio.md`: datas inclusivas UTC; retratos atuais fora do período; taxa de ganho = ganhos/(ganhos+perdas); coortes usam leads distintos da data de criação como denominador; valores nunca convertem moedas. Inspeção do código confirma relatório principal fail-all se uma consulta interna falhar (sem parcial/zero substituto; UI preserva resultado anterior com aviso). Uso de IA é fonte separada e pode falhar sem ocultar o restante. Falha deliberada de provider não foi simulada.
- UX do painel de IA no relatório: funil e uso de IA agora são consultados em paralelo. O painel vincula os dados ao escopo completo (linha + datas) e distingue carregamento, resultado vazio e falha; período selecionado fica visível. Assim, nenhuma resposta atrasada de outro filtro aparece como zero ou dado atual. `npm run build` do frontend passou.
- A transição de oportunidade tinha `FOR UPDATE`/`FOR SHARE` sobre consultas com `LEFT JOIN`, rejeitadas pelo PostgreSQL no lado anulável. Os locks agora especificam somente `opportunities` e `pipelines`, respectivamente. Build Nest passou e a suíte de integração confirmou o fluxo de transição.
- Build Nest passou; build Vite anterior segue válido (bundle de entrada 441,33 KB / 138,98 KB gzip; PipelineWorkspace 36,08 KB / 9,48 KB gzip). Container de teste foi removido. `git diff --check` passou. Sem commit, push, deploy ou acesso AWS.

## UX do pipeline

- O quadro permite arrastar oportunidades entre etapas; soltar abre revisão e confirmação antes de salvar.
- A configuração de ordem de etapas usa botões de mover para cima/baixo, não drag and drop. Ganho e Perda permanecem fixas no final.

## Verificação de qualidade após push — 19/11/2026

- Builds de produção do Vite e do Nest passaram localmente após o push atual. Três suítes focadas em linhas de negócio, canais e relatórios passaram (13 testes). O teste de canal comprova que a edição fora da linha autorizada falha antes da mutação no repository.
- A suíte `test:business-lines` também passou em um PostgreSQL Docker descartável local (9 testes), com migrations de runtime aplicadas apenas nesse banco. Cobriu membership/listagem por organização, negação de acesso cruzado, associação de membros de outro tenant, backfill idempotente e acesso a canais e oportunidades por linha (membro limitado, gestor consolidado no tenant e bloqueio entre tenants). Atribuição exige closer ativo membro da mesma linha; a API retorna memberships de linha para filtrar as opções do seletor e falha para linha arquivada.
- O bundle de entrada do frontend está em 441,18 KB (138,91 KB gzip); o chunk de telefone com libphonenumber fica separado em 142,17 KB (34,06 KB gzip), carregado pelos fluxos que usam PhoneField. A métrica foi registrada; sem evidência de regressão funcional ou alteração especulativa de divisão de chunks.
- Permanecem pendentes testes de integração dos comandos de mutação operacional cross-line, concorrência e rollback. O container descartável foi removido; nenhuma migration foi aplicada em banco compartilhado. Sem AWS, deploy ou publicação.

## Testar Evolution antes de salvar — 19/11/2026

- A tela de integração agora permite testar URL e API key informadas antes de salvar. O request de teste envia os dados temporários ao backend e consulta somente a lista de instâncias; não persiste credenciais. Sem uma chave digitada, permanece disponível o teste da configuração salva quando a URL corresponde à atual.
- A rota segue restrita ao super admin, valida URL segura e requer URL/chave juntas; provider preserva bloqueio SSRF, timeout, resposta limitada e erros tipados. Sucesso/falha não muda o estado salvo. UI pt-BR/en orienta os dois modos de teste.
- Validação: build front/back passaram e 3 testes direcionados do schema passaram. Sem commit, push, deploy ou acesso AWS.

## Onboarding de nova empresa e linha comercial — 19/11/2026

- O provisionamento atual da empresa acontece no console de plataforma: o super admin informa empresa, slug e email do owner; o backend cria a organização e envia convite ao owner. Ainda não existe cadastro self-service de empresa.
- Depois de aceitar o convite, o owner entra no workspace da empresa. A empresa é o tenant/espaço principal; produtos como 30Grow, 30Pay, 30Sales e 30Studio são cadastrados como linhas de negócio dentro dela. Cada linha recebe equipe, pipeline, assistente/prompt, canal WhatsApp, leads e métricas próprias, conforme o modo inbound/outbound.
- UX adicionada: quando alguém com acesso de gestão entra em Hoje e a consulta de linhas carregou com sucesso sem nenhuma ativa, aparece um chamado para configurar a operação. Erro de carregamento não é apresentado como empresa sem linhas. Na tela de linhas, um guia explica a hierarquia empresa → linha/produto, dá exemplos e apresenta a sequência de configuração; o checklist de equipe, pipeline, assistente, canal e leads fica visível antes dos formulários e permite abrir cada área. A equipe também é um passo acionável por rolagem e foco.
- O roteiro explica que leads são necessários para campanhas outbound e que inbound pode começar pelo canal conectado. É orientação progressiva: não bloqueia atendimento existente.
- O formulário da plataforma agora explica que cadastrar a empresa cria o workspace e envia convite; as linhas de produtos/serviços são cadastradas depois pelo owner. Convites destinados ao owner também antecipam o que ele configurará após entrar.
- Progresso da linha agora só considera WhatsApp pronto quando o canal está ativo e tem conexão configurada. Leads são etapa opcional para linhas sem canal outbound/híbrido; para canais de prospecção, continuam necessários. Isso evita deixar o onboarding inbound artificialmente incompleto.
- Home distingue workspace sem nenhuma linha de empresa que possui apenas linhas pausadas/arquivadas. No segundo caso, direciona para revisar e reativar a operação em vez de sugerir que a empresa nunca foi configurada.
- Builds de produção do frontend passaram após as alterações (`npm run build`, 19/11). `git diff --check` passou. Sem commit, push, deploy ou acesso AWS.

## Continuação de UX, relatórios e bundle — 19/11/2026

- Notificações: troca de organização/contexto agora centraliza o reset da lista, toast, contador, erros e estado de leitura. Ações assíncronas `markRead`/`markAllRead` capturam versão do escopo e não alteram UI de outra empresa após a troca; polling é travado por organização e por token de request para resposta antiga não remover o lock de uma nova chamada. Retorno do super admin ao console também limpa o contexto anterior.
- `App.tsx`: carregamento das linhas usa resultado identificado pela organização para derivar loading/linhas, sem resets de estado dentro do efeito; autorização da rota depende do booleano efetivo da página. `npx oxlint src/App.tsx` não aponta avisos depois do ajuste.
- Relatório de funil: requests são versionadas para respostas antigas não sobrescreverem filtros mais recentes; os dados ficam identificados pela linha antes de serem exibidos. Chaves de estágios customizados incluem nome e chave para não colidir em consolidados.
- Cobertura adicionada em `reports.service.spec.ts`: analista só consulta linha vinculada; consulta de linha alheia falha com `ForbiddenException` antes do repository.
- Convite e redefinição de senha agora carregam sob demanda por `RouteEntrypoints.tsx`, em vez de entrar no grafo inicial em `main.tsx`. Build medido: chunk de entrada caiu de 442.34 KB / 139.17 KB gzip para 431.86 KB / 136.12 KB gzip. `FormControls` (49.42 KB gzip) saiu do preload inicial; foi substituído pelo chunk compartilhado `Button` (20.26 KB gzip), redução aproximada de 32 KB gzip na transferência inicial total dos chunks pré-carregados.
- `App.tsx` importa o runtime API sem passar pelo barrel que reexporta todos os schemas Zod. O chunk `contracts` (31.44 KB gzip) e `client` deixaram o preload inicial. Build atualizado: entrada 433.74 KB / 136.83 KB gzip; chunks de entrada pré-carregados somam aproximadamente 160.34 KB gzip, cerca de 32 KB a menos que antes dessa mudança.
- Verificações: build front/back passaram; 12 testes unitários passaram; build frontend após as correções, oxlint focado em `App.tsx` (zero avisos) e `git diff --check` passaram. `test:business-lines` foi executado, mas pulou os cinco casos porque não há `BUSINESS_LINES_TEST_DATABASE_URL` configurada para banco descartável local. Sem commit, push, deploy ou acesso AWS.
- Próximo passo registrado em 19/11, antes da cobertura de 20/11: executar o teste cross-line em banco local descartável. Esse teste agora está coberto na seção mais recente acima. Não publicar sem solicitação.

## Validação do candidato de linhas — 19/11/2026

- Builds de produção do Nest e Vite passaram após corrigir tipagens Drizzle, escopo nullable de `business_line_id`, filtro `businessLineId` do cliente de Leads e expressão de visibilidade de notificações.
- `npm test -- --runInBand`: 1 suíte / 1 teste passou. `npx drizzle-kit check` confirmou a cadeia das migrations. `git diff --check` passou.
- As migrations completas 0059–0067 rodaram duas vezes em um PostgreSQL descartável local; uma fixture sintética confirmou que pipeline legado recebe linha padrão e membership do tenant. O container de teste foi parado e removido.
- A tela de linhas agora mostra progresso de configuração (equipe, pipeline, Assistente, canal e leads), com atalhos que preservam o filtro da linha.
- Seletor global agora abre a primeira linha autorizada para membros sem papel gerencial; apenas owner/admin/manager recebe a opção “Todas as linhas”. A autorização continua aplicada no backend.
- Frontend `npm run lint` concluiu com warnings existentes em diversas telas. ESLint do backend falha por 6.174 violações Prettier espalhadas pelo código preexistente; não foi executado `--fix` para evitar reformatação abrangente.
- Nenhuma migration foi aplicada, nenhum teste de integração cross-tenant/cross-line foi executado e não houve commit, push, publicação ou acesso AWS. O código está compilável localmente, mas a liberação ainda depende de validar backfill, isolamento e rollback em banco não produtivo. A decisão sobre compartilhamento explícito de dados de conta/pessoa e onboarding guiado continua registrada como pendência no doc de linhas de negócio.

## Continuação em 19/11/2026 — revisão do portfólio por linha

- Revisão estática das autorizações de canais, prévia SDR, pipeline e linha de negócio. Canais agora revalidam membership e linha ativa sob locks nas mutações e auditorias; criação bloqueia concorrência com arquivamento da linha. Prévia SDR filtra leads, canal e prompt/configuração efetiva pela linha escolhida. Mudança de pipeline entre linhas é recusada também para gestores.
- Corrigido o acesso direto de gestores a oportunidades de linha arquivada; detalhes de conversa também verificam linha ativa. `git diff --check` passou após as mudanças.
- Nenhum build, teste, migration, acesso AWS, commit ou push foi executado. A validação final de compilação, contratos Drizzle/migrations e testes cross-tenant/cross-line continua necessária antes da publicação. Ver pendências de compartilhamento de contas/pessoas e onboarding no status de [`sofia_produto/11_portfolio_linhas_negocio.md`](sofia_produto/11_portfolio_linhas_negocio.md).

## Portfólio por linha de negócio — continuação em 18/11/2026

- Estado conferido na `main`; workspace contém várias fatias locais ainda não commitadas. Preservar os arquivos existentes e não publicar/deployar.
- O Assistente agora permite configuração global da empresa e override por linha. Inbound escolhe o override da linha do canal ou herda o padrão global; antes do envio, o worker confirma que a configuração selecionada continua habilitada. Ao criar conversa, o estado inicial da automação considera a configuração efetiva da linha.
- A tela do Assistente seleciona a linha e informa quando herda o padrão; inclui ação para apagar o override e voltar à configuração global. Migration gerada `0066_fluffy_devos.sql`, não aplicada. Builds de produção front e back passaram em 18/11/2026; `git diff --check` passou.
- Campanhas outbound agora só aceitam números da mesma linha: o backend valida ao criar e revalida todos os canais dentro da transação de início. A tela mostra a linha de cada número e bloqueia seleção cruzada. A prontidão e a transação de início resolvem Assistente da linha com fallback ao padrão global. Sem migration. Build front passou; backend build passou após corrigir o uso dos canais elegíveis; `git diff --check` passou.
- Fatia atual: Leads agora permitem filtrar por linha e escolher a linha ao criar; criação legada sem `businessLineId` continua indo para a linha padrão. Importação e prévia recebem a linha e validam membership no backend; candidatos, vínculos externos e associação de contatos ficam limitados à linha escolhida. `0067_daffy_zuras.sql` é aditiva, gerada e não aplicada. Não rodei builds/testes, não apliquei migrations nem fiz commit/push.
- Audiência outbound: prévia e salvamento agora limitam leads à linha do canal principal; a gravação descarta seleções históricas de outras linhas e preserva seleções não editáveis dentro da mesma linha. O início da campanha revalida linha dos leads dentro da transação; audiência antiga com mistura entre linhas falha fechada até ser revisada/salva. Sem migration.
- Indicadores e operações de campanha agora verificam acesso à linha do canal principal: listagem, performance por número, detalhamento paginado por lead, fila de revisão/confirmar envio, prontidão, pausa/retomada e audiência. Métricas e contagens de audiência ignoram registros legados de outra linha; confirmação de envio também exige que o lead ainda pertença à linha da campanha. Sem migration.
- Handoffs agora restringem listagem, criação, aceite e devolução ao membership da linha do lead. Gestão conserva acesso consolidado; closer continua limitado ao papel e à linha. Sem migration.
- O worker de campanha agora revalida antes do envio se o ator ainda é membro ativo com papel operacional e acesso à linha (ou gestor), se o canal/outbox/lead continuam na mesma linha e escolhe o Assistente específico com fallback global. Iniciar campanha também falha fechado quando a audiência persistida inclui lead de outra linha. Sem migration.
- Worker de notificações vencidas só cria alertas para gestores ou membros atuais da linha da tarefa; a listagem e contagem de alertas `task_overdue` também ocultam tarefas de linhas sem acesso atual. Sem migration.
- O sino global agora filtra alertas de mensagens/conversas pelo canal, de handoffs/oportunidades pelo lead associado, de canais desconectados pelo canal e de SLA pelas linhas da conversa e oportunidade. Tanto a lista quanto o contador de não lidas usam o escopo atual. A lista separada de SLA do closer e suas ações também revalidam as linhas; reatribuição exige closer ativo membro de todas as linhas vinculadas. Sem migration.
- Workers de mensagens recebidas, assistência fora do expediente, falha de entrega e desconexão de canal agora criam alertas somente para o responsável elegível/membros da linha ou gestores da empresa; isso evita gerar alertas invisíveis para pessoas de outras linhas. Canal sem linha falha fechado para membros comuns. Sem migration.
- Contas: listagem e edição de perfil agora exigem membership ativo na linha do lead visível, além de atribuição do lead ou ownership de oportunidade. Contagens e datas de oportunidades agregadas também ignoram linhas sem acesso. Managers mantêm visão consolidada. Sem migration.
- Contatos compartilhados: vincular uma conversa a um lead agora exige que ambos pertençam à mesma linha e revalida o membership durante a transação. Indicadores de conversa ativa em contatos do lead só consideram números dessa linha. Alterações de nome/telefone são bloqueadas quando a identidade está ligada a registros de outra linha, pois `people` ainda é uma identidade tenant-wide sem perfil por linha. Sem migration; falta decidir se o produto deve manter pessoas separadas por linha ou criar dados de contato locais à linha.
- Importação: a prévia de pessoas e oportunidades retorna candidatos associados apenas à linha selecionada, e vínculos externos de pessoa/oportunidade só aparecem quando o registro está nessa linha. Reutilização de pessoa e detecção de lead duplicado são locais à linha, permitindo que produtos da mesma empresa operem separadamente. Contas continuam identidade compartilhada tenant-wide. Sem migration.
- Runtime do Assistente: leitura/claim, adiamento, conclusão e retry do outbox agora usam Drizzle e as mutações também conferem `organization_id`, eliminando updates por ID sem tenant. O claim mantém `FOR UPDATE SKIP LOCKED` e o lease de 90 segundos dentro de transação. Não rodei build/testes.
- Campanhas: finalização do worker agora só altera o envio que ainda está no estado de revisão esperado; se uma confirmação manual já concluiu o evento, o retorno tardio do provedor não regride o outbox nem a mensagem. Verificação `git diff --check` pendente após esta edição.
- Relatórios: funil, coortes, handoffs, tendências e uso do Assistente agora recebem escopo de linhas ativas do usuário; owner/admin/manager mantêm consolidação da organização. Usuário sem linhas vê métricas vazias em vez de dados de outras equipes. Sem migration; build/testes não executados.
- Pipeline: linhas arquivadas deixaram de aparecer como acessíveis nos seletores/listagens de pipeline e não autorizam abrir oportunidade individual; linhas ativas continuam verificadas pelo membership atual.
- Próximo passo funcional: revisar outros workers/outbox e fluxos que compartilham entidades de conta/pessoa entre linhas. O escopo de Inbox foi validado antes de transações; consolidar checagem contra revogação concorrente. Validar isolamento cross-line quando testes forem explicitamente solicitados. Nenhuma migration aplicada.

## Grupo outbound de números em campanhas — implementado em 18/11/2026

- Campanhas agora aceitam múltiplos números WhatsApp da empresa; cada vínculo fica em `campaign_draft_channels`, com FK composta por organização para impedir mistura de tenants. Rascunhos antigos sem vínculo continuam usando o `channel_id` principal.
- Ao iniciar, a aplicação consulta saúde dos canais ativos/configurados e usa somente os conectados; dentro de transação, revalida estado/modo/credenciais, janela do canal/campanha, feriado, opt-out, conversas existentes e quotas. Distribuição é round-robin entre canais abertos com capacidade; a quota da campanha limita o total. O outbox preserva `channelId` por lead e idempotência existente.
- Interface de Campanhas tem seleção por checkbox, apresenta todos os números escolhidos e localiza labels em pt-BR/en. A prontidão agrega limite, uso e reservas pendentes somente dos números outbound ativos/configurados e saudáveis; o início revalida a quota livre de cada número.
- Migration `0058_gray_pretty_boy.sql` gerada e não aplicada. `git diff --check` passou. Não executei build/testes nem deploy, conforme preferência persistente.
- Próxima verificação quando solicitada: build backend/frontend e revisão de conflitos do Drizzle; acompanhar métricas de distribuição/resultado por canal ainda é uma fatia futura.

## Continuidade de qualidade de código na `main` — 18/11/2026

- Estado real confirmado ao retomar: branch `main`, limpa antes das fatias, remoto `origin` configurado. Commits recentes de tipagem incluem `58b96e7` (mapa de rotas) e `b647936` (guards DOM no Pipeline/calendário e leitura de cabeçalhos CSV sem cast de record).
- Nesta fatia: `SelectField` deixou de fabricar eventos React completos; callbacks de mudança/foco usam o contrato estrutural mínimo consumido pelas telas, e validação encaminha o evento nativo. O foco de erro verifica o tipo real do botão antes de focar.
- Middleware/controller de webhooks agora compartilham a extensão tipada `Request.rawBody` via declaração Express, removendo casts repetidos. Transcrição valida os tipos possíveis do chunk de stream antes de convertê-lo para Buffer.
- Regra persistente de formulário adicionada a `30sales-front/AGENTS.md`: erros surgem após interação/submissão, são localizados e acessíveis, foco vai para o primeiro inválido e a mensagem não deve causar deslocamento inesperado do layout.
- Commits desta sequência já publicados na `main`: `b647936` guards DOM/CSV; `ffd7c93` contratos de Select, `Request.rawBody` tipado e normalização defensiva do stream.
- Otimização adicional publicada em `3d23133`: notificações de canal desconectado e de tarefas vencidas são inseridas em lote, mantendo idempotência e contagem dos registros efetivamente criados.
- `9fea671` adicionou `organizationId` à leitura de retorno do handoff, reforçando o escopo tenant.
- `c63b0f7` remove cópias repetidas de arrays ao agrupar horários, tags e anexos no Inbox, evitando crescimento quadrático nesses agrupamentos.
- `17077ec` remove asserções de não-null no relatório de conversão e na criação de lead, com fallback caso a identidade atribuída não seja encontrada.
- `2bf4f56` restringe timestamps opcionais na fila do closer antes de formatá-los, sem assertions.
- `435a5bb` concluiu a união Zod discriminada das ações do closer, removendo `!` no service/repository e mantendo payloads estritos.
- `ab1d1c1` processa eventos de SLA sob `SKIP LOCKED` e agrupa leitura de memberships, inserção de notificações em lotes de até 500, atualização de eventos e auditoria; a contagem de escalonamentos continua baseada nos inserts efetivamente criados.
- `820fa81` extraiu ações da fila do closer para componente tipado, capturando o evento opcional uma vez e removendo assertions dos handlers.
- `c7658d3` concluiu o seletor de leads da criação de handoff: loading, erro e lista vazia são estados distintos e localizados em pt-BR/en; submissão fica bloqueada sem opções.
- `9fa351c` removeu casts de arrays de permissões em `TenantAccessService` por meio de helper genérico que mantém os literais de tipo.
- `4102b02` guarda os nomes conhecidos de eventos Evolution em `ReadonlySet`, evitando reconstruir o array de valores para cada verificação de webhook.
- A revisão do Pipeline removeu assertions de chave customizada e de posições finais na ordenação; o repository agora retorna resultado inválido se a chave customizada não estiver presente, mesmo fora do fluxo HTTP.
- A leitura limitada de respostas JSON dos adapters Evolution e Meta foi extraída para `common/read-limited-json-response.ts`, preservando limite de bytes, cancelamento de stream excedente e a distinção entre falha de parse e payload JSON válido.
- O escopo de acesso de Contas deixou de depender de assertions ao combinar SQL opcional: o repository sempre mantém a condição base de atribuição e inclui oportunidades próprias quando permitido.
- A revisão estática dos índices não encontrou evidência suficiente para adicionar índices sem medir consultas reais ou plano de execução.
- Auditoria estática recente: não encontrei outros `catch` totalmente silenciosos nas áreas revistas; Pipeline, Contas, Closer e Handoffs distinguem falha de lista vazia ou preservam os dados anteriores.
- Verificação executada: `git diff --check` e buscas estáticas. Não executar build, testes ou migrations sem pedido explícito. Ainda não houve validação visual ou de compilação destas fatias.
- Próximo passo: continuar a auditoria de assertions/casts, consultas custosas e estados de erro/loading nas áreas ainda não revistas; dividir em fatias pequenas. Confirmar compatibilidade dos tipos alterados no próximo gate de build quando o usuário solicitar validação.

## Portfólio por linha de negócio — especificação adicionada em 18/11/2026

- O usuário definiu que uma empresa deve operar linhas comerciais isoladas (ex.: 30Grow, 30Pay, 30Sales e 30Studio), cada uma com pipeline, equipe SDR, prompt/contexto, canais, horários e campanhas próprios; gestores devem consultar cada linha e o consolidado.
- A especificação detalhada está em [`sofia_produto/11_portfolio_linhas_negocio.md`](sofia_produto/11_portfolio_linhas_negocio.md), indexada no README e vinculada ao backlog. Ela define tenant vs. linha, permissões, dados compartilháveis, navegação, métricas, modelo conceitual, migração/backfill, aceite, falhas e fases.
- A primeira fatia local iniciou a arquitetura: `business_lines` e `business_line_members`, endpoints list/create/atribuir equipe, autorização organization-scoped para owner/admin/manager e tela de Gestão para cadastrar linha e selecionar membros. Migrations Drizzle `0059_nostalgic_lyja.sql` (unique composta de membership necessária para FK tenant-scoped) e `0060_windy_boom_boom.sql` (tabelas/constraints) geradas, não aplicadas.
- Continuação: ao criar uma linha, o usuário criador agora entra automaticamente na equipe da linha na mesma transação; a auditoria registra essa atribuição. Se o vínculo do criador com a organização tiver sido removido durante a operação, a criação falha sem persistir a linha. A tela diferencia falha ao carregar a equipe da organização e falha ao carregar pessoas atribuídas à linha.
- Continuação CRM: `pipelines.business_line_id` nullable com FK composta organization+line, índice tenant-first e linha padrão marcada unicamente por organização. Pipelines antigos sem linha recebem “Operação geral” no backfill tipado executado após as migrations; membros atuais da organização são associados a essa linha para preservar o acesso anterior. Pipelines criados sem contexto explícito também entram na linha padrão. Migration Drizzle `0061_curious_xavin.sql` gerada, não aplicada.
- A API e a tela de configuração de pipeline permitem escolher uma linha da organização, mostram a linha associada em seletores e deixam nome/default únicos por linha. O board, listagem, resumo e detalhes da oportunidade aplicam linhas ativas acessíveis; transições de etapa validam e bloqueiam membership dentro da transação e impedem troca de linha por usuários sem gestão consolidada. Histórico, contexto de conversa e atividades também verificam acesso no repository; criação de atividade bloqueia a associação ativa dentro da transação. Leads continuam com linha própria e o vínculo Pipeline→lead é preservado.
- O Pipeline ganhou filtro de linha de negócio ligado à lista de pipelines. O filtro oferece linhas expostas pelo endpoint já tenant-scoped e escolhe um pipeline disponível da linha; as etapas e métricas continuam específicas do pipeline selecionado, pois os estágios podem diferir entre pipelines. O filtro reseta paginação/etapa e funciona também para usuários que só têm membership em algumas linhas. Nenhuma alteração de API ou migration. `git diff --check` passou; builds/testes não executados por preferência. Próximo passo: revisar e fechar coerência dos vínculos Inbox→oportunidade/canal/linha, incluindo exibição e comandos do usuário em múltiplas linhas.
- A fatia local de performance de campanhas também passou a expor número atribuído e resultados por lead; ver descrição na seção de canais outbound do backlog. Ainda não commitada/publicada.

## Auditoria visual e funcional em 15/11/2026

- Inspecionado no Chrome autenticado com tenant e registros fictícios em banco descartável. Ambiente local aberto em `http://localhost:5173/#/closer`.
- Áreas validadas: Hoje, Tarefas, Inbox, Leads, Contas, Pipeline, Passagens para closer, Relatórios e notificações globais; viewport desktop e 390×844.
- Corrigidos nesta fatia: respostas de data agregada em Contas e eventos do closer; ciclo do `refreshRef` no Inbox; estilos completos e responsivos do board Pipeline; cabeçalho global em mobile; conflito entre seletor global de cabeçalhos e cabeçalhos internos; altura da caixa vazia do Inbox mobile; capitalização indevida na descrição de Hoje. Compilações Nest e Vite passaram.
- Pendências da auditoria: título visível duplicado no shell/conteúdo; Inbox sem thread exercitável até configurar canal de teste; bundle JS principal ~691 kB, acima do limite de aviso do Vite. Ver detalhes e evidências em [`auditoria_ux_30sales.md`](auditoria_ux_30sales.md).
- Fatia integrada em `develop` no merge `46fee07` a partir da feature `feature/ux-visual-audit-fixes`. Sem suíte automatizada executada.

## Retomada em 15/11/2026

- `develop` recebeu a integração de falhas permanentes do modelo à central do closer no merge `db8cf23`.
- A implementação do runtime, seus estados de automação, configurações, interfaces e mensagens usam agora nomes genéricos de assistente; não há referência ao nome pessoal no código-fonte.
- Fatia integrada em `develop` no merge `9fe6c26` a partir de `feature/closer-event-sla-deadlines`: gestores configuram prazo em minutos por tipo de evento; o prazo tenant-scoped é persistido no evento, exibido na fila e não tem valor padrão. Migration gerada `0025_jazzy_bedlam.sql`, ainda não aplicada. O relógio é de horas corridas; notificações e escalonamento automático ficam para outra fatia.
- Fatia integrada em `develop` no merge `85609b5` (feature `91e4492`): alertas in-app idempotentes ao closer quando o evento vence e escalonamento opcional para owner/admin/manager, conforme snapshot salvo no evento; a central abre a conversa e marca o alerta como lido. Migrations `0026_silly_obadiah_stane.sql`, `0027_burly_naoko.sql` e `0028_legal_psynapse.sql` foram geradas e não aplicadas.
- Fatia integrada em `develop` no merge `c63d3b8` (feature `101c846`): Evolution/Cloud normalizam metadados de anexos, um worker durável baixa até 25 MiB com retry limitado e guarda os blobs fora do banco; a timeline oferece download autenticado e auditado. Migration `0029_thin_plazm.sql` gerada, ainda não aplicada. Atualização solicitada nesta retomada troca o disco local por bucket S3 privado.
- As migrations anteriores foram ajustadas para usar `assistant` nos modos e chaves, pois o histórico registrado indica que nenhuma foi aplicada. Nenhuma migration foi aplicada nesta retomada.
- Por preferência persistente, não rodar build/testes nem aplicar migrations sem pedido explícito.
- Fatia integrada em `develop` no merge `4215661` (feature `0311e49`): anexos usam bucket S3 privado em vez de disco local, com SSE-S3 ao gravar e leitura pelo backend autenticado. Bucket e região vêm de `MEDIA_S3_BUCKET`/`AWS_REGION`; credenciais usam a cadeia padrão AWS, preferindo IAM role. O bucket/role ainda precisam ser configurados no ambiente de deploy. Sem build/testes por preferência do usuário.
- Fatia integrada em `develop` no merge `f006f48` (feature `06cdf51`): `POST /api/v1/channels/:id/health-check` verifica o provedor manualmente, com autorização tenant-scoped e auditoria de status/horário. Evolution retorna estado da instância; Cloud API confirma somente acesso ao objeto do número. Sem estado corrente persistido ou migration. Sem build/testes por preferência do usuário.

Atualizado em 15/11/2026. Leia este arquivo ao retomar uma sessão longa para recuperar decisões recentes, estado do código e próximo passo. As regras permanentes de engenharia estão em [`../AGENTS.md`](../AGENTS.md); este documento complementa essas regras e não as substitui.

## Integrações Evolution e Meta — cobertura inicial em 17/11/2026

- Inventário e lacunas documentados em [`sofia_produto/08_eventos_integracoes_evolution_meta.md`](sofia_produto/08_eventos_integracoes_evolution_meta.md).
- Webhook Evolution aceita URLs com/sem sufixo por evento; eventos conhecidos e desconhecidos fora dos handlers de mensagem entram deduplicados no `inbox_events` sem persistir payload bruto.
- Campos WhatsApp Business Account da Meta diferentes de `messages` são associados por phone number ID ou WABA ID e registrados com metadados redigidos. Webhook parser dedicado suporta 4 MiB; o restante da API continua limitado a 256 KiB.
- A tela de canais oferece ação explícita para configurar/reaplicar o webhook de cada instância Evolution usando URL pública, segredo no header e eventos suportados; requisição aceita fica auditada sem segredo. Isso ainda não prova alcance do callback nem entrega real dos eventos.
- A tela de canais também lista eventos do ledger por canal (Evolution e Meta), paginados e sem payload bruto, com status, família, horário e código de erro. Eventos novos de mensagem/status levam o ID interno do canal nos metadados redigidos. Ainda não são registrados callbacks rejeitados nem falhas ocorridas antes do ledger; validar build/testes depois, conforme preferência.
- Status recebido antes da mensagem é preservado para futura reconciliação. Ainda sem reprocessamento automático, efeito para estado de conexão/conta, sincronização de contatos/chats ou apresentação do ledger.
- Próxima prioridade de identidade: Meta já envia BSUID `user_id`/`from_user_id` e pode omitir telefone. A ingestão atual ainda exige telefone; implementar alias tenant-scoped antes de considerar Cloud API pronta para usernames. Não rodar build/testes nem aplicar migrations sem pedido explícito.

### Continuação: saúde de conexão Evolution em 17/11/2026

- Webhook `CONNECTION_UPDATE` normaliza e persiste o estado da instância no canal, tenant-scoped. A tela de canais exibe estado e horário; verificação manual de saúde também atualiza os campos.
- Envio humano pelo Inbox retorna erro localizado quando Evolution está comprovadamente conectando/desconectada; runtime do assistente pula o envio nesses estados. Estado nunca observado permanece compatível e não bloqueia; Cloud API não é afetada.
- Alterar credenciais limpa o estado observado, evitando reutilizar saúde de configuração anterior. Migration aditiva `0054_thin_sheva_callister.sql` gerada, não aplicada.
- A transição para `disconnected` também grava um alerta in-app idempotente para os membros do tenant, na mesma transação. A notificação abre Canais. Migration `0055_curved_shard.sql` estende o alvo e tipo das notificações, gerada e não aplicada.
- `git diff --check` passou após a mudança; build e testes não foram executados conforme preferência persistente. A validação ponta a ponta do webhook segue pendente.

## Abstração do API client — concluída (16/11/2026)

- `30sales-front/src/lib/api/client.ts` agora é a camada genérica de transporte: recebe um path e `RequestInit` (incluindo método/body/headers), aplica URL base, credenciais e correlation ID, e retorna a `Response` sem conhecer endpoints nem interpretar erros de domínio.
- Os schemas e tipos compartilhados estão em contracts.ts; validação de resposta e normalização de erros ficam em request.ts. Cada domínio em domains/*.ts escolhe seus paths e métodos e chama o transporte genérico; autenticação Better Auth fica em domains/identity.ts.
- api.ts compõe os módulos para manter a interface api.* já usada pelas telas; index.ts só reexporta tipos e fachada. Paths não aparecem em client.ts.
- Verificação estática de imports/exports dos domínios e git diff --check passaram. Build/testes não rodados por preferência persistente.

## Objetivo do produto

Construir o 30Sales como produto SaaS multi-tenant para consolidar a operação hoje espalhada em aplicações ao redor da Sofia. A Sofia é o agente SDR; o sistema deve servir BDR, SDR, closer e operações. A meta operacional é mapear todos os leads, conversas, eventos e status, preparar contexto confiável e permitir que o closer concentre seu trabalho no fechamento.

O 30Sales será dono do CRM e do Inbox. Evolution API e WhatsApp Business Cloud API são provedores conectados diretamente e devem ser tratados naturalmente por canal/número. Não usar Chatwoot como runtime ou executor; somente considerar dados dele como fonte histórica de migração. O Inbox deve permitir ownership humano, pausa/retomada explícita da Sofia, resposta manual, notas, etiquetas e contexto compartilhado, respeitando que o número de origem é independente do closer responsável.

## Decisões e preferências persistentes do usuário

- Frontend Vite + React + TypeScript + Tailwind; backend NestJS + TypeScript; PostgreSQL/Drizzle.
- SaaS desde o schema: organização/tenant e vários usuários, isolamento estrito em cada leitura, escrita, chave, job e integração.
- MVC no backend: controller declara endpoint e delega; regra de negócio fica no service. Usar DTOs tipados entre camadas.
- Um único API client no frontend (`30sales-front/src/lib/api/client.ts`); componentes/features não fazem chamadas HTTP diretas nem ficam acoplados aos detalhes da API.
- Todo código técnico em inglês. Interface localizada em pt-BR e inglês com i18next.
- Toda tabela deve ter filtros, ordenação ao clicar em cada cabeçalho e seletor da quantidade de itens por página.
- Git Flow: implementar em feature branch, integrar em `develop` ao concluir a fatia. O repositório está sem remote configurado.
- Dublin/local é o destino planejado, mas não houve deploy nem aplicação de migrations.
- Preferência de trabalho comunicada nesta sequência: priorizar implementação de produto e código; deixar validações/testes para depois. Não rodar build/testes nem aplicar migrations sem pedido explícito.
- Prosseguir autonomamente com fatias verticais pequenas; não interromper com perguntas se houver escolha técnica razoável.

## Estado registrado nesta retomada

- Branch atual: `develop`; polling automático da central, notificações de SLA e anexos inbound integrados.
- Último commit de funcionalidade em `develop`: `8ee33dd feat(closer): auto refresh work queue`.
- Fatias recentes já integradas em `develop`:
  - envio de respostas humanas pelos adapters Evolution/Cloud API, com credenciais cifradas e idempotência (`7c156db`);
  - notas internas na timeline com autor/auditoria (`35cd4df`);
  - etiquetas tenant-scoped e filtro por etiqueta (`caf2e2d`);
  - ingestão inbound autenticada/deduplicada para Evolution e Cloud API (`273c154`).
- status outbound de Evolution e Cloud API, com atualização monotônica e deduplicação (`f05f84f`).
- busca e filas do Inbox com filtros server-side, contagem e paginação (`3fcae72`).
- fila de não lidas individual por usuário com cursor por conversa integrada em `develop` (`08468fe`); migration 0019 criada, ainda sem aplicação.
- evento idempotente para resposta do lead após handoff aceito integrado em `develop` (`a5caeb9`); atribui ao closer dono, permite reconhecimento e abre a conversa exata no Inbox.
- ações do evento (reconhecer, adiar por uma hora, redistribuir para closer ativo e concluir) integradas em `develop` (`ad89b03`); migration `0021_silent_brood.sql` criada e ainda sem aplicação.
- 5739e02: classifica mensagens inbound como human_requested (urgente) e closer_question (alta), com uma ocorrência idempotente por mensagem, prioridade visual e rótulos pt-BR/en na central. Sem migration.
- 1c4a900: identifica intenção concreta de avançar (reunião/demo, proposta/orçamento e início de contratação/teste) como buying_intent alta; pedido humano mantém prioridade urgente. Considera negação por frase e mantém idempotência/roteamento existentes. Sem migration. Build/testes não executados por orientação.
- 8849abc: recebe sinal explícito de falha de interpretação por canal (Evolution ou Cloud), autentica com segredo próprio de canal, correlaciona mensagem armazenada, cria/eleva uma única ocorrência urgente e exibe motivo na central. Sem migration; integração do runtime do assistente foi feita em fatia posterior.
- 8ee33dd: adiciona polling da central a cada 30 segundos quando visível e ao retornar à aba, sem limpar os itens durante a atualização. Sem migration.
- Antes dessas, já estavam implementados ownership/atribuição de conversas e controles de modo de automação (`dc60b74`, `880920e`).
- Migrations geradas até `0029_thin_plazm.sql`. As migrations continuam **não aplicadas** em qualquer banco/ambiente nesta sessão.
- Não houve deploy, envio real de mensagem ou aplicação de migration.

## Comportamento inbound entregue no código

- Meta Cloud API: callback GET verifica `META_WEBHOOK_VERIFY_TOKEN`; POST valida HMAC SHA-256 em `X-Hub-Signature-256` usando `META_APP_SECRET` e o corpo bruto.
- Evolution: `POST /api/v1/webhooks/evolution/:channelId` exige `X-30Sales-Webhook-Key`, segredo exclusivo de webhook por canal; verifica também a instância configurada. A API key de envio é separada.
- Evolution `MESSAGES_UPSERT` e Cloud `entry[].changes[].value.messages` são deduplicados em `inbox_events` e persistidos com tenant, contato, conversa e mensagem. Conversa inbound reabre como `open`.
- Ignora eventos Evolution originados pelo próprio número, grupos e broadcast. Meta BSUID sem telefone é preservado como alias tenant-scoped; veja a fatia abaixo. Texto/caption e algumas respostas interativas são extraídos. Esta fatia adiciona anexos de imagem, vídeo, áudio, documento e figurinha, com payload de recuperação cifrado, download por adapter e blob fora do PostgreSQL.
- Identidade só associa a pessoa/lead/oportunidade quando encontrada no tenant. Número desconhecido pode criar Person sem inventar conta ou lead.
- Conversa nova inicia em `assistant` se o tenant habilitou o agente; sem configuração, inicia em `paused`. Ownership humano permanece separado da origem/número do canal.
- Configuração e instruções de callback foram acrescentadas a `.env.example`, tela de canais e documentação. `META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN` são configurações do servidor.

## Última fatia concluída: status outbound do WhatsApp

Meta Cloud API oficial documenta callbacks de estado no campo `value.statuses[]`, separado de `messages`; status pode chegar em eventos distintos (`sent`, `delivered`, `read`) e usa `statuses[].id` para correlação. Evolution documenta `MESSAGES_UPDATE`; os tipos atuais do projeto indicam estados `PENDING`, `SERVER_ACK`, `DELIVERY_ACK`, `READ`, `ERROR` etc. Fontes primárias consultadas: [Meta messages webhook reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages) e [Evolution webhook configuration](https://github.com/evolution-foundation/evolution-docs/blob/main/docs/02-Configuration/Webhooks.md).

Implementação integrada na `feature/inbox-delivery-status`: reconhecer ambos os eventos de status, mapear status para o enum existente (`sent`/`SERVER_ACK` → `accepted`; entrega → `delivered`; leitura → `read`; erro → `failed`), correlacionar por organização/provedor/canal/ID externo, deduplicar com ID determinístico e não regredir estado terminal/mais avançado. Nenhuma migration necessária. A UI já exibe `deliveryState` e já possui catálogos pt-BR/en para os estados.

Limitação tratada: callback sem mensagem local é ignorado, então a corrida rara em que o callback antecede a gravação do ID externo exige futura reconciliação com worker/outbox. Sem migrations aplicadas, deploy ou teste/build nesta sessão.

## Últimas fatias do Inbox

### Fechamento da identidade Meta sem telefone — em andamento (17/11/2026)

- Webhook Meta associa `user_id`/`from_user_id` como alias `meta_bsuid`, incluindo BSUID-only. Telefone continua obrigatório para envio pelo provider; runtime valida o destino atualizado antes da resposta automática.
- Novo fluxo do Inbox permite ao responsável pela conversa vinculá-la a lead existente, adiciona a pessoa em `lead_contacts` e grava nome/telefone internacional confirmado. A UI permite marcar explicitamente contato principal e interessado; principal atualiza também `leads.person_id`, serializado por lock do lead. A operação é tenant-scoped, valida ownership/telefone, registra auditoria sem incluir o valor de telefone e atualiza a empresa vinculada à conversa. A UI mostra erro específico quando o telefone não está em formato internacional válido.
- Nenhuma migration necessária. A UI oferece busca de lead e edição dos dados no painel do contato. Build Nest e Vite passaram em 17/11/2026; o Vite mantém aviso de bundle principal com 925 kB. Os builds também revelaram e corrigiram tipagens/imports em campanhas, canais e calendário já alterados no workspace. Testes automatizados e validação visual não executados; falta validação ponta a ponta.

`GET /api/v1/conversations` agora aceita busca por empresa/contato/telefone e filtros por status, responsável (inclui `unassigned`), canal e etiqueta. Retorna `{data, pagination}`; a tela usa seletor de 10/25/50/100 itens, total e navegação paginada, com strings pt-BR/en. Mude filtros e busca para voltar à primeira página; sequência local impede resposta antiga de sobrescrever busca mais nova. Sem migration.

Leitura não lida é individual: `POST /api/v1/conversations/:id/read` recebe o ID da última inbound carregada, valida conversa/tenant/direção e avança `conversation_reads.last_read_at` ao `created_at` dessa mensagem. `GET /api/v1/conversations` inclui `unread` e aceita `unreadOnly=true`. Migration `0019_outstanding_stryfe.sql` cria a tabela cursor tenant-scoped e índice de mensagens para consulta. A UI marca leitura após carregar mensagens, exibe selo e permite filtrar apenas não lidas. Não aplicar migrations ainda.

Evento do closer: quando uma mensagem inbound é persistida em oportunidade com handoff aceito, cria `closer_events` idempotente e atribuído ao owner. As features integradas implementam: pedido explícito para falar com pessoa vira `human_requested` urgente; pergunta numa oportunidade ativa atribuída a closer vira `closer_question` alta; intenção concreta (reunião/demo, proposta/orçamento, contratação/teste) vira `buying_intent` alta; sinal explícito de falha de interpretação pode criar/elevar `interpretation_failure` urgente via webhook autenticado; os sinais reutilizam uma ocorrência por mensagem. Pedido humano depende de oportunidade ativa com closer dono ou handoff aceito; não há roteamento de lead sem oportunidade/owner. Os demais fluxos (reconhecer, adiar, redistribuir, concluir) estão integrados em `develop`. Migrations `0020` e `0021` não foram aplicadas. SLA configurável, notificações in-app e polling da central estão integrados; canais externos de notificação seguem pendentes.

## Próximo passo recomendado

Próxima fatia recomendada: worker/outbox e reconciliação de callbacks sem ID externo local. Antes de produção, definir retenção/expurgo de mídia e provisionar bucket privado/role IAM.

Depois: worker/outbox/retry e reconciliação de timeout/callback sem correspondência; revisar canais externos de notificação quando houver requisito explícito.

## Limites e forma de retomar

- O próximo passo acima é uma recomendação de continuidade, não prova de que o callback já foi implementado.
- Ao começar a próxima sessão, verificar `git status`, `git log`, ler este documento, `AGENTS.md` e as seções pertinentes de `docs/arquitetura_tecnica.md` e `docs/sofia_produto/06_backlog_aceite_entrega.md`. O estado do repositório prevalece sobre este resumo se houve alterações posteriores.
- Não presumir que migrations foram aplicadas, integrações configuradas em produção ou callbacks recebidos só porque o código/documentação existem.

## Auditoria UX e notificações globais — em andamento

- Auditoria geral registrada em [`auditoria_ux_30sales.md`](auditoria_ux_30sales.md). Achados prioritários: navegação desaparece em viewport estreito, título do shell não acompanha a página, seletor de organização é inerte e a navegação é plana/sem rotas próprias.
- Primeira fatia na branch `feature/global-notifications`: central no cabeçalho usa o endpoint já existente de alertas de SLA, mostra contagem de não lidas, atualiza a cada 30 segundos, permite abrir a conversa e marca o alerta como lido. Mantém escopo org/user do endpoint existente; nenhuma migration necessária.
- Integrada em `develop` no merge `42a3beb` (feature `76a280c`). Nenhum build/teste executado por preferência. Inspeção visual ficou pendente porque não havia navegador disponível.
- Navegação móvel acessível integrada em `develop` no merge `833727b` (feature `5d584d8`): botão localizado, estado expandido, fechamento por Escape/seleção e indicador de página atual. Inspeção visual do menu continua pendente.
- Achados P1 integrados em `develop` no merge `dd185ab` (feature `b4df84a`): cabeçalho contextual por área e seletor de organização com troca de tenant, reset seguro de estado local e erro inline. Build/testes não executados por preferência; inspeção visual continua pendente.
- Navegação agrupada e rotas diretas integradas em `develop` no merge `ca465c6` (feature `994ccfd`): quatro grupos localizados, histórico voltar/avançar, busca contextual Contas → Leads e deep link de conversa na URL. Hash routing evita depender de fallback no servidor estático. Build/testes não executados por preferência; inspeção visual pendente.
- Estados de carregamento, erro, vazio, falha parcial e atualização integrados em `develop` no merge `62a90fa` (feature `0b3565f`): componente `WorkspaceState` compartilhado, tabelas preservam os resultados anteriores durante refresh, e Hoje/carteira do closer distinguem dados indisponíveis de zero. Atualizado pt-BR/en. `git diff --check` executado sem apontamentos; build/testes não executados por preferência; inspeção visual pendente.
- Primeira categoria geral da central integrada em `develop` no merge `a62fb81` (feature `5ec527c`): nova mensagem inbound notifica owner da conversa ou owner de oportunidade ativa, somente com membership válido no tenant; gravação é transacional e idempotente. Endpoint `/api/v1/notifications` lista SLA + Inbox com contagem total não lida e leitura tenant/user-scoped; rotas antigas de SLA continuam compatíveis. Migration `0030_wooden_husk.sql` foi gerada, não aplicada, e precisa ser aplicada antes de subir esta versão do backend. Rollback de aplicação mantém a expansão aditiva do schema; não remover as colunas enquanto houver notificações de Inbox. Sem build/testes por preferência. Revisão visual pendente.
- Avisos de tarefa vencida integrados em `develop` no merge `4572882` (feature `6c1124a`): um alerta após o prazo da tarefa continuar aberto, para pessoa atribuída ou, sem atribuição, quem criou; exige membership ativa, usa chave idempotente por tarefa/destinatário/prazo e é limpo ao concluir. API devolve `taskId`; o deep link mostra a tarefa exata. Migrations `0031_salty_thing.sql` (coluna, check e unique composto) e `0032_lovely_sumo.sql` (FK tenant-scoped dependente da unique anterior) geradas, não aplicadas. Aplicar ambas antes do deploy; rollback de código mantém expansão aditiva. Sem build/testes por preferência; inspeção visual pendente.
- Avisos de handoff integrados em `develop` no merge `4e228d6` (feature `96b8a26`): o solicitante recebe alertas idempotentes quando a passagem é aceita ou devolvida, somente com membership ativa; os eventos são gravados na transação de estado. A central mostra contexto e abre o handoff exato; devoluções exibem motivo, ação e prazo. Migration `0033_remarkable_prima.sql` gerada, não aplicada. Sem build/testes por preferência.
- Atribuição de conversa e oportunidade integrada em `develop` no merge `db17779` (feature `c22ed72`): quando alguém atribui a outra pessoa, o novo responsável recebe alerta com deep link; assumir para si não gera alerta. Migration `0034_ambiguous_may_parker.sql` gerada, não aplicada. Sem build/testes por preferência.
- Marcar todas as notificações como lidas integrado em `develop` no merge `4f2a2be` (feature `f28669d`): endpoint atualiza somente as notificações não lidas do usuário e organização ativos; botão mostra processamento/falha e atualiza a central sem recuperar resposta de polling anterior. Sem migration. Sem build/testes por preferência.
- Controles da lista de Passagens integrados em `develop` no merge `f607420` (feature `6b35523`): busca e ordenação no servidor, total e paginação com seletor; deep link por ID continua restrito à organização. Sem migration. Sem build/testes por preferência.
- Controles da lista de Tarefas integrados em `develop` no merge `d3c78db` (feature `3a1c554`): busca por ação/empresa/contato, ordenação e paginação server-side; contagem reflete o resultado completo e deep link permanece exato. Sem migration. Sem build/testes por preferência.
- Controles do Pipeline integrados em `develop` no merge `a77b15d` (feature `4e40fe8`): endpoint server-side com busca por empresa/contato/negócio/próxima ação, ordenação por prazo/empresa/contato/última mudança, contagem real e seletor de lotes de 10/25/50/100 mantendo o board com “carregar mais”. Os indicadores identificam quando representam apenas oportunidades carregadas. Sem migration.
- O host do navegador/automação ficou indisponível nesta retomada, então a inspeção visual em runtime não ocorreu. Próxima etapa: seguir a auditoria pelas demais listas operacionais, revisar cobertura de busca/ordenação/paginação e retomar inspeção visual quando o app estiver acessível.

## Login independente e recuperação de senha — concluído

- Branch de trabalho `feature/standalone-auth-screen`, commit `2664b2a`, integrada em `develop` no merge `940a254`.
- Carregamento de sessão, login e seleção de organização passam a renderizar sem menu lateral. O Chrome anônimo mostrou o login standalone, com textos do idioma do navegador.
- Login adiciona opção “Lembrar de mim” (ativa inicialmente). Recuperação usa Better Auth com e-mail pelo SMTP existente, rota de nova senha, confirmação, token inválido/expirado e revogação de sessões após redefinição. Mensagem de pedido é neutra quanto à existência da conta.
- Ícones sem rótulo visível recomendados somente em ações frequentes/unívocas e já nomeadas para tecnologias assistivas (menu móvel, notificações, atualizar, baixar anexo identificado). Manter rótulos visíveis em ações primárias e de contexto.
- Pendências UX preservadas para as próximas fatias: título duplicado do shell/conteúdo; configurar canal fictício para exercitar thread completa do Inbox; avaliar divisão do bundle acima do aviso de 500 kB.
- Login sem sessão, estado de solicitação de recuperação e rota sem token vistos no Chrome. Não houve envio de e-mail/reset real. Por preferência persistente, sem build ou testes automatizados nesta fatia; `git diff --check` passou.

## Próxima revisão UX: closer e Pipeline

- Direção desta retomada: evoluir o Pipeline para um CRM útil no dia a dia, com dados relevantes fáceis de acessar, contexto da relação e ações comerciais claras. Priorizar incrementos verticais sem inflar a tela; preservar tenant scope e fontes de dados existentes.
- Primeira lacuna corrigida: quando o contato tinha e-mail e telefone, a lista e o cartão mostravam somente o e-mail. Ambos agora aparecem como ações `mailto:` e `tel:`, com rótulos acessíveis, em português e inglês.
- Segunda fatia: lista e board recebem a interação mais recente por oportunidade em uma consulta adicional tenant-scoped por página e exibem tipo, assunto e data; o board também mostra o resultado quando disponível. Oportunidades sem atividade ficam explícitas. Nenhuma migration.
- Terceira fatia: o detalhe da oportunidade tem ação visível para registrar interação; ela abre o histórico e foca o assunto. Após salvar, o board/lista recarregam a última atividade. Reutiliza endpoint e formulário existentes, sem migration.
- Contexto Inbox → Pipeline: conversas processadas pelo Assistente que geram/atualizam uma oportunidade mantêm um snapshot estruturado por conversa (`opportunity_conversation_contexts`): resumo, fatos confirmados, pontos em aberto e horário de captura. A chave única tenant/conversa torna reprocessamentos idempotentes; FKs compostas impedem vínculos entre organizações. O detalhe do Pipeline apresenta cada conversa separadamente, com rótulos localizados. Não copia a mensagem integral. Migration Drizzle `0057_common_young_avengers.sql` gerada, ainda não aplicada.
- Próximas fatias recomendadas: histórico de mudanças do negócio no detalhe, atalhos para registrar próxima ação/interação e visão gerencial da carteira por responsável com indicadores filtrados por período e drill-down. Verificar quais campos já existem antes de introduzir novos contratos ou migrations.

- Etapas customizadas já foram implementadas e integradas; a tela “Configurar etapas” fica disponível a owner/admin/manager e suas migrations `0035`/`0036` seguem geradas, não aplicadas.
- A carteira agora tem quadro e lista compacta, busca por e-mail/telefone e filtros por etapa/responsável/prazo, ordenação por colunas e paginação direta server-side. Os indicadores ainda representam registros carregados, não o resultado total filtrado.
- Revisão não foi feita logada porque a sessão atual do Chrome expirou e não havia credencial fictícia claramente identificada na lista de preenchimento automático. Evidência veio do código e da inspeção anterior do board com registros de demonstração. Nenhuma credencial foi usada.
- Detalhes e limites em [`auditoria_ux_30sales.md`](auditoria_ux_30sales.md), seção “Perspectiva de closer”. Próximos ganhos: agregados server-side para a busca inteira e paginação por cursor se o volume real justificar.

## Etapas configuráveis do Pipeline — concluído

- Integrada em `develop` no merge `413163d` (feature commit `5e4d3d9`).
- Owner/admin/manager pode criar, renomear, reordenar e arquivar etapas abertas customizadas em Configurações > Etapas do pipeline; o closer vê as etapas no board e pode avançar oportunidades com validação tenant-scoped no backend. Etapas padrão mantêm transições legadas; “Ganha” e “Perdida” permanecem terminais.
- Histórico, handoffs, relatórios e fila do closer reconhecem o nome/chave de etapas customizadas. A chave do tenant é parte das FKs compostas para impedir referências cruzadas.
- Migrations Drizzle `0035_curvy_tattoo.sql` (enum isolado para respeitar a transação do PostgreSQL) e `0036_sparkling_vengeance.sql` (schema e constraints) geradas e **não aplicadas**.
- `git diff --check` passou. Não rodei build/testes nem inspeção autenticada no Chrome nesta fatia por preferência persistente e sessão expirada.

## Carteira compacta do Pipeline — implementação em andamento

- Branch atual: `feature/closer-compact-pipeline`.
- A lista compacta inclui busca por empresa, contato, e-mail, telefone, negócio, próxima ação e responsável; filtros server-side por etapa, responsável e prazo; ordenação nas colunas; salto de página; expansão sob demanda dos controles completos da oportunidade.
- Sem alteração de schema ou migration. Sem build/testes por preferência; revisar diff e executar `git diff --check` antes da integração.

## Padronização de controles e tipografia — concluída

- Branch atual: `feature/ui-control-standardization`.
- Controles de ação e formulário foram migrados para wrappers da UI compartilhada. Só a camada `components/ui/FormControls.tsx` contém elementos HTML de botão/campo diretamente.
- Select, data/data-hora, textos, telefone, moeda, inteiros, checkboxes, upload e áreas de texto têm wrappers e CSS próprios. Inteiros/decimais comunicam `number | null`; erros básicos de required, formato, comprimento, intervalo e datas estão localizados em pt-BR/en.
- A escala de fontes foi aplicada aos CSS existentes e centralizada em `public/brand-kit/branding/tokens.css`. Sem mudança de API ou banco.
- `git diff --check` passou. A busca confirmou que features e `App.tsx` não declaram controles HTML nativos diretamente. Build/testes e inspeção visual não foram executados por preferência persistente.
- Implementação registrada na branch `feature/ui-control-standardization`; conferir o histórico do Git para o commit e a integração em `develop`.

## Carga sintética para inspeção visual — concluída

- Criada na branch `feature/ux-demo-data-seed` e integrada em `develop` no merge `4e2b1be`, a carga usa `30sales-back/scripts/seed-ux-demo.ts`, executável por `npm run db:seed:ux-demo`. O script exige URL local na porta `55432`, nome de banco `30sales`, tenant Acme de demonstração, membro existente e confirmação explícita; usa Drizzle e IDs determinísticos, com marcador idempotente.
- Aplicadas somente no banco descartável local `30sales-ux-db` as migrations já versionadas `0035_curvy_tattoo.sql` e `0036_sparkling_vengeance.sql`. `0035` foi confirmada em transação separada porque o PostgreSQL exige confirmar o novo valor do enum antes de referenciá-lo em constraints da `0036`. Nenhum outro banco/ambiente foi alterado.
- Carga `ui-demo-v1` concluída: 60 contas, 60 pessoas, 60 leads, 60 tarefas, 50 oportunidades, 150 atividades, 50 handoffs, 50 conversas, 233 mensagens, 50 eventos do closer, 60 notificações, 60 eventos de auditoria, 6 etiquetas e 10 etapas padrão do pipeline. As contagens atuais do tenant incluem registros preexistentes: contas/pessoas/leads 66; tarefas 63; oportunidades 56; atividades 152; conversas 50; mensagens 233; eventos do closer 50; notificações 86; auditoria 61. Seed repetido detectou o marcador e não alterou dados.
- O canal de Inbox fictício está inativo e sem credenciais; nenhum envio externo foi possível. Emails usam `example.test`. Não foram criados usuários/memberships artificiais nem históricos de importação.
- `git show --check` passou. Sem build ou suíte de testes, conforme preferência persistente.

## Auditoria de desalinhamento dos controles — em correção

- O relato de desalinhamento após a padronização levou a uma revisão transversal da cascata CSS dos controles. A causa encontrada: seletores base `.ui-field-control.ui-text-field`, `.ui-field-control.ui-select` e `.ui-field-control.ui-textarea` tinham especificidade maior do que regras de tela como `.inbox-list-pagination select` e `.inbox-composer textarea`, impedindo alturas e espaçamentos compactos.
- Na branch `fix/ui-control-layout-cascade`, os seletores base foram reduzidos para `.ui-text-field`, `.ui-select` e `.ui-textarea`. Regras de layout de cada tela agora podem ajustar o componente sem perder os estilos compartilhados de identidade visual.
- Busca estática confirma que features e `App.tsx` não declaram controles nativos fora da camada compartilhada. `git diff --check` passou.
- Inspeção visual em navegador não foi possível nesta retomada: o host de acesso ao Chrome estava indisponível e Playwright não está instalado no workspace. Front e API locais estão rodando; portanto, ainda falta confirmar em runtime os alinhamentos em desktop/mobile e percorrer os fluxos após esta correção.

## Hierarquia de título do workspace — implementação em andamento

- Branch `feature/ui-heading-hierarchy`: removida a duplicação visual entre o cabeçalho do shell e o título da área. O `h1` contextual permanece na árvore acessível, e o título interno da área é a única versão visível.
- Faixa superior reduzida a 72px em desktop para organização/notificações e preservada em altura automática no mobile.
- Uma captura desktop do Chrome confirmou o desalinhamento do menu: ícones e rótulos ficavam centralizados na área clicável. `.nav` agora define `justify-content:flex-start`, preservando a largura clicável e o estado ativo.
- A confirmação visual após a correção ainda está pendente: o host CUA não lista abas e o Chrome bloqueia JavaScript via Apple Events. Não usei credenciais nem alterei dados.

## Modelos e transcrição do agente — implementação em andamento

- Configurações por organização agora selecionam entre Claude Haiku 5.5, Sonnet 5.5 e Opus 5.5. O padrão continua Haiku; o catálogo aparece na tela e a API valida os IDs permitidos.
- Nova opção de transcrição de áudio usa a API de áudio da OpenAI (`gpt-transcribe`) antes de gerar a resposta. A documentação atual recomenda esse modelo para transcrição geral; `whisper-1` fica para compatibilidade legada. A transcrição fica registrada em `messages.transcript_text`, aparece no histórico do Inbox e é reutilizada em retries. Áudio pendente no processamento de mídia adia o evento; anexo ausente/indisponível segue para revisão humana.
- Adicionada a variável `OPENAI_API_KEY` ao schema de ambiente e ao `.env.example`; para habilitar a transcrição em execução é necessário configurá-la no servidor. A chave Anthropic continua necessária para respostas textuais.
- Migration Drizzle `0037_cooing_dazzler.sql` gerada para os novos campos/limite de modelos; permanece **não aplicada**. Nenhum build ou teste executado por preferência persistente; `git diff --check` passou.
- Nova revisão do Inbox: ordem visual e DOM agora seguem dados do lead à esquerda, conversa ao centro e fila à direita; a lista rola em área própria com paginação fixa, linhas não encolhem, e o cabeçalho mantém ações em flex. Em larguras médias a conversa fica acima dos painéis auxiliares; em mobile a ordem linear segue o DOM. Chrome indisponível para confirmação visual nesta retomada; sem build/testes.
- Alinhamento de validação generalizado nos formulários: labels com controles compartilhados de campo/calendário agora permanecem alinhados ao topo de cada linha de grid, impedindo que um erro visível desloque os controles dos campos vizinhos. Aplicado na camada compartilhada `FormControls.css`, não apenas no formulário de tarefas.

## Pipeline visual e arraste de oportunidades — implementação em andamento

- O quadro do Pipeline agora usa cards compactos com altura fixa, mostrando negócio, empresa/contato, etapa, valor potencial e próxima ação. Abrir o card exibe um modal com os controles detalhados já existentes, linha do tempo, atribuição e transição.
- Arrastar um card para outra etapa abre a revisão da mudança no modal. A persistência continua usando o comando atual da API, incluindo validação de transição, próxima ação, valor/data de ganho ou motivo de perda; não confirma movimento antes de salvar. Etapas vazias, inclusive ganha/perdida, continuam como destinos visíveis.
- Estado de carregamento/erro e filtros/lista existentes foram preservados. Textos novos adicionados aos catálogos pt-BR/en.
- Ajuste global para botões legados `.primary`: hover/foco agora mantém preenchimento de ação com contraste, corrigindo o botão verde “Salvar políticas” observado nas capturas.
- Segunda passada para carteiras grandes: cada etapa mantém cabeçalho e rolagem vertical próprios dentro do quadro, evitando que uma coluna longa empurre todas as outras para baixo. Todas as etapas ativas ficam visíveis como destino; contagens ainda correspondem aos resultados carregados pelo quadro.
- Não houve mudança de API/schema. Sem build/testes por preferência persistente; revisar `git diff --check`. Inspeção visual desta implementação ainda pendente.

## Pipelines CRM independentes — em implementação

- A configuração agora prevê vários pipelines por organização, com nome, pipeline padrão, arquivamento bloqueado enquanto houver oportunidades e etapas independentes. Pipelines novos começam com Ganho e Perda fixas; etapas abertas são cadastradas/reordenadas dentro do pipeline. O quadro permite selecionar o pipeline e transferir oportunidades para outro pipeline e uma etapa válida.
- Compatibilidade e preservação: `pipelines` e os novos vínculos são aditivos/nullable. Ao consultar pipeline/etapas/oportunidades, `PipelinesRepository.ensureDefault` cria (se necessário) o pipeline principal e associa, de modo idempotente, estágios/oportunidades legados sem vínculo. Os dados de negócio/histórico permanecem. Organizações com estágios ou oportunidades legados conservam os estágios padrão atuais para manter as transições e os históricos interpretáveis. Uma organização nova e vazia começa com apenas Ganho/Perda como estágios de sistema; pipelines novos também começam só com essas duas etapas.
- Migrations `0038_lethal_alex_power.sql` (modelo/vínculos), `0039_red_mentor.sql` (índice tenant-first do quadro) e `0040_chunky_skin.sql` (integridade tenant-scoped dos vínculos de pipeline no histórico) geradas, não aplicadas. Não aplicar até solicitação explícita; registros existentes ainda não receberam o vínculo até a migration e o primeiro acesso ao backend atualizado.
- Telas integradas ao client centralizado e catálogos pt-BR/en. Sem build/testes e sem aplicação de migration, conforme preferência registrada. Fazer inspeção visual no Chrome e validação técnica em etapa posterior solicitada.
- Configuração extensa dividida em abas acessíveis **Pipelines** e **Etapas**, mantendo o seletor do pipeline visível em ambas; ao criar um pipeline, a interface segue para a aba de etapas. Inspeção visual ainda pendente: automação do Chrome nesta retomada retornou ao iTerm/aba do 30studio; nenhuma credencial ou dado foi alterado.

## Acesso local de demonstração UX

- Conta criada no tenant local `Acme Brasil (dados de demonstração)`, vinculada à carga preexistente `ui-demo-v1`; role `owner`, e-mail verificado para login local. Nenhum registro de negócio foi recriado, removido ou reatribuído.
- URL: `http://localhost:5174` (Better Auth trusted origin; `127.0.0.1` returns `Invalid origin`)
- E-mail: `ux.demo@30sales.test`
- Senha local guardada em `.local/demo-credentials.md` (arquivo ignorado pelo Git; não publicar).
- Seed idempotente: `npm run db:seed:ux-demo-user`. Aceita somente o banco `30sales` em loopback na porta `55432`, exige `DEMO_ACCOUNT_CONFIRM=CREATE_LOCAL_UX_DEMO_ACCOUNT` e falha em produção. Usa `hashPassword` do Better Auth e registra a criação em auditoria.

## Retomada de inspeção funcional no Chrome — 16/11/2026

- Login da conta UX Demo em `localhost:5174` concluído; percorri Hoje, Tarefas, Inbox, Leads, Contas, Central do closer, Passagens para closer, Pipeline CRM, Canais WhatsApp, Assistente, SLA, Relatórios, Auditoria, Importações e Equipe.
- Leads/Contas, Tarefas, Passagens, Auditoria, Canais WhatsApp, Importações e Equipe carregaram os dados de demonstração. O canal é fictício, desativado e sem credenciais; não enviei mensagens nem convites.
- Hoje, Inbox, Central do closer, Pipeline, Assistente e Relatórios exibiram erros de carregamento parciais ou totais. Log da API confirmou schema local incompleto: relação `pipelines` inexistente e coluna `messages.transcript_text` ausente.
- Auditoria registra agora a criação da conta e exibe 83 eventos/4 páginas. Equipe lista 3 membros no tenant demo.
- `git diff --check` passou. O trabalho local preexistente permanece; nenhuma alteração em dados comerciais foi feita durante a navegação.

## Correção do schema local de demonstração — 16/11/2026

- Aplicadas as migrations pendentes `0037`–`0040` no banco local verificado `30sales` do container `30sales-ux-db`. `drizzle-kit migrate` concluiu sem erro. Não houve acesso a ambiente remoto/produção.
- Confirmei `public.pipelines` e `messages.transcript_text`. Contagens antes/depois preservadas: 66 leads, 56 oportunidades, 10 etapas, 112 registros de histórico e 233 mensagens. A tabela de migrações registra as quatro novas entradas.
- A inspeção visual pós-migração ficou pendente porque o host de controle do Chrome estava indisponível nesta retomada. Reabrir/atualizar Pipeline, Inbox, Assistente, Central do closer, Hoje e Relatórios no navegador local.

## Leads empresa com contatos múltiplos — em implementação

- Lead pode ser cadastrado inicialmente só com a empresa; contato, e-mail e telefone são opcionais. Informando e-mail ou telefone no cadastro inicial, o nome do contato passa a ser exigido.
- `lead_contacts` registra várias pessoas por lead com cargo/área, nota de indicação, observações e flags de contato principal e interessado no produto. “Em conversa” é calculado a partir de conversas ativas (`open`, `pending`, `snoozed`), não editado manualmente.
- A tela de leads permite abrir/gerenciar os contatos, adicionar uma secretária sem canal direto, registrar quem indicou o financeiro/responsável, marcar interesse e definir o contato principal. Contas contam os contatos associados.
- Webhooks de WhatsApp, Inbox e qualificação do assistente passam a localizar o lead por contatos associados, preservando compatibilidade temporária com `leads.person_id` legado.
- Migrations `0041_lead_contacts.sql` e `0042_leads_company_first.sql` geradas e não aplicadas. Sem build/testes por preferência persistente; `git diff --check` passou. Próxima etapa: aplicar migrations somente quando solicitado e validar no Chrome/API.

## Perfis de plataforma e operação comercial — decisão de produto registrada

- Atualizado `docs/sofia_produto/01_visao_e_navegacao.md` para separar autorização global da plataforma e membership por tenant: superadmin cadastra empresas e define o primeiro responsável (`owner`); usuários da empresa, incluindo vários `closer`, entram por convites/memberships.
- `owner` tem visão da empresa/equipe; `closer` começa pela carteira atribuída (oportunidades, conversas, tarefas, handoffs e próximos passos) e não vê a carteira dos colegas por padrão. Escopo individual precisa ser aplicado também nas queries e commands do backend, não só no menu.
- Uma identidade pode participar de várias empresas com papel diferente em cada tenant. Superadmin não é role de organização e não deve ser convite de cliente; o acesso a dados de tenant pelo suporte deve ser explícito e auditado.
- Implementação inicial do console global: o papel de plataforma fica na identidade global e é validado novamente no backend; a sessão o expõe ao frontend, que apresenta o console isolado de administração ao superadmin.
- O console lista empresas com busca/paginação e cadastra empresa mais convite para seu owner inicial. O convite é enviado pelo mailer existente; se SMTP falhar, o link seguro fica disponível para cópia. O endpoint não consulta dados comerciais de tenants.
- Promotion script exige conta existente com e-mail verificado e confirmação explícita no ambiente. Papéis, status, códigos, caminhos e valores técnicos da fatia estão centralizados em constantes; UI usa catálogos pt-BR/en.
- Migration `0043_platform_role.sql` gerada, ainda não aplicada. Script de promoção não executado; sem build/testes por preferência persistente. `git diff --check` passou.
- Próxima fatia em andamento: navegação contextual por papel e carteira individual do closer nos fluxos restantes (Inbox, tarefas, leads e handoffs); validar permissões dos relatórios com dados agregados.

## Navegação por papel e carteira de oportunidades — em implementação

- Menu, rotas e página inicial variam por membership ativa: owner/admin/manager veem o espaço de gestão; closer inicia na central pessoal; BDR, SDR, operações e analista recebem entradas adequadas ao seu trabalho. Trocar empresa recarrega o papel ativo antes do redirecionamento.
- Backend restringe oportunidades individuais a owner/admin/manager e closer. A API força `view=mine` para closer mesmo com filtro cliente adulterado; histórico e atividades usam o mesmo escopo por owner. Relatório agregado fica reservado a owner/admin/manager/analista.
- Consultas de Inbox filtram conversas por owner para papéis sem visão de gestão; mensagens e cursor de leitura também validam o owner. Listagem/paginação de tarefas, criação vinculada a lead e conclusão usam o usuário autenticado para papéis sem visão de gestão.
- Leads têm escopo server-side: gestão vê o tenant; BDR/SDR veem leads atribuídos; closer também vê leads ligados às próprias oportunidades. O escopo cobre busca de duplicados, detalhes por ID, mudança de status, contatos e tarefas vinculadas. Verificação global de duplicidade continua bloqueando registros repetidos sem expor dados de carteiras alheias.
- Atribuição/lista de responsáveis de lead fica restrita a owner/admin/manager. Closers veem na fila de handoffs solicitações compartilhadas e itens aceitos/devolvidos por eles; outros papéis veem solicitações que criaram; gestores veem todos. Um closer só pode devolver handoff aceito por ele.
- Contas e seus totais agora respeitam a mesma carteira: BDR/SDR veem empresas com leads atribuídos; closer também pode ver empresas ligadas às próprias oportunidades; só gestores veem totais da organização. A fila da central do closer é individual para closers e compartilhada para gestores.
- Leitura de memberships com múltiplos papéis foi centralizada em constantes/helpers no backend e frontend. A navegação combina as páginas permitidas e escolhe a página inicial pelo primeiro papel conhecido; verificações de papel deixaram de comparar valores soltos.
- Valores de papéis e grupos de autorização usam constantes. A navegação é conveniência de UX; cada endpoint sensível mantém sua própria autorização no backend.
- Sem mudança de schema/migration. `git diff --check` passou. Não rodar build/testes sem pedido explícito.
- Eventos realtime do Inbox consultam o owner atual antes de distribuir a atualização: gestores e o usuário dono recebem o ID da conversa; os demais recebem apenas um sinal sem identificador para atualizar a lista. Revisar endpoints menos usados e validar os papéis com contas de cada perfil quando for solicitada a passada funcional.

## Fluxo operacional do closer — em implementação

- Indicadores do topo da Central do closer agora são filtros acionáveis por clique, com estado ativo acessível por `aria-pressed` e foco visível. Passagens, eventos, ações vencidas, primeiro contato pendente e oportunidades sem próxima ação abrem o recorte correspondente; a paginação volta ao início ao mudar o recorte.
- Corrigida a leitura de alertas de SLA na central: usa o endpoint próprio de alertas do closer, mantendo o tenant/user scope, em vez do endpoint de notificações gerais.
- A fila agora agrega tarefas abertas usando a paginação da API. Tarefas vencidas compartilham o sinalizador de atraso; as demais têm filtro e indicador próprios. A ação abre a tarefa pelo `taskId` na tela de tarefas existente, e o endpoint mantém o escopo de usuário/organização.
- Conversas com mensagens não lidas e status ativo também aparecem na central, respeitando o escopo aplicado pelo endpoint do Inbox. O filtro dedicado abre o Inbox na conversa; conversas resolvidas ficam fora desse sinalizador.
- Sem mudança de backend/schema. `git diff --check` passou; build/testes não executados por preferência persistente. Próximo passo recomendado: inspeção visual/funcional da Central no Chrome, em especial a disposição dos sete indicadores e o fluxo de abrir uma tarefa ou conversa não lida.
- Retomada da inspeção em 16/11/2026: Chrome acessível em `localhost:5174`; formulário de login está centralizado e sem desalinhamento horizontal visível. Login da conta demo falhou porque o backend 30Sales não estava disponível na origem de API configurada. A porta 3000 não respondeu com a API Nest e o proxy Vite está configurado para essa porta. Não alterei senha, sessão nem dados. Inspeção autenticada da Central e dos atalhos segue pendente até iniciar a API local apontada para o banco `30sales-ux-db`.

## Segmentação inicial de leads — em implementação

- Categorias de segmento são configuráveis por tenant em `account_segments`; cada empresa pode ter uma categoria ativa. `accounts.segment_id` nullable mantém os registros existentes sem alteração semântica; nenhuma classificação é inferida.
- Owner/admin/manager podem criar categorias e atribuí-las na tela Contas. Ações são revalidadas no backend, tenant-scoped e auditadas. Leads exibe a categoria e filtra por segmento ou “Sem segmento”; filtragem, ordenação e paginação ocorrem no servidor.
- Migration Drizzle `0044_low_naoko.sql` foi gerada, ainda não aplicada. Nenhum dado foi alterado no banco. A revisão estática foi concluída e `git diff --check` passou; sem build/testes por preferência persistente.
- Escopo intencional desta primeira etapa: classificação simples de empresa. Critérios dinâmicos combinados e dimensões como UF, porte, CNAE, fonte/proveniência e confirmação ficam para fatias seguintes, após amostra atual do Twenty.
- Revisão final: UUID do caminho de atribuição agora é validado por Zod; erros de criação ficam visíveis dentro do modal. Consultas de contas e leads filtram, ordenam e paginam no servidor; a associação entre segmento e empresa tem FK composta por tenant, e mudanças são auditadas.

## Inspeção do CRM Twenty — 16/11/2026

- Correção de escopo do usuário: a análise deve incluir Companies/People e também Tasks, Notes, Files, Emails e Timeline, pois todos participam do processo comercial.
- Inspecionei em modo somente leitura a aba já aberta no Chrome. Companies tem vários campos personalizados além de nome/telefone: domínio, faturamento anual, endereço, indústria, Client Type, MRR / Contract Value, School Segment, Student Count, Account Status, Status Abordagem, Chip, CNPJ, Origem do lead, IDs Sofia, marcos de abordagem/resposta/aceite/recusa e referência de conversa. People tem email, telefone, empresa, cargo e LinkedIn.
- Tasks relaciona título/tipo/status/prazo/responsável/corpo/criador/data a registros Company; Notes têm relação e corpo livre, podendo conter snapshots de handoff, indicações, lacunas de qualificação e excertos de conversa; Timeline mostra criação, mudanças de campos e vínculos com tasks/notes.
- Files e Emails existem como abas relacionadas. As fichas observadas estavam vazias nessas abas; os campos exatos das integrações ainda precisam de exemplo não vazio/export read-only. Não persistir texto de notas/email como critério de segmento; priorizar atributos tipados/proveniência e sinais calculados de atividade. Binaries devem seguir política privada S3.
- Documentado em `docs/sofia_produto/09_mapeamento_fontes_importacao.md` e `03_modelo_de_dados.md`. Inspeção posterior em Data model → Companies confirmou os principais tipos e listas: School Segment 28 opções, Status Abordagem 7 e Origem do lead 7. Account Status, Client Type, Industry, School Segment, Status Abordagem e Origem do lead são Select; Student Count é Number; Annual Revenue e MRR / Contract Value são Currency; CNPJ/Chip são Text; datas são Date and Time; Conversa Sofia é Links. A lista API value → label está documentada no mapa.
- Não fixar opções editáveis do Twenty em enums globais. Preservar API value, label, provedor, tenant e mapeamento canônico revisável; enums/constantes ficam para conceitos estáveis próprios do domínio. Valores desconhecidos não podem ser descartados no preview/importação.
- Lacunas confirmadas no modelo atual: tasks ligadas a lead; activities obrigatoriamente ligadas a opportunity; anexos de mídia ligados a mensagens. Não há ainda Notes e Files de CRM vinculados a conta/contato, nem modelo/integrador de Emails. Próximas fatias devem criar relações por entidade e uma timeline agregada de registros/auditoria, sem duplicar a fonte e sem usar conteúdo livre como filtro de segmento.

## Perfil útil para segmentar empresas — em implementação

- Sem copiar a configuração extensa do Twenty: `accounts` ganhou `market_segment` canônico amplo (`education`, `sports`, `fitness`, `other`) e `student_count` inteiro não negativo, ambos opcionais para preservar empresas atuais sem inferência.
- Contas permite editar os dois campos num modal; API valida e persiste com auditoria, tenant e carteira do usuário. Contas e Leads filtram no backend por perfil e faixa mínima/máxima de alunos; a fila de Leads mostra esses atributos junto à empresa, além da categoria comercial customizável existente.
- Migration `0045_pretty_violations.sql` gerada e não aplicada. Sem build/testes; `git diff --check` executado nos arquivos desta fatia. A atribuição manual fica registrada em auditoria, mas proveniência/nível de confirmação por campo ainda não está modelado para futura importação/enriquecimento.

## Dashboard gerencial e métricas — escopo registrado

- Definido dashboard de gestão com gráficos úteis para vendedores/closers, BDR/SDR IA, pipeline e saúde operacional. Métricas devem ter fonte, fórmula, população/denominador, período/coorte, moeda/fuso e atualização explícitos, além de drill-down e alternativa tabular acessível.
- Atualizados `docs/sofia_produto/02_telas_campos_acoes.md`, `03_modelo_de_dados.md` e `06_backlog_aceite_entrega.md` com o catálogo inicial, critérios e lacunas. Relatórios agora incluem série comercial diária (leads/oportunidades criados e fechados por data UTC do evento) e uso de IA (respostas, transcrições, falhas, latência e custo estimado), ambas com filtro de período, tenant e tabela acessível.
- Não calcular desempenho retroativo por vendedor sem histórico de ownership; não atribuir resultado à IA só pelo modo atual da conversa.
- Série comercial por evento, uso diário de IA e coorte diária de leads estão implementados localmente. Coorte: população de leads criados por dia UTC; numeradores de resposta (`responded` ou `converted_to_sdr`), conversão para SDR (`converted_to_sdr`) e oportunidade criada até o fim do período selecionado; taxas usam a população diária; idade da coorte aparece para sinalizar acompanhamento desigual. Usa `lead_status_history` e relação tenant-scoped com `opportunities`, sem migration. Próxima fatia: ampliar indicadores de pipeline/aging e SLA sem atribuição retroativa a vendedor na ausência de histórico de owner/equipe. Sem build/testes por preferência persistente; migrations somente geradas, não aplicadas, salvo pedido explícito.

## Telemetria inicial do SDR IA — implementação local

- `assistant_runs` registra tentativas de geração Anthropic e transcrição OpenAI separadamente, com tenant, conversa, mensagem inbound, evento/tentativa da fila, operação, modelo, status, latência e falha tipada/redigida. Geração mede tokens, intenção, stop reason e entrega. Nenhum prompt, resposta ou transcrição é copiado para o registro de telemetria.
- Transcrição salva duração faturável retornada pela API, tamanho do arquivo e latência. A geração salva tokens de entrada/saída. Ambas guardam estimativa de custo em USD e versão de preço usada como snapshot por execução; custo ausente permanece `null`, sem estimativa por duração presumida. Valores não representam fatura confirmada do provider.
- Preços versionados em `assistant-runtime.constants.ts` (revisão `2026-11-16`), conforme referências oficiais consultadas nesta data: OpenAI `gpt-transcribe` US$ 0,0045/min; Anthropic Claude Haiku 5.5 US$ 0,10/0,50 por milhão de tokens até 100k tokens de entrada e US$ 0,50/2,50 acima; Sonnet 5.5 US$ 2/10 e Opus 5.5 US$ 4/20 por milhão de tokens de entrada/saída. Cache, batch, Fast Mode, impostos e condições regionais não estão incluídos.
- Migration `0047_far_tyger_tiger.sql` gerada; não aplicada. `0046_slimy_jackal.sql` também segue gerada e não aplicada. Revisão manual concluída e `git diff --check` passou. Sem testes/build por preferência.
- A cobertura de eventos por campanha, histórico de owner/equipe e confirmação de custo faturado seguem pendentes. Registros `started` sem conclusão identificam interrupções, não sucesso.

## Operação comercial unificada e envio de mídia no Inbox — 16/11/2026

- Definição de produto ajustada: LDR é a entrada/importação de empresas e contatos, não um perfil de usuário; o SDR é o agente IA que aborda leads importados e elegíveis, qualifica e registra conversa; BDR/closer são os operadores humanos que tratam exceções, assumem conversas, conduzem reuniões e avançam oportunidades. Inbox é a superfície central de comunicação; Pipeline mantém a venda e próxima ação visíveis.
- Reuniões e convites precisam nascer do contexto da conversa/oportunidade e registrar participantes, fuso, link/local, aceite, remarcação, cancelamento e resultado. Ainda pendente de implementação/integrador de calendário.
- Inbox agora aceita resposta humana com um arquivo por mensagem (imagem, vídeo, PDF ou áudio) até 16 MiB. Backend valida MIME + assinatura, registra checksum/metadados na `message_attachments`, guarda conteúdo no S3 privado e envia por Evolution ou WhatsApp Cloud API; falha/resultado incerto preserva o estado da mensagem. Áudio não aceita legenda; Evolution usa `sendWhatsAppAudio`; OGG/Opus na Cloud API marca `voice: true`. O schema existente atende; sem migration.
- Seleção de arquivos/áudio e prévia do arquivo foram adicionadas ao composer; upload usa o API client central e multipart. Uma nota interna continua sem anexos. A primeira versão faz envio síncrono e não grava áudio pelo microfone; múltiplos anexos, preview/escuta no player e outbox assíncrona ficam pendentes.
- Limite 16 MiB é uma política inicial comum aos dois provedores, não o máximo anunciado por eles. Validar os formatos/encoders com contas de teste de cada provedor antes de habilitar em produção.
- Documentação primária consultada: Evolution `sendWhatsAppAudio` recebe URL ou base64 e retorna chave externa; a documentação Meta identifica PTT/voice na Cloud API via `audio.voice=true`. O fluxo síncrono e estados ambíguos foram mantidos sem retry automático.
- Sem build/testes por preferência persistente. Próximo passo: revisão visual/funcional autenticada do composer e teste controlado de envio em canais sandbox dos dois provedores; depois, fluxo de convites de reunião integrado ao Inbox/Pipeline.

## Importação inicial de leads LDR — 16/11/2026

- A tela Importações passa de prévia somente leitura a fluxo de CSV normalizado de até 100 leads: comparar IDs externos, email e telefone; confirmar somente leads “sem correspondência”. O usuário mantém revisão manual de possíveis duplicatas/conflitos.
- Endpoint autenticado com `integrations.manage` revalida no momento da escrita. Transação agrupa contatos de mesma empresa no mesmo lead, cria lead com `source=import`, status `new`, marca o contato principal, registra `lead_status_history`, alias por registro em `external_records`, hash do payload e auditoria. Contas/contatos existentes são reutilizados se a correspondência for inequívoca; empresas com mais de um lead e múltiplos matches não são mesclados.
- Repetir o mesmo ID externo devolve `already_linked`; colisões de contato detectadas na mesma importação ou dados ambíguos retornam para revisão. A escrita usa schema existente, sem migration; CSV é lido no navegador e nenhum arquivo completo fica armazenado.
- O status livre da fonte não é convertido para o status interno sem mapeamento; ainda não há histórico de lotes nem enfileiramento automático do SDR. Elegibilidade, opt-out e canal seguem obrigatórios antes de qualquer abordagem automatizada.
- Revisão estática e `git diff --check` concluídos. Sem build/testes por preferência persistente. Próximo passo: revisão autenticada da tela e integrar esta importação ao processo de elegibilidade/fila SDR sem iniciar envios externos.

## Preparação de importações para SDR — descoberta técnica 16/11/2026

- Confirmei que `AssistantRuntimeWorker` consome somente `agent.inbound_message_received`; ele responde a conversas já iniciadas e não executa primeira abordagem de leads. O enum `queued` de lead, por si só, não publica trabalho de saída.
- À época desta descoberta não havia revisão estruturada por contato. A fatia seguinte agora registra decisão, fundamento e evidência por contato; ainda não há política por fonte, seleção de canal, quota/janela ou reconciliação de campanha inicial.
- Portanto, importação continua criando leads em `new`. Não alterar para `contacting`, criar conversas ou mostrar “enviado” como efeito de importar/revisar.
- Backlog detalha a preparação revisável: motivos de bloqueio por lead, validação server-side e comando separado de outbox para primeira abordagem. Antes de qualquer envio real, definir política por fonte e registrar evidência de permissão/opt-out. Não reutilizar o worker inbound como executor outbound.
- A revisão de prontidão agora está implementada na tela Leads, por ação na linha e endpoint `GET /api/v1/leads/:id/sdr-readiness`. Backend revalida tenant/carteira e verifica contato principal, formato do telefone, canal ativo configurado, agente habilitado com instruções, status do lead e conversa ativa. Como a permissão por fonte ainda não está modelada, todos os resultados incluem esse bloqueio explícito; a leitura não grava estado nem dispara efeito externo. Sem migration. Não rodar build/testes por preferência persistente.

## Revisão de abordagem por contato — 16/11/2026

- Ficha de contatos permite registrar decisão independente por pessoa (`pending`, `approved`, `blocked`), fundamento definido pela empresa, evidência/referência, revisor e horário. Decisões finais exigem fundamento e evidência; resetar para pendente limpa os campos da revisão.
- Mutação é tenant/carteira-scoped, usa enum/constants, Zod e audit event. A revisão de prontidão consulta a decisão do contato principal: pendente ou bloqueado mantém o respectivo motivo; aprovado remove apenas esse bloqueio, sem ignorar status DNC, conversa ativa ou os outros requisitos.
- Correção nesta retomada: a checagem de conversa ativa agora consulta a pessoa do contato principal associado ao lead, inclusive quando difere do contato legado em `leads.person_id`.
- Migration Drizzle `0048_giant_lady_deathstrike.sql` adiciona enums e campos com default pendente, preservando os contatos atuais. Gerada, **não aplicada**; rollback exigiria remover campos/revisões novas, então preservar export/backup antes de qualquer rollback depois de uso. Política por fonte, quotas e execução outbound seguem pendentes; aprovação registrada não envia mensagens.
- `npm run db:generate` executado para gerar a migration; `git diff --check` passou. Build/testes não executados.

## Substituição nativa dos fluxos de abordagem — referência dos exports n8n

- A pasta `workspace/ferramentas/n8n` está disponível no workspace, fora deste repositório. A leitura foi estática dos exports e documentação local; não consultei a instância n8n nem serviços externos.
- Os exports servem somente como referência de comportamento. O 30Sales deve operar com seus próprios leads/contatos, conversas, mensagens, tarefas, notificações, outbox, agente e canais Evolution/WhatsApp Cloud API. Chatwoot, Twenty e n8n não serão dependências de runtime.
- Comportamentos a preservar na implementação nativa: triagem e primeira abordagem de leads importados; checagem de telefone/canal; janela de dias/horários e feriados; quota e intervalo por canal; reserva atômica antes do envio; revalidação imediata de opt-out, ownership humano, pausas e saúde do canal; mudança de status somente após confirmação do provider; retries idempotentes e tratamento visível de resultado ambíguo.
- O fluxo conversacional legado também contém debounce para texto/áudio, transcrição, trava de concorrência por conversa, respeito a atendimento humano, retomadas limitadas, handoff, registro de decisões e tratamento de indicações. No 30Sales parte disso já existe no Inbox, runtime inbound, ownership, eventos/handoffs e contatos múltiplos; a primeira abordagem outbound e a cadência nativa ainda não existem.
- Não copiar nomes, IDs, status, schema, endpoints ou cadências específicas dos sistemas legados como contrato do produto. Mapear cada comportamento para o domínio 30Sales e manter o histórico de origem apenas quando necessário à reconciliação.
- A próxima abordagem outbound será implementada em fatias: rascunho operacional; seleção de público e prévia; gates de horário/feriado, quota, saúde, opt-out, ownership e conversa ativa; revisão/aprovação; só então fila/outbox e envio idempotente.
- Implementada a primeira prévia nativa: `GET /api/v1/leads/sdr-preview` lista leads em status `ready`, paginados (até 100), no tenant/carteira atual. Calcula contato principal, telefone, canal selecionado (ativo e com credenciais), agente, conversa ativa e revisão do contato; apresenta leads sem bloqueios identificados e bloqueios da página. `GET /api/v1/leads/sdr-preview/channels` oferece ao usuário de vendas somente metadados seguros dos canais da empresa. A tela permite selecionar o canal; a API revalida o ID e as credenciais no tenant em cada consulta.
- A prévia não cria campanha, conversa ou mensagem. Ela não consulta saúde corrente do provider, janela/feriados, quota nem reserva.
- **Entregue nesta fatia:** fluxo inicial para listar/criar rascunhos de campanha, sem publicação, edição ou envio. Cada rascunho armazena canal, nome, janela diária (HH:mm), timezone IANA, limite diário (1–500) e intervalo mínimo (5–300s). Canal ativo/configurado e tenant são revalidados no backend; a relação canal/rascunho tem FK composta tenant-scoped. Criação gera auditoria. A interface está em Leads > Campanhas, com formulário localizado e lista paginada.
- **Entregue nesta fatia:** cada rascunho permite selecionar até 500 leads, com paginação. A prévia lista a carteira visível, separa aptos/excluídos e explica os bloqueios usando a validação SDR existente. A gravação revalida em transação status `ready`, contato principal, telefone, decisão de abordagem, conversa ativa, canal/credenciais e agente; registra a substituição do público na auditoria. Seleções fora da carteira do usuário são preservadas sem retornar dados pessoais/IDs desses leads. Nenhum contato, conversa, tarefa ou mensagem é criado.
- Migrations Drizzle `0049_curved_saracen.sql` e `0050_mean_mach_iv.sql` geradas, não aplicadas. Ambas são aditivas; remover a tabela da migration 0050 depois de utilizada apagaria as seleções de público salvas.
- **Checagem de prontidão operacional entregue no código:** `GET /api/v1/campaign-drafts/:id/operational-readiness` exige permissão de leitura de integrações no tenant, consulta a saúde corrente via adapter/provider existente e registra o health check em auditoria. Compara a hora local atual com a janela e fuso do rascunho. A UI de Leads > Campanhas apresenta resultado com hora verificada e público selecionado. Não há calendário de feriados nem reserva/consumo de quota; o contrato os marca pendentes e sempre retorna `canQueue=false`. Não cria fila, conversa, tarefa nem mensagem. Sem migration nova.
- `git diff --check` passou; build/testes não rodados por preferência persistente. Próxima fatia: modelar calendário de feriados e quota com reserva atômica antes de qualquer aprovação/publicação, sem executar envios nesta etapa.

## Imagens de contêiner e GitOps para GitHub Actions e Argo CD

- Criados Dockerfiles independentes: `30sales-back/Dockerfile` (NestJS/Node, porta 3000, health check `/health`, usuário `node`) e `30sales-front/Dockerfile` (build Vite + NGINX unprivileged, porta 8080, SPA fallback). Cada projeto possui `.dockerignore` próprio.
- Workflows independentes `.github/workflows/build-back.yml` e `.github/workflows/build-front.yml`: cada um constrói somente seu projeto; PR não publica; push publica a respectiva imagem no GHCR com tag da branch/release e SHA imutável, multiarch `linux/amd64` e `linux/arm64`. Eles não alteram GitOps: o Argo Image Updater acompanha a tag `main` nas Applications independentes.
- O GitOps autoritativo está no repositório irmão `../gitops`, no padrão existente `dublin/<app>/app.yaml` + `helm-values.yaml`, agregado por `dublin/kustomization.yaml`. Front e back compartilham `https://30sales.3035service.com`; `/` aponta para frontend e `/api` (incluindo `/api/auth`) para backend.
- O backend espera o Secret `30sales-back-runtime` com credenciais do banco e configuração de produção, inclusive bucket S3; migrations Drizzle continuam fora da inicialização do container. A aplicação raiz existente no cluster descobre os dois apps ao reconciliar o agregador.
- O primeiro build do backend revelou erros TypeScript que já estavam no código integrado. A fatia `fix/backend-container-build` corrige imports de constantes/DTOs, tipagem booleana das consultas de campanha, provider de anexos validado pelo schema e criação da oportunidade com o contato da conversa. `npm run build` em `30sales-back` passou após as correções; nenhum teste de aplicação foi executado.
- O primeiro build do frontend revelou tipos incompatíveis, spreads duplicados e traduções de campanha duplicadas/mal posicionadas. A correção torna a lista de fontes mutável, mescla alterações de revisão de contato sem propriedades duplicadas, fornece rótulo fallback para etapa e move traduções en-US para o catálogo correto. `npm run build` em `30sales-front` passou; Vite ainda avisa que o bundle principal tem 890.56 kB e segue como item de otimização.
- Referências e procedimento em [`container-images.md`](container-images.md). O build Docker/multiarch e os testes automatizados não foram executados localmente; a compilação TypeScript do backend foi executada e passou após a correção.


## Canais Evolution por número e quota diária — 16/11/2026

- A tela Canais WhatsApp mantém canais vinculados ao tenant e oferece descoberta de instâncias pela integração Evolution já configurada (endpoint /instance/fetchInstances). O backend descriptografa credenciais somente no servidor, valida destino externo, aplica timeout e limite de resposta e projeta apenas nome, telefone e estado; campos adicionais retornados pelo provider (incluindo segredos) são descartados. Instâncias ainda não cadastradas podem pré-preencher o formulário de canal.
- Cada canal/número possui dailyMessageLimit (padrão 500, intervalo 1–5000) e dailyLimitTimeZone (padrão America/Sao_Paulo). A tabela mostra uso do dia e permite alterar o limite; habilitar/desabilitar continua por número. Alterações geram auditoria tenant-scoped.
- Envio humano (texto/anexo) e resposta automática consultam a mesma quota e bloqueiam novos envios no limite. A linha do canal é bloqueada durante a verificação/reserva para serializar os envios concorrentes; falhas definitivas não contam, enquanto estados solicitados/ambíguos contam de forma conservadora. Inbox apresenta erro localizado ao operador.
- Migration aditiva Drizzle 0051_chilly_wallow.sql foi gerada, não aplicada. A integração foi implementada no código, mas build/testes não foram executados por preferência persistente. git diff --check deve ser repetido antes da entrega.
- Limitação atual: cadastrar canal recém-descoberto ainda cria somente o registro interno pré-preenchido; o operador configura credenciais/webhook conforme o fluxo de conexão atual. Descoberta não habilita envio automaticamente.
- Continuação desta fatia: a checagem de prontidão de campanhas agora mostra o limite diário do canal, uso de hoje, mensagens restantes e o teto da própria campanha. Quota e janela usam o fuso horário configurado no número para o contador; o rascunho informa seu fuso para a janela. Isso é apenas leitura: reserva continua pendente e a fila permanece fechada até haver outbox/reserva atômica. Sem migration adicional.
- Calendário de feriados: preset federal brasileiro previsto de 20/11/2026 até 2030, importável por tenant de forma idempotente na tela de Campanhas. Inclui feriados nacionais fixos e Paixão de Cristo conforme calendário MGI; os calendários federais oficiais são publicados ano a ano, então datas futuras precisam de revisão anual. Cada empresa também pode adicionar/remover datas próprias (até 500), com validação, isolamento tenant-scoped e auditoria. A checagem de prontidão indica quando hoje é uma data cadastrada no fuso do rascunho; a fila segue bloqueada.
- Migration Drizzle 0052_public_enchantress.sql cria tabela tenant-owned, gerada e não aplicada. Build/testes não executados por preferência persistente; git diff --check passou.

## Aging do Pipeline no dashboard — implementação local (17/11/2026)

- O relatório gerencial agora agrega oportunidades abertas por etapa e idade desde a última mudança: até 7, 8–14, 15–30 e acima de 30 dias. O tempo é calculado em dias decorridos no banco, sem converter em dias úteis; ganhos e perdas não entram.
- A consulta filtra pelo tenant, agrupa por etapa/chave/nome da etapa e reutiliza o snapshot atual, sem nova consulta de eventos ou migration. A tela oferece tabela responsiva com contagem por faixa e destaca itens acima de 30 dias; pt-BR/en e estado vazio estão localizados.
- `git diff --check` passou. Build/testes não executados por preferência persistente. Próxima evolução: valor de pipeline por moeda e indicadores de handoff, mantendo a regra de não atribuir resultados retroativos sem histórico de ownership.

## Valor do Pipeline no dashboard — implementação local (17/11/2026)

- Relatório gerencial agrega valor de oportunidades abertas por etapa e moeda, preservando o valor decimal e sem conversão cambial. A tabela mostra etapa, moeda, soma e quantidade de oportunidades que compõem a soma. O total não mistura moedas.
- O backend conta à parte oportunidades abertas com valor ou moeda ausentes; a UI deixa claro que esses registros não participam do agregado. Dados são tenant-scoped, nomes customizados da etapa vêm da relação do pipeline, sem migration.
- `git diff --check` pendente; build/testes não executados por preferência persistente. Próxima evolução: indicadores de handoff e drill-down dos agregados; métricas de vendedor aguardam histórico de ownership confiável.

## Primeira abordagem nativa de campanha — implementação local (17/11/2026)

- Campanhas agora exigem mensagem de abertura e têm comando explícito `POST /api/v1/campaign-drafts/:id/start`. O comando valida tenant/permissão, status rascunho, canal e saúde do provider, agente habilitado com instruções, público atual elegível, janela/feriado e quota. Cria reservas tenant-scoped na outbox com idempotência por campanha+lead, respeitando o intervalo mínimo.
- Worker revalida canal/credenciais, agente, lead, contato principal/telefone, decisão de abordagem, DNC, conversa ativa, janela, feriados e limite de canal imediatamente antes da chamada Evolution/Cloud. Registra a mensagem no Inbox como solicitada e envia texto pelo adapter existente. Só confirma delivery/transition de lead após aceite definido do provider.
- Resultado de transporte ambíguo ou falha durante o envio vai para revisão manual e não é reenviado automaticamente; essa política evita duplicatas, mas ainda falta uma tela operacional de reconciliação de envios pendentes/ambíguos.
- Webhook inbound agora procura conversa ativa pelo tenant+provider+canal+contato quando o ID externo não coincide, associando respostas à conversa sintética criada pela campanha.
- Migration Drizzle `0053_absurd_logan.sql` adiciona estados de campanha e mensagem inicial com valor padrão compatível com rascunhos já existentes. Foi gerada, não aplicada. Nenhuma mensagem real foi enviada. Não rodei build/testes por preferência persistente; `git diff --check` foi executado apenas nos arquivos tocados por esta fatia.
- A reconciliação no Inbox agora permite associar a conversa entrante a lead existente e completar dados do contato, inclusive quando a Meta não fornece telefone. Próxima fatia: completar operação de campanha (pausar/concluir e visibilidade por envio) e criar reconciliação manual para resultados de transporte ambíguos. Áudio de saída e handoff automatizado por oportunidade seguem como melhorias posteriores.

## Deploy on-prem via Argo CD — retomada em 17/11/2026

- Infraestrutura confirmada pelo usuário: servidor on-premise; não há recursos AWS neste ambiente. Redis e banco devem seguir os padrões já existentes no cluster/projetos internos. Não provisionar AWS.
- Repositório principal `30sales`, branch `main`, está no commit `83ee4ee3c95ff628b59bb6dafaa66aedb4d7c9d8` (`fix(config): allow optional mail and media`), sem alterações rastreadas pendentes. O frontend e o backend são imagens/deployments separados; a aplicação Argo do backend é `sales-back` e a URL pública é `https://sales.3035service.com`.
- Build de produção do backend concluído com sucesso no GitHub Actions run `44091424517`; imagem implantada `ghcr.io/3035tech/30sales-back:main`, digest `fe23aba72e89d58802921fa6cf1e25052a71b3a16844573b2cf26d2bf3def102`.
- GitOps irmão `../gitops`, branch `main`, commit mais recente `d3eec671e8b0615312efe920a0dffe036d20b342` (`fix(sales): probe backend health endpoint`), sincronizado com sucesso no Argo CD. O diretório GitOps ainda contém `docs/` não rastreado; preservá-lo e não descartá-lo.
- Configuração do backend foi corrigida em fatias: provisionamento de secrets via External Secrets, SecretStore Kubernetes apontando para o SecretStore remoto com CA do `kube-root-ca.crt`, e probes configurados para o endpoint real `/api/v1/health` (o endpoint `/health` anterior retornava 404).
- Estado observado no Argo após sync de `d3eec67`: aplicação `sales-back` Healthy/Synced, Deployment `sales30-back` na revisão 7 e pod novo Running 1/1. O pod anterior estava terminando com a probe antiga. Verificação pública em `https://sales.3035service.com/api/v1/health` retornou `{ "status": "ok", "service": "30sales-back" }`.
- Próximo passo após reiniciar o notebook: abrir o Chrome e verificar novamente `sales-back` Healthy/Synced e o pod atual 1/1; conferir também a tela de login/frontend em `https://sales.3035service.com`. Se a API responder 502 ou houver erro de inicialização, inspecionar Logs do pod atual no Argo. Não rodar testes/build local por preferência persistente.
- Limitações conhecidas: SMTP e bucket de mídia/S3 estão opcionais para permitir o boot, mas continuam sem configuração funcional no ambiente; não presumir AWS. Migrations Drizzle pendentes não foram aplicadas; avaliar o estado/schema do banco antes de validar operações de domínio. Nenhuma mensagem real foi enviada.

## Atendimento por canal — continuidade em 18/11/2026

- Conversas criadas por campanhas em canal outbound iniciam com automação pausada; respostas recebidas reabrem o Inbox e notificam responsável/lead ou membros elegíveis. Assumir a conversa habilita resposta humana a qualquer hora. Canal hybrid preserva a automação inbound configurada.
- Atualização parcial de canal agora valida a política efetiva dentro da transação: se o canal aceita automação inbound/hybrid e o modo é `business_hours`/`after_hours`, exige pelo menos uma janela salva. Evita modo de agenda ativado com horários vazios, que seriam interpretados como 24 horas.
- Backlog atualizado. `git diff --check` passou; não executei build/testes, não apliquei migrations nem fiz commit/deploy. Próximo passo: seguir fechando a operação inbound/outbound e validar as transições de política por canal sem tocar no ambiente de produção.
- O campo de telefone do cadastro e os demais `PhoneField` usam `libphonenumber-js` (`AsYouType`/metadata min) para formatar números internacionais durante a digitação e preservar o cursor; a API continua recebendo E.164 (`+` e dígitos). Dependência adicionada com versão fixada em `1.13.16`; ainda sem build/teste ou publicação.

## Fechamento de versão — retomada em 18/11/2026

- Criada `docs/sofia_produto/10_checklist_fechamento_versao.md` para consolidar gates de escopo, isolamento/contratos, fluxos inbound/outbound, Evolution, migrations, configuração operacional e publicação. Status continua não pronto: alterações locais sem commit, migration `0056` sem aplicação e sem build/CI/runtime verificados nesta retomada.
- Revisão estática confirmou sino/toast de notificações no shell, consulta a cada 30 segundos e abertura de contexto. Encontrada lacuna: mensagens inbound sem responsável eram encaminhadas ao fallback de equipe apenas em canal outbound. Corrigido o fallback para qualquer modo, limitado à organização, papéis elegíveis e chave idempotente por destinatário/mensagem.
- Não executados build, testes ou validação visual; portanto a mudança de notificação ainda precisa de prova automatizada/manual antes do release. Próxima etapa: revisar diff restante por fronteiras de tenant/validação e decidir escopo; depois, mediante pedido explícito, rodar gates de build/teste e validar UI. Não aplicar migration, commitar, publicar ou enviar mensagens nesta etapa.

### Continuação do fechamento — CI de `b162c70` (18/11/2026)

- GitHub Actions do commit `b162c70` falharam nos dois builds: apóstrofo ASCII em `channels.policyDescription` quebrava o parse do catálogo inglês; `campaigns.service.ts` usava `CampaignStatusChangeRepositoryDto` sem importá-lo. Correções publicadas no commit `559ac4b` em `main`; frontend run `44275539479` e backend run `44275544814` concluíram com sucesso e publicaram as imagens.
- A configuração do webhook Evolution passou a incluir `MESSAGES_EDITED`, `SEND_MESSAGE_UPDATE` e `NEW_TOKEN`; o receiver já registra eventos desconhecidos/conhecidos sem handler em ledger redigido. Suporte/entrega na versão Evolution do ambiente ainda precisa ser confirmado.
- `git diff --check` passou. Build/testes locais não foram executados; a CI de produção comprovou a compilação e publicação. Migration `0056` continua não aplicada; sem deploy ou teste real de WhatsApp nesta etapa.
- Commit `c65f476` ampliou o alerta de falha de entrega: owner ainda membro recebe o alerta; sem owner válido, o fallback tenant-scoped avisa papéis de atendimento, com idempotência por mensagem/destinatário. Backend CI run `44277191439` passou e publicou a imagem.
- Commit `e299604` alinhou o backlog ao comportamento atual. `main` está limpa e atualizada em `origin/main`; imagens frontend/backend publicadas. Próximos gates continuam migration `0056`, configuração operacional e validação ponta a ponta do número de teste; deploy/Argo não executados.

### Validação consistente dos formulários — 18/11/2026

- Regra permanente registrada em `AGENTS.md`: erros de obrigatoriedade aparecem após a primeira tentativa de envio; erros de formato/faixa aparecem após interação/blur; corrigir limpa o erro; mensagem fica fora do input, ligada por `aria-describedby`, sem deslocamentos inesperados.
- Controles compartilhados de texto, telefone, textarea, select, número, moeda e calendário seguem a regra e bloqueiam o popup nativo em favor de mensagens inline acessíveis. Cadastro de canais marca campos obrigatórios com asterisco discreto.
- `git diff --check` passou; build/testes locais não foram executados conforme preferência. Commit `9b9af75` enviado para `main`; GitHub Actions frontend run `44281128471` passou e publicou a imagem. Sem sync do Argo.

### Reconciliação manual de campanhas — implementação local (18/11/2026)

- Adicionada à tela de campanhas uma lista paginada de envios outbound que terminaram em revisão manual, com campanha, lead/contato, telefone e estado da mensagem.
- Owner/admin/manager com acesso a integrações pode confirmar um envio como aceito após conferir o WhatsApp/provedor. A operação exige mensagem local existente, escopo de tenant, transação e auditoria; atualiza estado da mensagem, lead e conclusão da campanha quando apropriado.
- A confirmação nunca reenvia a mensagem. Itens sem mensagem correspondente permanecem visíveis, mas sem ação de confirmação. Nenhuma migration é necessária.
- `git diff --check` passou. Build/testes não foram executados conforme preferência persistente. Revisar o diff e validar os dois builds na GitHub Actions após commit; não houve publicação/sync do Argo nesta etapa.
- Ajuste de interface: a lista agora distingue carregamento, vazio e erro, e desativa atualização/paginação enquanto a consulta está em andamento. `git diff --check` pendente para esta revisão; sem build/testes locais por preferência persistente.


### Desempenho de campanha por número — implementação local (18/11/2026)

- Endpoint tenant-scoped `GET /api/v1/campaign-drafts/:id/performance` agrega cada canal em fila, aceitas, entregues/lidas, respostas posteriores do contato e envios que precisam de revisão. A busca confirma a campanha dentro da organização e usa outbox/mensagem/conversa já existentes; sem alteração de schema.
- Tela de campanhas tem ação para abrir o resumo por número, com estados de carregamento e erro, localizado em pt-BR/en. Resposta significa mensagem inbound na mesma conversa após a primeira abordagem; a métrica não representa conversão nem resposta atribuída a outras mensagens da campanha.
- Backlog atualizado. `git diff --check` passou; sem build/teste local, migration, commit, push ou deploy. Próximo: expor o número atribuído em cada lead/conversa e avançar métricas de atendimento/conversão.


### Campanhas: atribuição do número por lead (trabalho local, 18/11/2026)

- Eventos de campanha passam a guardar snapshot do nome/telefone do número atribuído além do `channelId`; campanhas anteriores usam os dados atuais do canal como fallback. Novo endpoint paginado tenant-scoped lista lead/contato, número atribuído, estado de outbox, estado de entrega e resposta posterior. A tela de desempenho carrega resumo e lista em paralelo e pagina os leads.
- Build frontend inicialmente falhou em `App.tsx`: `Object.fromEntries` não satisfez `Record<Page, string>`. Substituído por mapas tipados explícitos, sem cast; `npm run build` do front passou após a correção (Vite avisou que o bundle principal excede 500 kB). As mudanças mais novas ainda não foram compiladas.
- Discussão de produto registrada: cada linha de negócio terá pipeline/etapas, equipe SDR, agente com prompt/contexto, canais, horários e campanhas próprios. Usuários ficam alocados a uma ou mais linhas; SDR vê somente as linhas atribuídas. A empresa pode abrir cada linha ou consultar performance/dados consolidados com permissão de gestão. Separar linhas operacionais dos módulos SaaS licenciados; tenant permanece a empresa.
- Sem migration, commit, push ou deploy nesta continuação; próximo: revisar tipos/consulta, rodar builds front/back após essa fatia e retomar plano de dados para linhas de negócio.

### Cadastro central da Evolution (trabalho local, 18/11/2026)

- Super admins podem cadastrar uma configuração global da Evolution em Administração da plataforma: nome, URL e chave da API. A chave é criptografada com `CHANNEL_CREDENTIALS_ENCRYPTION_KEY`, nunca é devolvida pela API; o registro guarda ator e data da última alteração.
- Novos canais e canais reconfigurados podem usar a credencial global; cada canal mantém seu próprio segredo de webhook. O resolver preserva credenciais legadas já armazenadas até o canal ser reconfigurado. A URL/chave central é consultada no backend, sem exposição ao browser.
- Migration Drizzle `0063_sparkling_tempest.sql` gerada e ainda não aplicada. `npm run build` passou no backend e frontend; `git diff --check` passou. Não houve testes, commit, push ou deploy.
- Próximo: revisar UX de configuração no Chrome e, após aplicar a migration no ambiente apropriado, validar cadastro e conexão de um número de teste.
- Revisão de UX concluída em código: aba agora se chama “Integração”, o painel explica o escopo global e a separação do segredo de webhook, exibe o estado configurado e diferencia falha de leitura de falha ao salvar. A chave tem orientação de segurança e continua oculta após salvar; status e sucesso são anunciados acessivelmente.
- `npm run build` do frontend passou; Vite mantém aviso de bundle principal acima de 500 kB. `git diff --check` passou. Build backend já havia passado na rodada anterior, sem mudanças backend nesta revisão. Próximo: revisão visual no Chrome quando solicitado/disponível e validação de conexão após migration; não aplicar migration em produção aqui.
- Auditoria de consumidores encontrou e corrigiu uma exceção: o worker de anexos ainda tentava ler URL/chave nas credenciais do próprio canal. Agora resolve credenciais via serviço compartilhado (inclusive Evolution central), mantendo a descriptografia do payload de mídia vinculada ao canal/tenant. `npm run build` do backend passou após o ajuste; nenhum teste automatizado executado.
- Fluxo de cadastro reforçado: API valida existência e descriptografia da configuração global antes de criar canal Evolution, evitando registro incompleto. O frontend traduz os códigos de configuração ausente/inválida em orientação para o super admin, em pt-BR e en. Builds de front e back passaram; aviso do Vite sobre bundle >500 kB permanece. `git diff --check` passou.
- Validação de nome da instância Evolution alinhada entre formulário e API: exige início alfanumérico e permite apenas letras, números e hífen. O formato inválido deixa de gerar um canal que falharia somente ao solicitar o QR. Builds front/back e `git diff --check` passaram; nenhum teste automatizado executado.
- Mensagem de configuração central distingue erro de criptografia ausente/inválida de erro de URL/salvamento, orientando chamar a equipe técnica para configurar a variável de ambiente sem expor valores secretos. Build frontend e `git diff --check` passaram; aviso de bundle grande permanece.
- Painel do super admin ganhou ação “Testar conexão salva”: endpoint protegido por super admin descriptografa o segredo somente no backend e reutiliza o adapter de descoberta Evolution. A checagem é somente leitura; devolve confirmação, total de instâncias e horário, sem retornar nomes ou segredo. Só testa quando a URL corresponde à configuração salva e não há chave digitada ainda não salva. Erros de configuração, criptografia e indisponibilidade têm estados separados/localizados. Build front/back e `git diff --check` passaram; Vite mantém aviso de bundle >500 kB.
- O resultado do teste agora inclui horário localizado e o painel explicita que a checagem é somente leitura e não cria/pareia números. Build frontend e `git diff --check` passaram; aviso de bundle >500 kB permanece.
- Diagnóstico do teste diferencia rejeição de chave/permissão (HTTP 401/403) e endpoint ausente (HTTP 404), sem exibir payloads do provider. A tela orienta revisar credencial/permissões ou URL conforme o status; builds front/back e `git diff --check` passaram.
- Se a leitura do cadastro da Evolution falhar, o formulário agora fica bloqueado até a recuperação e oferece nova tentativa no próprio painel; isso evita salvar por cima de dados ainda não carregados. Build frontend e `git diff --check` passaram; aviso de bundle >500 kB permanece.
- O teste da conexão agora informa quando a URL resolve para endereço privado/reservado bloqueado pelo guard SSRF; orientação localizada pede o endereço público. Builds front/back e `git diff --check` passaram; alerta de bundle >500 kB permanece.
- A configuração global da Evolution agora grava alterações em `platform_audit_events` na mesma transação, sem incluir a API key; consulta protegida para super admins foi conectada à tela de Integração e mostra autor, data e valores não secretos anteriores/novos. Migration gerada `0064_late_eddie_brock.sql`, ainda não aplicada. Próximo: validar visualmente após a migration em ambiente apropriado e seguir revisando fechamento técnico. Sem commit, push ou deploy.
- Estados de carregamento/falha do histórico de integração corrigidos: não exibe vazio antes da resposta e oferece nova tentativa localizada. Revisão do caminho confirma que credencial global só é carregada no backend e é combinada com segredo de webhook do canal; compatibilidade com canais legados preservada. Builds backend/frontend e `git diff --check` passam; Vite continua alertando bundle principal >500 kB.
- Bundle frontend dividido por telas e por domínio da API; componente de telefone isolado para evitar baixar `libphonenumber-js` em telas que não o usam. Entrada principal caiu de ~1,21 MB para ~438 kB e o aviso de chunk >500 kB desapareceu; módulos de tela e APIs são carregados sob demanda. Build frontend passou.
- Inbox realtime: o `LISTEN` no PostgreSQL não recebia queries quando o Inbox estava ocioso e o servidor encerrava a sessão após idle-session timeout. O serviço agora envia `SELECT 1` pela mesma conexão a cada minuto e trata `error`/`end` ou falha no ping com limpeza do timer e reconexão. `npm run build` do backend e `git diff --check` passaram; não executados testes, sem commit/push/deploy.
- Linhas de negócio no pipeline: managers seguem vendo dados consolidados; demais usuários só recebem pipelines/board/lista/paginação/resumo das linhas associadas. Etapas, transição, histórico, contexto de conversa e atividades agora verificam a linha da oportunidade no backend, com `not found` para acesso fora do escopo. Build front e back passaram; `git diff --check` passou. Ainda falta gate automatizado cross-line e propagar o escopo a leads, Inbox, tarefas, handoffs, canais, campanhas, workers e relatórios. Sem teste automatizado, migration, commit, push ou deploy nesta fatia.
- Linhas comerciais e WhatsApp: `messaging_channels.business_line_id` foi adicionado por migration Drizzle gerada `0065_clever_rocket_raccoon.sql` (não aplicada). O backfill tipado após migrations associa canais existentes à linha padrão; o cadastro exige linha ativa do tenant e verifica membership no backend, permitindo visão consolidada a papéis de gestão. A lista mostra a linha vinculada; Evolution representa a integração provedora e cada telefone/instância continua um canal individual. Conversas herdam a linha pela relação com canal, sem duplicar campo nesta etapa; a associação não pode ser movida para evitar reclassificar histórico. Foi exposto `isDefault` na listagem de linhas para selecionar a linha padrão no cadastro de canal. Backend e frontend builds passaram depois de corrigir o loop de backfill e a seleção da instância Evolution; Vite não mostrou erro. Revisar `git diff --check` após os últimos ajustes. Sem testes, aplicação da migration, commit, push ou deploy.
- Inbox por linha (continuação local, 18/11/2026): conversas da listagem incluem `businessLineId/name` derivados do canal e podem ser filtradas pela linha. Usuários sem permissão de gestão veem conversas das linhas ativas em que são membros; mensagens/leitura e comandos diretos revalidam associação à linha no backend. Atribuição só aceita pessoas membros da linha da conversa. Eventos realtime são enviados apenas a membros autorizados da linha, com membership reconsultado em cada evento. Mantida a regra existente de ownership para responder, alterar status, notas e tags. Frontend oferece seletor de linha, filtra os números de acordo e mostra a linha na conversa; strings pt-BR/en adicionadas. Builds de frontend e backend passaram; `git diff --check` passou. Sem testes, aplicação da migration, commit, push ou deploy. Ainda falta revisar workers e demais domínios (leads, tarefas, handoffs, campanhas e relatórios); autorização direta foi verificada antes das transações e pode ser consolidada atomicamente em trabalho posterior.
- Leads por linha comercial (implementação local, 18/11/2026): migration Drizzle gerada `0067_daffy_zuras.sql` adiciona `leads.business_line_id`, FK composta tenant-aware e índice organização/linha/status. O backfill runtime inclui organizações com leads legados sem linha e os associa à linha padrão; é idempotente e executa após aplicar migrations. Novos leads manuais e importados são criados na linha padrão ativa. Leituras e mutações de leads, contatos, preview SDR e readiness usam membership da linha junto às regras atuais de ownership; canais listados na prévia SDR também ficam limitados às linhas do usuário. Listagem/conclusão de tarefas verifica a linha do lead, além da atribuição da tarefa. Usuários sem membership não veem nem alteram registros; gestão mantém visão consolidada. Migration ainda não aplicada; coluna nullable durante a janela expand/backfill e registros nulos são ocultos para não gestores. `git diff --check` passou; builds/testes não executados por preferência persistente. Próxima fatia: permitir selecionar/filtrar linha na operação de Leads, respeitando membership na criação e importação, e alinhar canais/assistente SDR por linha.

### Implementação do portfólio por linhas — continuação local (19/11/2026)

- A tela de Administração de linhas agora permite editar nome/slug/descrição, atribuir equipe e ativar/pausar/arquivar. Transições são auditadas; linha arquivada é terminal; para pausar/arquivar a linha padrão, outra linha ativa assume o padrão; a API preserva ao menos uma linha ativa. Criar a primeira linha da empresa a torna padrão e serializa criações concorrentes pela linha da organização.
- O seletor global persiste `businessLineId` na URL e preserva o contexto ao navegar. Pipeline, Inbox, Leads, contas, canais, relatórios, Assistente e importação usam esse contexto; notificações de itens individuais limpam o filtro para abrir recursos de outra linha sem ocultá-los.
- O recorte também foi conectado no backend e nos contratos paginados de tarefas, handoffs, oportunidades e eventos da fila do closer. A tela Hoje e a fila agregam apenas registros da linha escolhida. Opções de leads para criar tarefas/handoffs e reconciliar conversa seguem a linha alvo.
- Pausa de linha bloqueia resposta manual no Inbox, envio do assistente e início/continuação de campanhas; campanhas pendentes são adiadas enquanto a linha estiver pausada. Histórico e eventos inbound continuam preservados.
- Sem alteração/aplicação de migrations nesta continuação, sem AWS, commit, push ou deploy. `git diff --check` passou. Builds, testes e validação visual não foram executados. Próxima etapa para fechamento: gate explicitamente autorizado de compilação/testes, revisão das queries cross-line e validação visual/operacional após migrations em ambiente apropriado.

### Relatório de latência de IA — correção de agregação (19/11/2026)

- A média diária do gráfico ponderava a média de cada grupo (operação/status) por todas as execuções, embora `latency_ms` seja nullable. Incluído `latencySampleCount` no DTO/API usando `count(latency_ms)`; o frontend agora pondera apenas amostras efetivamente registradas. Sem migration.
- Builds de backend (`npm run build`) e frontend (`npm run build`) passaram; `git diff --check` passou. Bundle principal continua com aviso de Vite acima de 500 kB. Sem testes automatizados, AWS, commit, push ou deploy nesta fatia.
- Testes de `ReportsService` ampliados para cobrir usuário sem linhas ativas, consolidação para gestor, linha selecionada inativa e bloqueio de papel sem permissão. Suite direcionada passou (6 testes); build backend passou novamente.

### Exceções inbound por número — feriados e períodos especiais (19/11/2026)

- Canais inbound/híbridos podem receber exceções por intervalo de datas, de até 31 dias, para habilitar a assistente o dia todo, em uma janela diária ou desativá-la. Cada data do período vira um registro removível individualmente; salvar o intervalo e a auditoria acontece em transação única.
- A exceção usa a data local no fuso do canal, substitui a agenda semanal e é consultada novamente antes do envio automático. A agenda outbound continua limitando apenas a primeira abordagem de campanha; respostas recebidas não são bloqueadas por essa janela.
- API tenant-scoped e validação de intervalo/janela; interface localizada pt-BR/en para configurar datas inicial/final. Migration `0068_tiny_mindworm.sql` gerada, ainda não aplicada.
- Builds de frontend/backend, 8 testes direcionados e `drizzle-kit check` passaram; `git diff --check` passou. Migration não aplicada. Sem AWS, commit, push ou deploy.

### Correção da listagem de canais no PostgreSQL (19/11/2026)

- Logs de produção mostraram `relation "quota_messages" does not exist` em `ChannelsRepository.list`. A consulta interpolava objetos Drizzle `alias()` dentro de SQL cru; isso emitia os nomes dos aliases no `FROM` sem declarar as tabelas físicas. Refatorada como subconsulta Drizzle tipada, que gera `FROM "messages" "quota_messages"` e `JOIN "conversations" "quota_conversations"`, preservando filtros por tenant, canal, envio, falha e data local.
- Build backend passou; 8 testes direcionados passaram; SQL gerado foi inspecionado com `drizzle.mock()` e confirmou as tabelas e aliases corretos; `git diff --check` passou. Sem AWS, commit, push ou deploy.
- O log também informa que `AssistantRuntimeWorker` fica desabilitado sem `ANTHROPIC_API_KEY`; isso depende de configurar o segredo do runtime e não foi alterado.

### Reserva de envio no Inbox — 21/11/2026

- `prepareMessageSend` revalida membership da organização e acesso à linha dentro da transação de reserva. Lock compartilhado na linha serializa a reserva com `setMembers`, que usa lock exclusivo; membership organizacional também fica bloqueada contra remoção concorrente. Remoção concluída antes da reserva resulta em `not_found`.
- A revisão manual de campanha oferece confirmar envio ou confirmar que não foi enviado e recolocar na fila. A segunda ação exige confirmação no frontend, é auditada, atualiza a data de reserva no fuso do número atribuído e bloqueia status já aceitos/entregues/lidos ou conversa com resposta inbound. Worker reutiliza a conversa e a mensagem idempotentes em reenvio confirmado.
- Mudanças locais ainda não compiladas/testadas após essa última alteração. Permanecem as alterações da fila de campanhas e migration `0071`; não commitado, pushed ou aplicado.

### Quota compartilhada entre Inbox e campanhas — 21/11/2026

- Revisão estática confirmou que os dois fluxos bloqueiam a mesma linha de `messaging_channels` antes de contar mensagens outbound do dia local e inserir/reservar a mensagem como `requested` na mesma transação. Isso serializa envios concorrentes do Inbox e do worker de campanha e faz a reserva do outro fluxo entrar na contagem. Mensagens `failed` são excluídas nos dois cálculos; `requested`, `unknown`, `accepted`, `delivered` e `read` contam.
- Nenhuma mudança de código ou migration foi necessária nesta revisão; não foi feito teste de concorrência automatizado nem executado build.
- Próxima lacuna de produto dentro do ciclo outbound: completar a leitura de resultado após a resposta do lead, conectando campanha, conversa, oportunidade e ação do responsável; o painel atual mede resposta, mas não fecha atribuição de atendimento/conversão.

### Contexto comercial no desempenho da campanha — 21/11/2026

- A lista paginada de leads da campanha agora inclui a etapa atual da oportunidade ligada à conversa criada pelo envio, incluindo o nome da etapa personalizada. Isso ajuda a equipe a acompanhar a resposta no contexto comercial sem contar uma oportunidade preexistente como conversão causada pela campanha.
- A consulta limita oportunidades e etapas à mesma organização; o acesso continua filtrado pela linha da campanha e pelo acesso de lead já existente. API e UI têm contratos localizados pt-BR/en. Sem migration.
- Builds e testes não foram executados conforme a preferência persistente; `git diff --check` passou.
- Respostas à campanha já geram notificação no webhook para owner da conversa, responsável do lead ou owner da oportunidade; se não houver destinatário elegível, a notificação é distribuída aos membros de atendimento/gestão autorizados na linha. O painel de desempenho por lead agora mostra “Abrir conversa no Inbox” quando houve resposta e existe conversa vinculada. A navegação abre pelo ID da conversa e limpa o filtro global de linha, deixando a API aplicar os acessos reais do usuário.
- O Inbox continua sendo o lugar para assumir/atribuir a conversa e responder; o atalho do relatório não altera ownership. Métricas de atendimento e conversão atribuída seguem pendentes.
- Builds e testes não foram executados conforme a preferência persistente; `git diff --check` ainda será feito ao fechar esta fatia.

### Rascunho de resposta com IA no handoff — 21/11/2026

- Inbox agora oferece “Sugerir resposta com IA” para o responsável da conversa em modo humano, após uma nova mensagem inbound e enquanto a conversa está ativa. A API revalida tenant, acesso à linha, owner, modo e status antes de carregar o perfil da linha e histórico recente.
- A sugestão é inserida no composer para edição; não envia mensagem nem altera o handoff. Falha de geração permanece no composer. Geração registra evento de auditoria sem armazenar conteúdo do lead ou do rascunho.
- Sem build/testes conforme preferência persistente. `git diff --check` passou. A fila consolidada de respostas pendentes de campanhas ainda precisa ser ligada à API e à tela; o repository tem somente a consulta inicial.

### Resultado de campanhas outbound — 22/11/2026

- Desempenho por número separa na fila/em envio, enviados confirmados, entregues/lidas, respostas, reuniões registradas, oportunidades novas e ganhos. A resposta conta lead com inbound posterior ao outbound confirmado. Reuniões contam atividade CRM do tipo `meeting` depois da abordagem, ligada à oportunidade do lead; oportunidade nova e ganho só entram se a oportunidade foi criada depois da mensagem outbound confirmada. Oportunidades anteriores seguem visíveis como contexto de etapa, mas são excluídas das contagens de nova oportunidade/ganho; reunião posterior numa oportunidade existente ainda é contabilizada. É atribuição temporal operacional, não inferência causal.
- O relatório individual por lead mostra as mesmas marcações e o estado atual da oportunidade, com indicação quando ela já existia. Sem migration.
- `git diff --check` passou. Build/testes não executados conforme preferência persistente. A consulta da fila consolidada de respostas de campanha continua sem endpoint e sem tela.

### Polimento do relatório de campanha — 22/11/2026

- Resumo por canal agora agrupa os números como fluxo operacional e resultados comerciais; o detalhe por contato separa entrega, resposta, reunião, oportunidade e ganho. Oportunidade anterior tem aviso próprio, e o critério de atribuição temporal fica visível no painel.
- Loading, erro com retentativa e vazio usam os estados compartilhados. Contagens usam o locale ativo e a grade se adapta a telas menores. `git diff --check` passou; build/testes não executados conforme preferência persistente.

### Qualificação e identidade de contatos — 22/11/2026

- Leads agora têm fatos de qualificação append-only com estado, origem, evidência, confiança, mensagem-fonte opcional, autor e data. API paginada e auditada e ficha de contatos para leitura/registro foram adicionadas. Migration `0072` cria tabela; `0073` aplica constraints; ambas geradas e não aplicadas.
- `account_people` formaliza relação tenant-scoped conta–pessoa, mantendo `lead_contacts` para cargo, interesse e contexto específico do lead. Criação de lead/contato grava o vínculo na transação. No modal de contatos do lead, usuários podem consultar contatos da mesma conta (paginado) e vincular uma pessoa existente. A API deriva a conta do lead acessível, restringe candidatos a relações com leads acessíveis na mesma organização/linha e audita o vínculo na mesma transação. Ao adicionar contato novo, correspondência única por email ou telefone + nome reutiliza a pessoa; ambiguidade interrompe sem mutação. Migration `0074` gerada e não aplicada. Não há backfill em massa nem ação de desvincular; relações antigas continuam reconhecidas via `leads`/`lead_contacts`.
- Strings de estado/resultado e limites usados nas novas comparações estão em enums/constantes. Atualizada documentação do modelo/backlog. `git diff --check` passou; builds/testes não executados conforme preferência persistente. Sem commit, push, migration aplicada ou deploy.
- Avaliação da captura: o runtime já persiste `confirmedFacts`/`unknowns` como texto livre por conversa/handoff, sem chave estruturada e sem citação por fato. Decisão registrada: não promovê-los automaticamente a fatos oficiais. Próximo fluxo deve apresentar sugestões com trecho literal e mensagem fonte, exigir aceite humano e gravar fato append-only; importações precisam de mapeamento explícito e prévia. Critérios documentados no backlog; nenhuma automação foi adicionada neste slice.
- Avaliação do backfill: não é pré-requisito, pois leituras atuais reconhecem relações históricas por `leads`/`lead_contacts` e novas gravações já criam `account_people`. Só considerar após necessidade observável; começar por relatório dry-run de arestas explícitas, sem dedupe por dados de contato. A tabela exige autoria de usuário, então qualquer carga de sistema deve definir proveniência sem atribuir autoria fictícia. Critérios e rollback por lote documentados no modelo de dados; nenhuma escrita em massa foi criada.
- Contatos da conta: tela de Contas lista pessoas relacionadas a leads acessíveis na linha selecionada, paginadas e tenant-scoped. Desvincular grava tombstone `revoked` com ator/data e audit event; contatos, conversas e contexto dos leads permanecem intactos. A lista permite reativar explicitamente o vínculo; a busca de contatos dentro do lead respeita tombstones. Migration `0075` gerada, não aplicada. `git diff --check` passou; builds/testes não executados conforme preferência persistente. Sem commit, push ou deploy.
- Captura assistida de qualificação em conversas implementada: `POST /api/v1/leads/{id}/qualification-suggestions` usa o perfil inbound do canal (fallback por linha/organização), limita mensagens e contexto por tamanho, e propõe fatos estruturados com citação literal. A API valida mensagem inbound, conta, contato, tenant e linha; o modal do lead mostra as sugestões e só grava no aceite humano pelo endpoint append-only existente. Geração auditada com IDs-fonte, modelo, quantidade, tokens, latência e custo estimado, sem conteúdo da conversa. Sugestões não aceitas permanecem transitórias.
- O mapeamento CSV de fatos, escrita de fatos em leads importados e limite de payload citado na anotação anterior foram removidos em 23/11 por estarem fora do escopo desta versão. A importação não altera fatos de qualificação; backfill de `account_people` segue adiado.
- Próxima fatia de paridade, sem foco em importação: o Inbox agora oferece consulta privada à Sofia no atendimento humano, com modos de resumo da conversa e pergunta livre sobre o lead. A resposta inclui informações confirmadas, lacunas e próxima ação; é auditada, fica na tela interna e não é enviada ao contato. Reutiliza o contexto/perfil de assistente da linha e valida tenant, membership, owner e modo ativo no backend. O rascunho de resposta a objeções já existia e segue separado. `git diff --check` passou; build/testes não executados. Integração de agenda continua pendente da definição do provedor e dos fluxos legados aprovados.
- Esta fatia não foi compilada nem testada; validar posteriormente com o gate autorizado. `git diff --check` passou. Sem commit, push, migration aplicada ou deploy.
- Regra de implementação reforçada: comparações de estados/valores usam enums ou constantes nomeadas, sem literais string/numéricos nos comparadores. A consulta de contatos de conta reutiliza a constante de estado ativo da linha e constantes para auditoria.

### Fechamento de paridade funcional com a Sofia — 22/11/2026

- Definido em [`sofia_produto/12_fechamento_paridade_sofia.md`](sofia_produto/12_fechamento_paridade_sofia.md) o critério de versão para substituir a operação apoiada por n8n, Chatwoot e Twenty: paridade de resultados e exceções, com 30Sales como dono do CRM/Inbox/automação; n8n como fonte de requisitos a portar/aposentar; Chatwoot e Twenty como fontes de migração; Evolution/Cloud como transporte.
- Matriz registra cobertura presente, lacunas e evidência para CRM Twenty, histórico Chatwoot, workflows n8n, outbound, qualificação/handoff, agenda e operação de falhas. Aceite exige reconciliação de dados, cobertura de todos os workflows ativos, canary e plano de rollback.
- A busca no checkout atual não encontrou exports de workflow n8n. A/G, B/F/D/H e C aparecem nos documentos, mas não detalham o bastante para afirmar paridade. Obter export aprovado e snapshot read-only de fontes antes de declarar cobertura ou executar uma migração real.
- A rota de resolução humana de candidatos descrita na anotação anterior foi removida em 23/11; a reconciliação permanece somente prévia nesta versão. Importação de entidades/histórico, resolução operacional e adapters reais seguem pendentes.
- `git diff --check` executado para esta atualização. Nenhum build/teste, migration, commit ou push realizado.
# Fila de respostas de campanhas — 22/11/2026

- A consulta tenant-scoped que já existia no repository agora tem endpoint paginado e aba “Respostas pendentes de campanhas” na operação de campanhas. Mostra conta/contato, campanha, número, prévia da última resposta, responsável, tarefa em aberto e horário; permite abrir a conversa no Inbox e atualizar a fila. Falhas permitem retentativa. A lista só considera conversas abertas/pendentes com resposta inbound sem outbound posterior, e usa o membership de linha existente para limitar acesso.
- Importação de leads ficou fora deste slice. `git diff --check` passou; build/testes não executados. Próximo gate de fechamento continua sendo obter workflows n8n aprovados para demonstrar paridade e concluir definição da integração de agenda.

### Consumo de IA para super admin — 23/11/2026

- Console de plataforma ganhou a aba “Uso de IA”, exclusiva para super admin, com filtro de período, custo estimado, tokens de entrada/saída, execuções sem preço conhecido e agrupamento por empresa/operação/modelo. API limita o intervalo a um ano e agrega `assistant_runs` e eventos auditados de rascunho, consulta e qualificação; não expõe conteúdo de conversa.
- Execuções manuais novas registram versão de preço junto da estimativa. O histórico anterior à instrumentação é indicado como sem custo conhecido. Interface pt-BR/en, paginação e retentativa integradas ao client centralizado.
- Polish: validação local do intervalo, identificação dos valores da lista, custo com até dez casas decimais, última atualização e layout responsivo.
- Builds front/back e oxlint focado no painel passaram; testes unitários (8 suítes/30 testes) e `drizzle-kit check` passaram na validação anterior. O teste de integração PostgreSQL foi incluído, mas não executado nesta retomada: o servidor local e o Docker não estavam disponíveis. `git diff --check` será confirmado ao fechar.
- Alterações permanecem locais na branch `feature/lead-qualification-data`, sem commit, push, migration ou deploy. Próximo: revisão final do diff e decisão do usuário sobre commit/push; o push publica imagens, mas não faz rollout.
# Configuração de e-mail pelo SES — 25/11/2026

- O mailer transacional usa SES v2 (`us-west-2`) e remetente fixo `info@3035tech.com`.
- SES e S3 compartilham as credenciais AWS do backend. A política IAM foi atualizada para permitir `ses:SendEmail` somente com esse remetente; a simulação retornou `allowed`.
- O chart GitOps local referencia o Secret `30sales-aws-runtime` para `AWS_ACCESS_KEY_ID` e `AWS_SECRET_ACCESS_KEY`, removendo as variáveis SMTP antigas. O Secret foi criado no namespace `apps` do cluster de Dublin e validado via `kubectl describe` (somente nomes e tamanhos das chaves).
- A aplicação ainda não foi publicada/sincronizada com estas alterações; falta reconciliar e publicar o commit GitOps e o commit do backend. Não enviar valores das credenciais a logs, Git ou chat.


## Etiquetas Evolution no Inbox — 28/11/2026

- Webhooks `LABELS_ASSOCIATION` agora resolvem a etiqueta do canal Evolution e sincronizam associação/remoção à conversa direta correta, com escopo de organização e canal. Origem e estado ficam no vínculo: local, WhatsApp, ambas, aceito pela API, confirmado por evento ou falha.
- Ao adicionar etiqueta no Inbox, o backend procura uma etiqueta já existente na Evolution pelo nome e solicita associação; sem correspondência, mantém a etiqueta local. Ao remover etiqueta sincronizada, solicita remoção antes de apagar o vínculo local. A interface diferencia origem/estado e avisa que HTTP 200 da Evolution é somente aceite do pedido.
- Migration Drizzle aditiva `0100_empty_loners.sql` adiciona origem, ID externo e estado ao vínculo. Builds Nest e Vite passaram; `git diff --check` passou. Não houve teste automatizado, migration aplicada, commit, push ou deploy.
- Limite confirmado na API Evolution: há endpoints documentados para listar etiquetas e associá-las, mas não criação de novas definições de etiqueta; issues do repositório oficial registram respostas de sucesso sem propagação ao app e webhooks inconsistentes. Para criar uma etiqueta nova, criar primeiro no WhatsApp; a API pode aceitar a associação sem comprovar que o app a exibiu.
### Gerador de propostas — dados contratuais e logo por linha (06/12/2026)

- Perfil de proposta por linha ampliado com razão social, representante legal/CPF, CNPJ, inscrições estadual/municipal, endereço, e-mail, telefone e website. Somente gestão lê/edita; backend usa linha ligada à oportunidade, não aceita esses dados do browser na geração.
- Logo PNG/JPEG até 2 MiB validado por assinatura, salvo em S3 privado com chave única por upload, exposto somente por rota autenticada de gestão. Novas versões incorporam a marca e snapshot dos dados; PDFs anteriores não são sobrescritos.
- Placeholders de emissor disponibilizados ao editor, inclusive nome legal, representante, documentos, endereço, contato, registros e site. O PDF inclui logo e dados no cabeçalho.
- Migration Drizzle aditiva `0132_sleepy_angel.sql`; rollback é remoção das cinco colunas novas da migration (após confirmar que não há dados a preservar). Não aplicada em banco.
- Build Nest passou depois de corrigir retorno tipado do repository. Build Vite passou; segue aviso existente de chunk acima de 500 kB. Nenhum teste automatizado rodado. `git diff --check` executado.
- Continuação funcional pendente: editor administrativo de templates contratuais versionados, campos/blocos jurídicos reutilizáveis, e configuração de quais dados entram no corpo do contrato. IA para variantes segue sujeita a revisão humana. Branch/working tree ainda contém todas as mudanças anteriores do gerador; sem commit/push/deploy.

### Performance da Central do closer — 06/12/2026

- A Central do closer agora consulta um endpoint agregado com filtros de linha, tipo, busca, ordenação e paginação. A resposta traz a página visível, totais por categoria e estado parcial quando uma fonte falha. UI deixa de baixar listas completas de handoffs, oportunidades, eventos, tarefas e conversas para então filtrar no browser; busca tem debounce de 250 ms.
- Consultas de responsáveis e notificações SLA são independentes da página da fila: paginação, busca ou ordenação não as recarregam. Falha total e falha parcial das fontes têm estados separados na interface.
- O endpoint reaproveita serviços de domínio atuais; tenant, membership e permissões continuam validados por requisição. A agregação e contagem ainda consolidam candidatos em memória no backend. Oportunidades mantêm o limite preexistente de 2.000 registros por chamada de domínio; investigar consultas Drizzle agregadas/paginadas com `EXPLAIN ANALYZE` antes de aumentar esse limite ou afirmar escala sem medição.
- Builds de backend e frontend passaram; Vite ainda reporta bundle principal acima de 500 kB, enquanto o editor de propostas permanece em chunk lazy separado. `git diff --check` passou. Sem testes automatizados, commit, push ou deploy nesta fatia.

### Verificação de retorno no Inbox — 07/12/2026

- A lista do Inbox agora recebe `replyAssessmentPending` para o inbound atualmente aguardando resposta humana. Enquanto Anthropic avalia contexto completo, a interface mostra “Verificando retorno” em estilo neutro, sem aplicar alerta/atraso de SLA. Se a chave Anthropic não estiver configurada, permanece o comportamento de espera conservador.
- A avaliação trata anexos inbound sem transcrição como contexto incompleto e inclui um marcador na posição da mensagem, instruindo a IA a não inferir o conteúdo do arquivo. Assim, uma imagem, vídeo, documento, áudio ainda não transcrito ou outro anexo opaco não pode sustentar sozinha uma classificação `resolved`; a conversa continua esperando revisão/retorno.
- O estado pendente é neutro por até 120 segundos. Depois disso, `replyAssessmentDelayed` informa a demora e o Inbox volta a aplicar a prioridade normal do SLA, mantendo a conversa como aguardando até uma classificação resolvida segura.
- A fatia original foi commitada e enviada em `e9c9bb5`. O ajuste do limite de 120 segundos está local. Builds Nest e Vite passaram; Vite mantém aviso de chunk principal acima de 500 kB. `git diff --check` passou. Sem testes automatizados, migration ou deploy.
- Os logs de produção mostraram `RangeError` recorrente no polling das notificações de SLA. O timestamp SQL foi normalizado para `Date`, a avaliação agora isola erros por conversa para não interromper outros canais e registra diagnóstico técnico sem conteúdo de mensagens. Build Nest passou; causa exata depende da próxima mensagem de erro com detalhe no ambiente. Sem testes automatizados, commit, push ou deploy desta correção.
- A deduplicação de notificação SLA agora é por mensagem inbound que ainda aguarda retorno, então um alerta antigo não suprime o aviso de uma nova mensagem na mesma conversa. Build Nest passou após a inclusão dos diagnósticos detalhados.

### Organização compacta da fila do Inbox — 07/12/2026

- Os sete atalhos de visualização da fila foram consolidados em um seletor compacto de uma linha (“Fila”), liberando altura para a lista de conversas sem remover filtros ou alterar sua lógica.
- “Dados do lead” recebeu destaque azul suave; pausa e resolução mantêm as cores âmbar e verde aplicadas anteriormente.
- Build Vite/TypeScript passou; permanece o aviso preexistente de chunk principal acima de 500 kB. `git diff --check` passou. Sem testes automatizados ou deploy.
- Os horários em cada balão agora exibem apenas a hora; o separador continua identificando o dia, evitando repetição da data completa em cada mensagem. Build Vite/TypeScript passou; aviso de chunk principal acima de 500 kB permanece. Sem testes automatizados ou deploy.

### Valor total por etapa no quadro do Pipeline — 08/12/2026

- O resumo de oportunidades agrega no backend a soma dos valores por etapa e moeda, usando o mesmo escopo, visão e filtros do quadro. O cabeçalho de cada etapa mostra essa soma abaixo do nome e mantém a contagem atual.
- Moedas não são convertidas nem somadas entre si; oportunidades sem valor/moeda ficam fora da soma, com indicação quando a etapa tem cards mas nenhum valor registrado. Ganhos e perdas ficam visíveis na visão “Todas”; cores verde/vermelha distinguem os totais terminais.
- Builds frontend e backend passaram; `git diff --check` passou. O Vite mantém o aviso de chunk principal acima de 500 kB. Sem testes automatizados, migration ou deploy.
