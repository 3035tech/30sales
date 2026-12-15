# Agente SDR de primeiro contato e prospecção

Esta especificação fecha o comportamento esperado do agente que inicia conversas com novos leads, mede variações de abertura e encaminha respostas para a próxima ação correta. “Novo cliente” nesta jornada significa prospect/lead ainda não convertido em cliente.

## Estado atual do produto

- O perfil `first_contact` configura variações de abertura, janela, fuso, dias permitidos e limite diário. A campanha renderiza uma variação por lead e a fila/outbox registra seu índice.
- A atribuição é determinística por campanha e lead, equilibrada dentro de cada canal e repetível para a mesma lista. Sem variação no perfil, a campanha usa a abertura configurada nela.
- O relatório de campanha já compara leads atribuídos, enfileirados, processando, enviados, entregues e com resposta por variante. O detalhe permite inspecionar a mensagem atribuída.
- O fluxo de campanha já verifica elegibilidade, lead/contato, canal, tenant/linha, duplicidade, quota, horário e estado antes do envio. A verificação final ocorre novamente no worker.
- A interface do perfil ainda descreve o agente de primeiro contato como “somente template”. Portanto, as variações são testes da mensagem inicial, não geração livre de texto pela IA.
- O resultado `replied` significa que houve mensagem inbound depois do outbound atribuível. Não significa resposta humana, interesse, qualificação, aceite de reunião ou conversão.

## Resultado observável

Um gestor consegue preparar e revisar uma campanha de primeiro contato; o agente aborda leads elegíveis dentro das políticas e do limite configurado; cada lead tem uma variante identificável; respostas e opt-outs interrompem a cadência incompatível; respostas comerciais ou incertas chegam à fila humana com contexto; e a equipe compara resultados sem confundir envio, resposta e conversão.

## Fronteira do agente no piloto

### O agente pode

- Enviar somente a mensagem de abertura aprovada na campanha ou uma das até duas variações publicadas no perfil associado ao canal.
- Usar somente variáveis de template suportadas, preenchidas com dados do lead/conta vinculados à mesma organização e linha.
- Classificar uma resposta inbound em uma categoria operacional tipada e propor uma próxima ação dentro das regras abaixo.
- Preparar um resumo curto com evidências e link para a conversa para que a pessoa responsável assuma o atendimento.

### O agente não pode

- Inventar atributos, dores, resultados, preço, prazo, desconto, disponibilidade ou compromisso em nome da empresa.
- Criar ou alterar dados de lead/oportunidade como fatos confirmados com base em inferência. Fatos sugeridos precisam de evidência da mensagem e revisão humana.
- Iniciar outra cadência, repetir a abertura ou enviar follow-up por silêncio sem uma política de follow-up publicada e explicitamente aprovada.
- Marcar lead como convertido, oportunidade como ganha, reunião como confirmada ou mensagem como entregue sem a evidência correspondente.
- Contornar pausa, opt-out, ownership humano, limite de canal/campanha/perfil ou permissão do tenant.

## Jornada do lead

1. **Preparação:** BDR/gestor revisa público, linha, campanha, contatos, telefone, origem/base de contato, mensagem e variantes. A prévia mostra elegíveis e bloqueados com motivo e exemplos renderizados.
2. **Atribuição:** ao iniciar a campanha, o backend reserva os leads elegíveis e persiste a variante atribuída antes de publicar os jobs. Repetição do comando é idempotente.
3. **Envio:** imediatamente antes do efeito externo, o worker recarrega e revalida organização, linha, membership/ator, lead e pessoa, elegibilidade, opt-out, ownership, canal, campanha, horário/fuso, feriado, quota, conteúdo e chave idempotente.
4. **Confirmação:** sucesso do provider registra o resultado aceito e a mensagem. Entrega só aparece como confirmada por callback/evidência suportada. Falha ambígua não cria um segundo envio automático; vai para reconciliação ou revisão.
5. **Resposta:** webhook inbound persiste a mensagem de forma idempotente, cancela jobs de outreach incompatíveis e classifica a resposta. A conversa é vinculada ao lead/campanha quando a associação for inequívoca e tenant-scoped.
6. **Próxima ação:** resposta comercial, pedido de pessoa, classificação incerta ou falha de entendimento cria/atualiza fila e notifica responsável elegível. O agente não continua falando por cima da equipe.

