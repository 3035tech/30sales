# Gerador de propostas: templates, versões e PDFs

Documento funcional do gerador de propostas. “Estado atual” descreve o código disponível; as seções de fluxo completo e entrega incremental também registram o alvo de produto e os próximos slices.

## Estado atual

Na oportunidade do Pipeline há uma aba **Propostas**. O closer pode anexar um PDF pronto ou editar um documento rico e gerar PDF usando o template padrão inicial. Ambos os fluxos criam uma versão numerada ligada à oportunidade, guardam o arquivo no storage privado, registram atividade/auditoria e permitem baixar o PDF. A timeline mostra os metadados de cada versão.

### Primeiro slice implementado

Na aba Propostas, o closer agora tem um editor rico para gerar PDF usando o template padrão inicial. O editor suporta títulos, parágrafos, negrito, itálico, sublinhado, tachado, listas, alinhamento e tabelas; permite inserir campos dinâmicos de conta, contato, oportunidade, linha de negócio e condições da proposta. O botão de prévia renderiza o PDF no backend em memória, dentro do escopo autorizado, sem gravar arquivo ou criar versão; a interface mostra o resultado em modal e descarta o blob ao fechar. Ao gerar a versão final, o backend resolve os mesmos campos, salva o PDF pelo storage S3 existente, guarda snapshot/hash e cria uma versão `generated`. O closer baixa/revisa o PDF e pode registrar explicitamente que enviou; o registro altera a mesma versão para `sent`, com atividade/auditoria. O formulário de anexar PDF enviado continua funcionando.

O modelo reutilizável pode ser editado fora da oportunidade em **Configuração → Linhas de negócio → selecionar a linha → Propostas**. A mesma aba mantém os dados do emissor e o editor rico do template padrão. Publicar cria uma nova versão imutável; ao criar uma proposta, o pipeline carrega a versão publicada da linha e o closer pode personalizar o documento daquela oportunidade sem alterar o modelo. A geração e a prévia enviam a versão do template e o backend rejeita a operação se o modelo tiver mudado desde o carregamento, evitando uma proposta associada a uma versão errada. A prévia não salva versão. Cada PDF final registra o número do template usado no snapshot.

O editor ainda não tem rascunhos persistidos nem variações com IA. A prévia permite revisar o PDF completo antes de gerar, mas ainda não tem navegação ou controle de páginas dentro da aplicação. Cada geração cria uma versão `generated`, armazena snapshot/hash e mantém o PDF privado no storage S3; o closer pode registrar depois o envio, que muda a mesma versão para `sent`.

### Dados do emissor por linha

A tela **Configuração → Linhas de negócio → Propostas** permite que perfis de gestão configurem razão social, representante legal e CPF, CNPJ, inscrições estadual e municipal, endereço, e-mail, telefone, site e logo PNG/JPEG (limite de 2 MiB). Os campos fiscais são opcionais, pois o sistema não inventa informações. Apenas gestão pode ler ou alterar o cadastro e o logo. O backend valida assinatura real do arquivo e o salva em storage privado S3 com chave única; o endereço/chave não é exposto ao navegador.

O backend resolve esse perfil pela linha vinculada ao pipeline da oportunidade e usa os dados e logo no cabeçalho dos novos PDFs. O snapshot guarda os dados usados e a referência imutável do logo; substituições futuras não mudam propostas antigas. O template padrão aceita placeholders como `{{business_line.issuer_legal_name}}`, `{{business_line.issuer_representative}}`, `{{business_line.issuer_representative_tax_id}}`, `{{business_line.issuer_tax_id}}`, `{{business_line.issuer_state_registration}}`, `{{business_line.issuer_city_registration}}`, `{{business_line.issuer_address}}`, `{{business_line.issuer_email}}`, `{{business_line.issuer_phone}}` e `{{business_line.issuer_website}}`. O campo `issuer_name` também é mantido como alias compatível. A leitura do logo usa endpoint tenant-scoped de gestão com `no-store`.

