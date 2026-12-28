# Marília Papel e Arte • versão 0.3
Aplicação independente em Node.js 24, Express e MongoDB. O mesmo serviço entrega a vitrine, o painel e a API. Os dados antigos de simulação do navegador não são importados. Produtos e oficinas iniciais são fictícios. Não existe gateway de pagamento ativo.

## Rodar localmente
1. Use Node.js 24 e MongoDB Atlas ou um replica set que aceite transações. Um mongod standalone não serve.
2. Execute `npm ci` e `cp .env.example .env`. Edite o arquivo local com MONGO_URL e DB_NAME. Não faça commit do .env. Use banco separado para desenvolvimento.
3. Execute `npm start` e visite http://127.0.0.1:3000. Crie uma conta em Entrar. O primeiro início cria os índices e o catálogo inicial.
4. Para testar, use `TEST_MONGO_URL='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm test` em instância descartável capaz de criar e remover um banco test_ aleatório. O teste cria e remove esse banco.

## Render e GitHub
Use um repositório privado novo. Suba o conteúdo desta pasta com render.yaml na raiz. Confira que .env e node_modules não estão no commit. No Render, importe o repositório como Blueprint e revise o plano antes de confirmar. A configuração propõe um serviço free, sem contratação automática. No modo manual, configure um Web Service Node com npm ci --omit=dev, npm start, HOST=0.0.0.0, NODE_ENV=production, NODE_VERSION=24, DB_NAME=marilia_loja e health check /health.
- Defina MONGO_URL somente nos segredos do serviço. Use a conexão do aplicativo do Atlas (mongodb+srv), credenciais próprias e acesso readWrite apenas ao banco escolhido. Codifique caracteres especiais na senha da URI. Autorize no Atlas a saída do serviço Render. Evite liberar toda a internet.
- A origem usa RENDER_EXTERNAL_URL. Para domínio próprio defina APP_ORIGIN como a origem HTTPS exata sem barra final. Valide a configuração do proxy e os limites de requisição no ambiente real.
- Confira /health e teste cadastro, saída, login, carrinho, compra simulada e inscrição. O pedido pelo WhatsApp gera uma mensagem para copiar. Os links comerciais da loja são reais.

## Administrador
Cadastre pessoalmente sua conta e copie seu identificador em Minha conta. No terminal confiável com acesso ao mesmo MongoDB, use `npm run admin -- seu-email identificador`. Confira os dois valores antes de executar. A promoção encerra as sessões anteriores. Entre novamente e abra /admin.html. No celular o link também fica no rodapé. Não há senha padrão e o cadastro público só cria clientes.

## Limites antes da abertura comercial
- Carrinho anônimo fica na sessão do navegador até o login. Carrinho autenticado, contas, sessões, categorias, imagens dos cadastros, produtos, oficinas, pedidos, inscrições e auditoria administrativa usam MongoDB. Imagens de referência e marca fazem parte dos arquivos estáticos.
- O total é recalculado no servidor. As reservas e baixas são transacionais. Alterações concorrentes podem exigir recarregar a página. Frete combinado à parte. O cancelamento repõe estoque ou vaga.
- Não use dados reais de clientes nesta fase. A verificação de e-mail para notificações usa Google ou recuperação de senha. Faltam segundo fator do administrador, políticas de privacidade e retenção, backups com restauração testada, revisão independente e testes de carga. A limitação por IP fica em memória por instância. A vitrine e as tabelas locais paginam a exibição; /api/store ainda lê o catálogo local e o histórico completos. A publicação do catálogo oficial de 10 mil itens exige paginação no servidor e teste de carga. Não integre pagamentos antes de validar todo o fluxo.

