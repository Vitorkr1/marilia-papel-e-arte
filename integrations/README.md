# Integração Velo / Nuvemshop — etapa 1 (diagnóstico)
 
O Velo continua como fonte do estoque. Esta etapa é somente leitura e não altera a loja, pedidos, MongoDB ou Render. O diagnóstico conta produtos, variantes e problemas de cadastro sem imprimir informações individuais. Não efetua importação, reserva ou venda.

## Configuração
1. Criar uma loja de teste no Portal de Parceiros e um aplicativo privado, com permissão de leitura de produtos (e apenas outras permissões quando forem necessárias). 
2. Autorizar o aplicativo e trocar o código OAuth no servidor; armazenar o token fora do Git. O plano Começo não permite criar tokens de aplicativos sob medida no painel varejista; a instalação de app privado pelo Portal deve ser validada primeiro no plano desejado.
3. Definir `NUVEMSHOP_STORE_ID`, `NUVEMSHOP_ACCESS_TOKEN` e `NUVEMSHOP_USER_AGENT` no ambiente local privado. O User-Agent deve identificar o app e seu contato.
4. Executar `node integrations/nuvemshop.mjs` para diagnóstico. Testar sem credenciais reais com `node --test integrations/nuvemshop.test.mjs`.
 
## Próximas etapas após aprovação do teste
- Confirmar compatibilidade do plano gratuito com app privado e regras para pedidos com pagamentos externos. Avaliar também Storefront API + checkout hospedado oficialmente caso não seja possível instalar app privado.
- Inventariar catálogo, variantes, SKUs, estoque por unidade, imagens e categorias; modelar IDs externos e importação idempotente no MongoDB. Paginar catálogo público e administrativo; não enviar todos os itens de uma só vez.
- Usar sincronização em lotes e webhooks autenticados; reconciliação periódica, política para exclusões e divergências, e fonte única de estoque. Não misturar estoque fictício com estoque real.
- Testar pedidos com itens, frete, descontos, impostos se aplicáveis e pagamentos na loja de teste; confirmar baixa única no Velo e Nuvemshop. Proteger criação de pedidos com idempotência e revisão manual de falhas ambíguas.
- Publicar somente após testes de ponta a ponta e autorização. Renovar credenciais já compartilhadas ou expostas antes de produção.

## Referências oficiais
- https://nuvemshop.dev/api/getting-started
- https://nuvemshop.dev/apps/admin/faq
- https://nuvemshop.dev/apps/erp-guide/api-usage
- https://nuvemshop.dev/api/faq
- https://atendimento.nuvemshop.com.br/pt_BR/aplicativos/como-criar-aplicativos-sob-medida-e-gerar-tokens-para-minha-loja-nuvemshop