## Triagem inbound e ações

| Categoria | Ação automática permitida | Revisão/handoff |
| --- | --- | --- |
| Opt-out / não deseja contato | Registrar bloqueio durável no escopo identificado, cancelar pendências e impedir novo envio imediatamente | Alertar responsável; ampliar o bloqueio para conta/pessoa/canal somente conforme evidência e regra de política |
| Pedido explícito de atendente | Pausar agente e cadência da conversa | Criar handoff para fila humana com prioridade e trecho de evidência |
| Interesse/pergunta comercial | Pausar outreach até a equipe assumir | Criar item na fila humana com resumo, pergunta e evidência; não prometer preço ou condição |
| Resposta de ausência/automação | Marcar classificação provisória e não tratar como resposta comercial | Reavaliar em inbound posterior; sem follow-up automático no MVP |
| Número errado, outra empresa ou contato incorreto | Bloquear novo envio para aquele destino enquanto a associação é revisada | Solicitar correção/revisão do lead; não alterar identidade automaticamente |
| Recusa sem opt-out explícito | Parar a campanha para o lead atual e registrar motivo | Não aplicar bloqueio global de contato sem escopo/evidência; encaminhar se ambíguo |
| Indicação para outra pessoa/empresa | Pausar a cadência atual | Criar sugestão de contato/lead para revisão humana; não abordar a indicação automaticamente |
| Áudio sem transcrição, conteúdo incompreensível ou baixa confiança | Manter automação pausada ou sem ação externa | Fila de revisão humana, preservando mensagem e falha técnica como estados distintos |

Falha do modelo, timeout, payload inválido, contexto incompleto ou confiança abaixo do limiar publicado resulta em `needs_review`; nunca em envio. A classificação deve ser JSON validado por schema, carregar IDs de mensagens como evidência e separar inferência de fato confirmado. Respostas inbound recebidas após pausa/opt-out ainda são persistidas e podem atualizar a classificação, sem reativar envio.

## Teste A/B

- No estado atual, o teste compara uma ou duas variações publicadas no perfil. Quando não há variação, todos recebem a abertura da campanha; esse modo não é um braço de controle simultâneo quando as variações estão ativas.
- Se quisermos incluir a abertura da campanha como controle concorrente às variações, isso exige uma opção explícita de braço e mudança no alocador antes do piloto; não inferir esse controle a partir da configuração atual.
- A unidade de randomização é o lead dentro da campanha e do canal efetivamente associado. Um lead recebe uma única variante naquela campanha; retry conserva a atribuição original.
- A distribuição atual permanece determinística e balanceada conforme o número de variantes elegíveis. Relatórios mostram a coorte atribuída; falhas de envio não são removidas silenciosamente do denominador.
- Indicadores exibidos separadamente: atribuídos, tentativa solicitada, aceite pelo provider, entrega confirmada, resposta inbound, resposta humana classificada, interesse qualificado revisado, opt-out, handoff aceito, reunião confirmada e oportunidade criada/ganha quando houver evidência.
- Taxas mostram numerador, denominador e janela. Resposta total não é proxy de interesse. Opt-out e reclamação são indicadores de proteção e devem aparecer junto do resultado.
- No piloto, o relatório é descritivo. Não declarar vencedor estatístico automaticamente nem encerrar variante com amostra pequena. Comparações futuras definem previamente população, janela, mínimo de amostra, métrica primária e regras de parada.
- Mudança de texto, público, canal, perfil ou versão reinicia/identifica uma nova coorte; resultados de versões diferentes não são misturados como se fossem o mesmo teste.

## Operação do piloto