A linha sem razão social cadastrada usa o nome da própria linha como identificação visual. O template é um documento estruturado do editor rico, com limite de 40 KiB por publicação; versões publicadas não são sobrescritas. Ainda falta incluir blocos jurídicos reutilizáveis e perfis/variáveis contratuais específicos por linha.

## Resultado desejado para o closer

Na oportunidade aberta, o closer consegue criar a proposta com poucos passos, conferir o documento completo antes de gerar, salvar cada versão final como PDF e voltar a ela depois. Cada PDF pertence à oportunidade e fica visível na aba **Propostas** e na timeline. A proposta pode ser baixada para envio pelo canal usado pelo closer.

## Fluxo diário

1. Na oportunidade, abrir **Propostas** e escolher **Criar proposta**. O sistema seleciona o template padrão ativo da linha de negócio da oportunidade.
2. Pré-preencher os dados já conhecidos: conta/empresa, contato, oportunidade, linha de negócio e dados comerciais cadastrados nessa linha (nome, logo e dados de identificação/contato da empresa proponente).
3. O closer completa ou confirma produto/plano, escopo, preço, moeda, periodicidade, validade, condições comerciais e observações. Campos ausentes ficam explícitos; dados nunca são inventados a partir de campos vazios.
4. Editar o documento em editor rico, com formatação e tabelas. Os campos dinâmicos selecionados são substituídos pelos dados da oportunidade ao gerar; a prévia temporária mostra o PDF completo antes de criar uma versão final.
5. Opcionalmente pedir à IA uma variação de texto (por exemplo, resumo executivo ou apresentação do escopo) com instruções e fatos selecionados. A IA não altera preço, moeda, prazo, condições legais ou compromisso sem edição explícita do closer. Toda sugestão é revisada antes de entrar no documento; falha da IA não bloqueia criação manual.
6. Gerar e salvar a versão. O sistema produz PDF e registra valor/moeda/condição, autor, template e versão do template, data de geração e estado de envio.
7. Baixar o PDF para enviar. Após enviar por fora do 30Sales, o closer pode registrar a data/canal do envio; o sistema não afirma que houve envio sem confirmação humana ou confirmação do provedor quando houver integração.
8. Se houver alteração após gerar, criar uma nova versão. Versões anteriores e seus PDFs continuam disponíveis para consulta e download, sem sobrescrita.

## Templates e identidade da linha de negócio

- Template pertence a uma organização e a uma linha de negócio. A oportunidade só pode usar templates da linha associada ao seu pipeline.
- Cada linha pode ter um template padrão versionado. No editor da aba Propostas, a gestão publica uma nova versão; a oportunidade recebe a versão mais recente e guarda no snapshot o número utilizado. O MVP mantém um template padrão por linha; múltiplas famílias de template podem ser adicionadas depois.
- A configuração da linha precisa oferecer logo e dados da empresa proponente usados no cabeçalho/rodapé e na identificação do contrato. Esses dados e o logo são versionados/snapshotados junto à versão gerada, para que uma mudança futura na linha não altere PDFs antigos.
- O template tem campos e blocos identificados, placeholders permitidos e regras de obrigatoriedade. Conteúdo não executa HTML, scripts ou URLs arbitrárias.
- Edição de templates e identidade da linha exige permissão administrativa adequada. Criar/gerar proposta exige acesso de escrita à oportunidade conforme as permissões existentes.

## Versionamento e dados