## Login com Google (opcional)
No Google Cloud Console, crie um OAuth Client **Web application** e configure a tela de consentimento. Cadastre a URI de redirecionamento exata:
`https://marilia-papel-e-arte.onrender.com/api/auth/google/callback`.
Para ambiente local a URI é `http://127.0.0.1:3000/api/auth/google/callback` (quando permitido pelo console); use outro cliente para desenvolvimento.
No Render, defina os segredos `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` no serviço; não altere as variáveis existentes. O botão só fica habilitado se ambos estiverem configurados. Se o app Google estiver em modo Testing, adicione as contas de teste autorizadas.
O fluxo usa authorization code, PKCE S256, state/nonce únicos, cookie HttpOnly, TLS e assinatura RSA do ID token, além de aud/iss/exp e e-mail verificado. Identidade é vinculada pelo sub do Google. Contas de senha existentes precisam entrar e confirmar a senha para vincular, com e-mail coincidente. Não há associação automática por e-mail. Administradores continuam usando senha; não promova contas exclusivamente Google.
Não armazenamos access/refresh token do Google. Execute `node --test google-auth.test.js` para testar a validação criptográfica e a configuração do fluxo. Realize a autenticação ponta a ponta somente após configurar as credenciais reais.


## Conta, oficinas e operação demonstrativa
- A conta permite editar o nome, trocar a senha mediante confirmação da atual (encerra todas as sessões) e consultar o histórico próprio e alterações de status. Contas somente Google não têm senha local. O painel lista clientes por páginas, sem hashes ou tokens.
- No catálogo de oficinas, o botão Copiar link da oficina gera um endereço individual que encaminha para inscrição após login. As vagas e inscrições ainda são simuladas, sem cobrança ou confirmação comercial.
- O painel mostra pedidos e inscrições de teste pendentes e consulta o contador a cada minuto enquanto visível. E-mails transacionais demonstrativos são opcionais; não envia WhatsApp ou notificações push. Cancelamentos são finais e devolvem a vaga/estoque local uma única vez.
- A integração comercial permanece isolada da demo; não ative venda real antes da confirmação da Velo, da configuração de pagamentos, fretes e revisão de segurança.
- Testes unitários/HTTP: `node --test account.test.js integrations/*.test.mjs`.


### Recuperação de senha e proteção de tentativas

A recuperação de senha é opcional e exclusiva de clientes com senha local. Configure
`RESEND_API_KEY` (permissão de envio) e `RECOVERY_FROM` (remetente de domínio
verificado) no ambiente seguro do Render. Sem essas variáveis a opção fica oculta.
Não coloque chaves no Git. O link tem validade de 20 minutos; o servidor guarda
apenas seu hash, aplica limite por endereço e invalida as sessões após a redefinição.
Contas administrativas e Google sem senha não entram nesse fluxo. Testar entrega
de e-mail e redefinição em conta de homologação antes de ativar publicamente.

Pedidos e inscrições de demonstração agora enviam UUID por tentativa. O MongoDB
impede duplicação da mesma referência por cliente e rejeita reutilização com dados
diferentes. O catálogo, frete, pagamento e a sincronização oficial não foram ativados.


### Notificações de pedidos e inscrições (homologação)

Com `RESEND_API_KEY` e `RECOVERY_FROM` já configurados, defina
`DEMO_EMAIL_NOTIFICATIONS=true` no Render exclusivamente para homologação.
Por padrão o envio está desabilitado. Entre com uma conta de teste verificada
pelo Google (ou conclua uma nova recuperação de senha), marque a opção de
receber avisos ao realizar o pedido ou inscrição e altere seu status no painel.
Todos os avisos identificam a demonstração e não confirmam cobrança ou entrega.

A fila MongoDB usa referência única por evento, tentativas limitadas e chave
de idempotência do Resend. A aba Notificações mostra o resultado de envio:
aceito pelo provedor não é confirmação de entrega na caixa de entrada.
O trabalhador depende do servidor ativo, portanto o plano gratuito pode atrasar
envios. Registros expiram após 14 dias. Não são enviados avisos retroativos.
O limite de homologação é 50 mensagens por dia UTC, 8 por cliente.
Execute `npm test` e valide o recebimento em uma caixa de teste antes de
qualquer liberação comercial. Não configure vendas reais, fretes ou pagamento
com esta etapa.