1. Confirmar tenant/linha, público, procedência dos contatos, finalidade/base aplicável, mensagem, variantes, canal remetente e responsáveis pela fila humana.
2. Confirmar bloqueio central de opt-out e descadastro, pausa de canal/campanha, ownership humano, horário, fuso, calendário de não envio, quota e idempotência.
3. Revisar prévia de elegibilidade e amostras renderizadas; excluir duplicatas, contatos inválidos, clientes existentes incompatíveis e contas sem autorização de contato.
4. Ativar volume piloto reduzido configurado pelo operador. A recomendação inicial registrada para a operação é 10–15 primeiros contatos/dia, sujeita à capacidade humana e sem alterar automaticamente o limite existente de 60/dia.
5. Revisar diariamente falhas/ambiguidade, conversas recebidas, classificação, fila, opt-outs e reclamações. Aumentar volume somente após revisar a amostra e confirmar capacidade de atendimento; a quota não sobe por decisão do modelo.
6. Pausar campanha/canal em incidente de opt-out, mistura de tenant/linha, envio fora de janela, duplicação, resposta sem atendimento ou degradação de canal. Retomada é ação explícita de pessoa autorizada após resolver a causa.

## Tenant, linha e auditoria

- Perfil, prompt/política publicados, campanha, lead, conversa, contato, canal, job, mensagem, classificação, métricas e auditoria carregam `organization_id`; entidades operacionais também respeitam `business_line_id`.
- Workers tratam IDs de job como roteamento, recarregam dados e revalidam membership/permissões e todas as políticas imediatamente antes de chamar provider.
- Associação por telefone é insuficiente para fundir automaticamente leads ou conversas entre campanhas/linhas. Conflitos ficam em revisão.
- Persistir versão/hash de mensagem, variante, campanha, perfil/política, modelo, classificação, evidências, decisão de política, ator, timestamps e resultado do provider. Conteúdo sensível integral não vai para logs.
- Métricas e deduplicação usam tenant, linha, campanha, lead e coorte; nunca combinam dados de organizações distintas.

## Critérios de aceite do fluxo completo

- Preview e ativação mostram mensagem exata e variante por lead, itens inelegíveis e suas razões; a alocação persiste e sobrevive a retry.
- Duas ou mais variantes são comparáveis por coorte, com denominadores explícitos e eventos de entrega/resposta separados.
- Toda resposta inbound é persistida e ligada ao tenant/linha corretos; opt-out impede novo envio antes de qualquer efeito externo.
- Pedido humano, interesse, conflito ou baixa confiança suspende automação incompatível e cria fila humana com evidência e responsável/fallback.
- Nenhuma classificação isolada marca resposta comercial, entrega, reunião, handoff aceito ou conversão sem a evidência definida.
- Falhas técnicas, falhas de modelo e falhas de provider permanecem distinguíveis e recuperáveis sem envio duplicado.
- Pausar/reduzir quota tem efeito imediato nos jobs pendentes; retomada exige nova validação completa.
- A operação é observável por organização/linha/campanha e permite reconciliar a variante, o conteúdo, o envio e o resultado sem expor credenciais ou PII em logs.

## Entrega sugerida

1. **Fechar o primeiro contato (já parcialmente implementado):** consolidar prontidão, preview, mensagens A/B aprovadas, elegibilidade, atribuição persistente e métricas descritivas; corrigir rótulos da interface que possam sugerir que a IA já gera texto livre.
2. **Fechar o retorno inbound:** adicionar classificação tipada para respostas de outbound, opt-out, pausa de cadência, revisão humana e handoff idempotente com evidências.
3. **Instrumentar experimento confiável:** versionar coortes/configurações e completar eventos de interesse revisado, opt-out, handoff aceito e conversão com definições explícitas.
4. **Follow-up controlado (depois do piloto):** especificar cadência e critérios de saída por campanha, com revisão/publicação humana e validações no worker. Não ativar seguimentos por silêncio no primeiro piloto.
