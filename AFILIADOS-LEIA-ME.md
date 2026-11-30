# Sistema de afiliados da Tag 3D.connect

## Como funciona

1. Você cadastra um afiliado no painel (ex.: Maria, código **MARIA**).
2. O painel gera o link de venda dela: `https://seusite.com.br/?ref=MARIA`.
3. Quem clicar nesse link fica marcado como indicado pela Maria **por 30 dias** naquele celular ou computador. Se a pessoa clicar depois no link de outro afiliado, vale o último link clicado.
4. Cada clique é contado no painel.
5. Quando a pessoa compra:
   - **Cartão (Mercado Pago):** a venda é registrada para a Maria assim que o pagamento é aberto.
   - **Pix:** a venda é registrada quando a pessoa toca em "Já paguei". A mensagem do WhatsApp também chega com a linha **"Indicação: MARIA"** e o número do pedido.
6. Toda venda chega no painel como **pendente**. Quando você confirmar que o dinheiro entrou (comprovante do Pix ou venda aprovada no Mercado Pago), clique em **Pago**. Se a pessoa desistir, clique em **Cancelar**.
7. A comissão é calculada sobre o valor dos produtos (o frete não entra). Depois de pagar o afiliado, clique em **Marcar comissão paga**.

Cada afiliado também pode ter uma página própria (botão "Copiar página do afiliado") onde vê os próprios cliques, vendas e comissão. Ele não vê nome de cliente nem dados de outros afiliados. Só envie essa página se quiser.

## Endereços

- Painel (só você, com senha): `https://seusite.com.br/painel-afiliados/`
- Página do afiliado: gerada pelo painel, um link secreto por afiliado.

## Configuração (uma vez só, na Vercel)

O site precisa de um lugar para guardar os cliques e as vendas. Escolhi o **Upstash Redis**, que tem plano gratuito e se conecta à Vercel em poucos cliques. Sem ele, o site continua vendendo normalmente, mas o painel não funciona (a linha "Indicação" no WhatsApp continua aparecendo).

1. Entre no projeto do site na Vercel e abra a aba **Storage**.
2. Clique em **Create Database** (ou "Browse Marketplace"), escolha **Upstash** e depois **Redis**, plano **Free**. Conecte ao projeto do site.
   A Vercel cria sozinha as variáveis `KV_REST_API_URL` e `KV_REST_API_TOKEN`.
3. Em **Settings > Environment Variables**, crie:
   - `ADMIN_SENHA`: a senha do seu painel (mínimo 6 caracteres; use uma senha forte).
   - `COMISSAO_PADRAO` (opcional): o percentual padrão, ex. `10`. Sem ela, vale 10%. Você também pode definir um percentual diferente para cada afiliado no painel.
4. Faça um novo deploy (ou suba os arquivos novos) para as variáveis valerem.

## Arquivos novos e alterados

- `index.html` e `atualizacao/index.html`: captura o `?ref=`, guarda por 30 dias, envia junto com o pagamento e coloca "Indicação" no WhatsApp.
- `api/criar-pagamento.js`: registra a venda do cartão para o afiliado.
- `api/afiliados.js` (novo): cliques, vendas Pix, painel e página do afiliado.
- `api/_afiliados-db.js` (novo): conexão com o banco e cálculo da comissão.
- `painel-afiliados/index.html` (novo): seu painel.
- `afiliado/index.html` (novo): página de cada afiliado.

## Limites desta versão

- A venda no cartão é registrada quando o cliente abre o pagamento, não quando o Mercado Pago aprova. Por isso ela fica pendente até você confirmar. Dá para automatizar essa confirmação depois, com o aviso automático (webhook) do Mercado Pago.
- O vínculo do afiliado fica salvo no navegador do cliente. Se ele clicar no link no celular e comprar pelo computador, a venda não é atribuída.
