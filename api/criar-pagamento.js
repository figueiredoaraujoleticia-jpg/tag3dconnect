// Função de servidor (Vercel) que cria o pagamento no Mercado Pago (Checkout Pro pela API de Orders).
// O Access Token NUNCA fica no site: configure a variável de ambiente MP_ACCESS_TOKEN na hospedagem.
// Os preços e o frete (Correios, ver _frete.js) são recalculados aqui, para ninguém alterar o valor pelo navegador.
// Se o visitante chegou por um link de afiliado, a venda fica registrada para esse afiliado (ver _afiliados-db.js).

const { registrarVenda, limparCodigo } = require("./_afiliados-db");
const { calcularFrete } = require("./_frete");
const { salvarPedido } = require("./_pedidos");

const PRECO = 67.90;
const CORES = { preto: "Preto", branco: "Branco", vinho: "Vinho", laranja: "Laranja" };

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ erro: "Use POST" });
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) return res.status(500).json({ erro: "MP_ACCESS_TOKEN não configurado" });

  const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
  const itens = Object.entries(body.itens || {})
    .filter(([cor, q]) => CORES[cor] && Number.isInteger(q) && q > 0 && q <= 50)
    .map(([cor, q]) => ({ id: cor, title: "Chaveiro empresarial " + CORES[cor] + " com tag NFC", quantity: q, unit_price: PRECO.toFixed(2) }));
  const unidades = itens.reduce((s, i) => s + i.quantity, 0);
  const retirada = body.frete === "retirada";
  const cotacao = itens.length && !retirada ? await calcularFrete(body.cep, unidades) : null;
  if (!itens.length || (!retirada && !cotacao)) return res.status(400).json({ erro: "Carrinho ou CEP inválido" });

  // Frete recalculado no servidor (Correios, com tabela de reserva se a API falhar). Retirada combinada pelo WhatsApp não tem frete.
  const opcao = retirada ? { id: "retirada", nome: "Retirada (combinar pelo WhatsApp)", valor: 0 }
    : cotacao.opts.find(o => o.id === body.frete) || cotacao.opts.find(o => o.id === "pac");
  const modo = opcao.id;
  const frete = opcao.valor;
  if (!retirada) itens.push({ id: "frete", title: "Frete " + opcao.nome + " (Correios)", quantity: 1, unit_price: frete.toFixed(2) });
  const total = itens.reduce((s, i) => s + Number(i.unit_price) * i.quantity, 0).toFixed(2);

  const site = "https://" + req.headers.host;
  const pedido = "T3D-" + Date.now();
  const r = await fetch("https://api.mercadopago.com/v1/orders", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "X-Idempotency-Key": pedido },
    body: JSON.stringify({
      type: "online",
      processing_mode: "manual",
      total_amount: total,
      external_reference: pedido,
      description: "Pedido Tag 3D.connect",
      items: itens.map(({ title, quantity, unit_price }) => ({ title, quantity, unit_price })),
      config: {
        online: {
          success_url: site + "/?pagamento=aprovado",
          pending_url: site + "/?pagamento=pendente",
          failure_url: site + "/?pagamento=recusado",
          auto_return: "approved"
        },
        payment_method: { max_installments: 12, not_allowed_types: ["ticket"] }
      }
    })
  });
  const data = await r.json();
  if (!r.ok) return res.status(502).json({ erro: "Mercado Pago recusou", detalhe: data.message || data.errors });
  // Dados de entrega e links dos chaveiros ficam nos logs da Vercel, ligados ao número do pedido.
  const afiliado = limparCodigo(body.afiliado);
  console.log("PEDIDO", pedido, JSON.stringify({ comprador: body.comprador, cep: body.cep, frete: modo, links: body.links, afiliado }));
  await salvarPedido({ pedido, metodo: body.metodo === "debito" ? "debito" : "credito", mpId: data.id, itens: body.itens,
    comprador: body.comprador, frete: { id: opcao.id, nome: opcao.nome, valor: frete }, total, chaveiros: body.links, afiliado });
  if (afiliado) await registrarVenda({ codigo: afiliado, pedido, metodo: body.metodo === "debito" ? "debito" : "credito", itens: body.itens, total, comprador: body.comprador });
  const url = data.checkout_url || (data.config && data.config.online && data.config.online.checkout_url);
  if (!url) return res.status(502).json({ erro: "Resposta sem checkout_url" });
  return res.status(200).json({ url, pedido });
};
