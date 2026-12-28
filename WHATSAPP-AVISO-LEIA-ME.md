# Aviso de venda no WhatsApp (WhatsApp oficial da Meta)

A cada venda a loja manda uma mensagem automática para o WhatsApp +55 61 98114-7079 com: pedido, forma de pagamento,
total, entrega (Correios ou RETIRADA), cor e link de cada chaveiro, e os dados do cliente.

- Pix: o aviso sai quando o cliente toca em "Já paguei" (confira o Pix no app do Inter).
- Cartão: o aviso sai quando o Mercado Pago aprova (o cliente volta para a loja, ou o painel confere sozinho).
- Cada pedido é avisado uma vez só.

## Configuração (uma vez só)
1. developers.facebook.com > Meus apps > Criar app > tipo "Empresa" (Business) > adicionar o produto WhatsApp.
2. WhatsApp > Configuração da API: em "Para", adicione e confirme o número 61 98114-7079 (chega um código no WhatsApp).
   Anote a "Identificação do número de telefone" (Phone number ID).
3. WhatsApp Manager > Modelos de mensagem > Criar modelo:
   - Categoria: Utilidade · Nome: nova_venda · Idioma: Português (BR)
   - Corpo: Nova venda na loja Tag 3D.connect. Detalhes: {{1}}. Confira no painel de pedidos.
   - Exemplo para {{1}}: Pedido T3D-123 | Pix | Total R$ 67,90 | Chaveiro 1: Preto, Instagram: @loja
4. Token permanente: business.facebook.com > Configurações do negócio > Usuários do sistema > Adicionar (Admin) >
   Adicionar ativos (o app, controle total) > Gerar token, com as permissões whatsapp_business_messaging e
   whatsapp_business_management, validade "Nunca".
5. Vercel > Settings > Environment Variables: WHATSAPP_TOKEN (o token) e WHATSAPP_PHONE_ID (o ID do passo 2). Depois, Redeploy.
6. No painel de pedidos, clique em "Testar aviso no WhatsApp".

Para trocar o número que recebe: variável AVISO_WHATSAPP (só números, com 55 e DDD). Com o número de teste da Meta,
o número que recebe precisa estar na lista "Para" do passo 2.
