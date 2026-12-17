# Recepção de notificações de privacidade — Nuvemshop

Endpoints POST HTTPS:
- /integrations/nuvemshop/lgpd/store-redact
- /integrations/nuvemshop/lgpd/customer-redact
- /integrations/nuvemshop/lgpd/customer-data-request

Configure NUVEMSHOP_CLIENT_SECRET no ambiente privado do servidor, nunca no Git.
O servidor verifica HMAC SHA-256 sobre os bytes originais, antes de interpretar o JSON. Sem segredo, responde 503. Recebimentos válidos são persistidos na coleção nuvemshopPrivacyRequests, com deduplicação e apenas identificadores necessários, sem corpo original, email, telefone ou CPF.

## Operação obrigatória antes de ativar dados reais

O HTTP 200 confirma somente o recebimento durável; não significa que a exclusão ou resposta ao titular já foi realizada. Esta versão ainda não importa dados reais da Nuvemshop. A equipe responsável deve monitorar solicitações pendentes, confirmar o escopo com o lojista e concluir cada uma por procedimento seguro, sem eliminar registros de outras lojas ou dados cuja retenção seja legalmente necessária. Para pedidos de dados, entregar resposta diretamente ao lojista por canal autenticado. Registrar conclusão e retenção mínima de auditoria. Antes de automatizar importação de clientes/pedidos, implementar e testar a execução das solicitações com mapeamentos de IDs externos e controlar revogação de tokens, backups e retenção. Não expor a coleção ao público.

Referência: https://nuvemshop.dev/api/resources/2026-11/webhook