- Versão do documento e versão do template são conceitos separados. Cada nova geração final da mesma oportunidade recebe número sequencial próprio; template publicado também tem versões imutáveis.
- A versão da proposta conserva um snapshot tipado dos dados usados, identidade comercial exibida, referência ao template e arquivo PDF final. Corrigir uma proposta gera nova versão, mesmo que o template seja o mesmo.
- Cada registro fica ligado a `organization_id`, oportunidade, pipeline/linha e usuário criador. O backend revalida a organização, membership, permissão, owner/linha e vínculo da oportunidade em cada leitura, criação e download.
- Salvar geração como rascunho e registrar envio são eventos diferentes. Data de envio não deve ser exigida para gerar PDF; só é preenchida quando o closer registra o envio ou uma integração confirma a entrega.
- Metadados mínimos por versão: número, valor, moeda, modelo de cobrança, nome do arquivo, tamanho, hash, template/template-version, estado (`generated` ou `sent` no primeiro corte), gerado por/em, enviado em/canal quando aplicável. Estados de aceite, recusa e expiração podem ser acrescentados quando houver fluxo comercial definido.

## PDF no S3 e acesso pela oportunidade

- PDF final é armazenado em bucket privado S3, usando a abstração de storage já existente. O banco guarda a chave interna do objeto e metadados; nunca URL pública, credencial ou URL assinada permanente.
- A aba Propostas lista todas as versões, distingue gerada/enviada e oferece **Visualizar** e **Baixar PDF** para cada uma. O backend valida acesso à oportunidade, audita o download e transmite o arquivo ou emite URL assinada curta, conforme o adapter de storage. A UI trata esse endereço como temporário e não o persiste.
- Chaves de objeto são namespaced por organização e proposta/versão, não por nome fornecido pelo cliente. Uploads e PDFs gerados têm limite de tamanho, MIME real validado e tratamento de falha consistente; um registro não pode apontar para arquivo de outro tenant.
- O link compartilhável com cliente não é a URL interna do S3. No MVP, o closer baixa o PDF e envia pelo canal. Se futuramente houver link externo de proposta, será um recurso separado, com token revogável/expirável, escopo de leitura mínimo e auditoria.

## IA: limites funcionais

- IA é opcional e apenas redige blocos autorizados do documento. Fatos comerciais estruturados permanecem fonte de verdade do CRM/template.
- Enviar ao modelo somente dados da oportunidade necessários e selecionados pelo usuário; não enviar dados de outras oportunidades/tenants nem anexos por padrão.
- Mostrar texto sugerido como rascunho, exigir revisão humana e registrar que a versão final foi aprovada pelo closer. Não registrar prompts/conteúdo sensível integral em logs.
- Se o provider rejeitar ou estiver indisponível, mostrar erro estável e manter campos preenchidos e criação manual utilizável.

## Entrega incremental sugerida

1. **Templates e identidade por linha:** concluídos o perfil/logo do emissor e o editor de template padrão com publicação versionada; falta preview paginado e suporte a famílias de templates.
2. **Rascunhos persistidos e operação de versões:** salvar progresso sem criar versão final; aprimorar preview/visualização no próprio CRM e acompanhar eventos de envio sem duplicar timeline.
3. **Variações assistidas por IA:** geração restrita a blocos textuais, comparação da sugestão, aprovação do closer e medição de custo/falha.
4. **Compartilhamento integrado:** envio pelo Inbox/e-mail apenas quando houver contrato de entrega, idempotência, auditoria e confirmação do canal.

## Critérios de aceite do MVP

- Um closer com acesso à oportunidade gera proposta usando apenas template/identidade da linha correta e visualiza a prévia temporária antes de salvar uma versão.
- A versão final vira PDF privado no S3 e aparece na aba Propostas da oportunidade com metadados e ações de visualizar/baixar.
- Uma alteração gera nova versão; nenhum PDF ou snapshot anterior é substituído.
- Gerar PDF não marca proposta como enviada; envio é registrado separadamente.
- Links de acesso não expõem objeto público nem continuam válidos indefinidamente; toda operação revalida o tenant e é auditável.
- Dados e texto sugerido por IA são revisados pelo closer; indisponibilidade do provider não bloqueia geração manual.
- Fluxos existentes de anexar/baixar PDF continuam disponíveis durante a transição.
