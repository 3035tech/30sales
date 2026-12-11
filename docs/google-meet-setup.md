# Configuração do Google Meet

O 30Sales pode criar um link rápido do Meet ou agendar uma reunião no Google Calendar com uma conferência Meet. Reuniões agendadas ficam vinculadas à oportunidade com data, horário, fuso, ID do evento e link persistidos no 30Sales. O evento é criado no calendário do usuário conectado, sem convidados; o 30Sales não envia convite nem mensagem automaticamente. O usuário pode preparar a mensagem com o link e horário no Inbox, revisar e enviar manualmente.

## Configuração necessária

1. No projeto Google Cloud da empresa, habilite a Google Meet REST API e a Google Calendar API e configure a tela de consentimento OAuth.
2. Crie um OAuth Client ID do tipo **Web application**. Cadastre como URI de redirecionamento autorizada exatamente:

   `https://<domínio público do 30Sales>/api/v1/integrations/google/calendar/callback`

   Essa URI deve ser idêntica a `GOOGLE_OAUTH_REDIRECT_URI`. Se a variável não for definida, o backend usa `BETTER_AUTH_URL` seguido de `/api/v1/integrations/google/calendar/callback`.
3. Configure no ambiente do backend, em secret manager ou mecanismo seguro equivalente, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` e `CHANNEL_CREDENTIALS_ENCRYPTION_KEY`. Não coloque valores reais em `.env.example`, no frontend ou no Git.
4. Aplique as migrations pendentes em ordem. Neste estado são `0140_google_connections_and_opportunity_attachments.sql`, `0141_noisy_ares.sql`, `0142_yummy_iron_man.sql` e `0143_sharp_phil_sheldon.sql`.
5. Autorize a conta Google em **Perfil → Integrações** e conceda as permissões de Meet e Calendar. Contas conectadas antes da permissão Calendar precisam autorizar novamente. Em modo de teste do consentimento OAuth, adicione a conta como test user; para disponibilizar a clientes externos, conclua as exigências de publicação/verificação do Google.

## Validação manual

1. Em **Perfil → Integrações**, conecte a conta e confirme que o estado mostra a conta Google e as permissões de Meet e Calendar.
2. Abra uma oportunidade e agende uma reunião com início e término. Confirme que o evento aparece no Calendar conectado e que o link Meet foi persistido no card.
3. Reabra a oportunidade e confirme que o compromisso, horário e link continuam no histórico.
4. Escolha a conversa, abra o Inbox e confira que o texto com data e link foi inserido como rascunho. Revise e envie manualmente.

O callback exige a sessão do usuário ainda ativa e valida o estado OAuth contra a mesma organização e identidade que iniciou a conexão. Tokens de atualização são criptografados no banco. Cada usuário conecta a própria conta Google dentro da organização ativa.
