# Frete pelos Correios (contrato)

## Como funciona

- Quando o cliente digita o CEP (na seção "Calcule o frete" ou no carrinho), o site pergunta o valor ao endereço `/api/frete`.
- Esse endereço consulta a API oficial dos Correios com o seu contrato e devolve **PAC** e **SEDEX**, com valor e prazo. Quando o pedido cabe nas regras do **Mini Envios** (até 300 g e produtos até R$ 111,93, ou seja, 1 chaveiro), ele aparece como terceira opção, mais barata. O Mini Envios só aparece quando os Correios respondem; ele não tem tabela de reserva.
- O pacote é calculado a partir do peso e das medidas de 1 chaveiro e da embalagem (arquivo `api/_frete.js`, bloco `PACOTE`). Cada sacolinha leva até 10 chaveiros; pedidos maiores viram mais de um envio e o frete soma os envios. O prazo mostrado já inclui 1 dia útil para postar.
- Cada cotação fica guardada por 6 horas, para o site responder rápido e não consultar os Correios a cada visita.
- **Se os Correios demorarem mais de 4 segundos, estiverem fora do ar ou as credenciais estiverem erradas, o site usa a tabela antiga por região.** A venda nunca trava.
- No pagamento com cartão, o frete é calculado de novo no servidor, então ninguém consegue mudar o valor pelo navegador.
- A comissão dos afiliados continua sendo só sobre os produtos (o frete não entra).

## Configuração (uma vez só, na Vercel)

Em **Settings > Environment Variables** do projeto, crie:

| Nome | O que colocar |
|---|---|
| `CORREIOS_USUARIO` | o usuário do contrato no Meu Correios (normalmente o CNPJ, só números) |
| `CORREIOS_CODIGO_ACESSO` | o código de acesso às APIs, gerado no portal **CWS** dos Correios (cws.correios.com.br > Gestão de acesso a APIs) |
| `CORREIOS_CARTAO` | o número do cartão de postagem (está no contrato) |
| `CORREIOS_COD_PAC` | opcional: código do PAC no seu contrato, se for diferente de 03298 |
| `CORREIOS_COD_SEDEX` | opcional: código do SEDEX no seu contrato, se for diferente de 03220 |
| `CORREIOS_COD_MINI` | opcional: código do Mini Envios no seu contrato, se for diferente de 04227 |

Depois faça um novo deploy (Deployments > ⋯ > Redeploy) para as variáveis valerem.

## Como saber se está funcionando

Abra `https://tag3dconnect.vercel.app/api/frete?cep=01310100&qtd=1`.
- `"fonte":"correios"`: está usando o seu contrato.
- `"fonte":"tabela"`: está usando a tabela de reserva. O motivo aparece nos **Logs** da Vercel, nas linhas que começam com `FRETE`.

# Etiqueta dos Correios (painel de pedidos)

- No painel `/painel-pedidos/`, cada pedido **pago** tem o botão **Gerar etiqueta**. Ele cria a pré-postagem no seu contrato e baixa o PDF da etiqueta. O código de rastreio entra sozinho no pedido.
- Pedidos com mais de 10 chaveiros viram mais de uma etiqueta (uma por sacolinha), no mesmo PDF.
- Antes da primeira etiqueta, preencha **Dados do remetente** no painel. Eles ficam no banco de dados, não no código.
- No portal **CWS** dos Correios (cws.correios.com.br > Gestão de acesso a APIs), o seu código de acesso precisa ter a API **Pré-postagem** liberada. Sem isso, o painel mostra "Os Correios recusaram o acesso".
- A declaração de conteúdo sai como "Chaveiro com tag NFC", com a quantidade e R$ 67,90 por unidade.
- Pedidos feitos antes de 28/12/2026 têm o endereço num campo só: para eles, use o Meu Correios.
