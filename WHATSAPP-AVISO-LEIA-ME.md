# Aviso de venda no WhatsApp

A cada venda a loja manda uma mensagem automática para o WhatsApp +55 61 98114-7079 com: pedido, forma de pagamento,
total, entrega (Correios ou RETIRADA), cor e link de cada chaveiro, e os dados do cliente.

- Pix: o aviso sai quando o cliente toca em "Já paguei" (confira o Pix no app do Inter).
- Cartão: o aviso sai quando o Mercado Pago aprova (o cliente volta para a loja, ou o painel confere sozinho).

Configuração (uma vez só), usando o CallMeBot, que é grátis:
1. No site do CallMeBot (callmebot.com, página "WhatsApp API"), pegue o número do robô e mande para ele, do WhatsApp 61 98114-7079,
   a mensagem de ativação que aparece lá. Ele responde com a sua chave (apikey).
2. Na Vercel, em Settings > Environment Variables, crie CALLMEBOT_APIKEY com essa chave e faça um Redeploy.
3. No painel de pedidos, clique em "Testar aviso no WhatsApp".

Para trocar o número que recebe, crie a variável AVISO_WHATSAPP (só números, com 55 e DDD) e refaça a ativação nesse número.
