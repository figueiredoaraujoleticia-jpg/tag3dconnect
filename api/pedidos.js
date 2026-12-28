// Endereço dos pedidos da loja: /api/pedidos (sempre POST com JSON { acao: ... }).
//
// Ação pública (usada pelo site):
//   novo-pix   registra um pedido Pix quando o cliente toca em "Já paguei" (fica "aguardando")
//
// Ações do painel (exigem o cabeçalho x-admin-senha igual à variável ADMIN_SENHA):
//   listar     todos os pedidos; os de cartão têm o status conferido no Mercado Pago
//   status     muda o status: aguardando, pago, enviado, cancelado (e o código de rastreio)

const crypto = require("crypto");
const { db, dbConfigurado } = require("./_afiliados-db");
const { salvarPedido } = require("./_pedidos");

const STATUS = ["aguardando", "pago", "enviado", "cancelado"];

function senhaOk(req) {
  const certa = process.env.ADMIN_SENHA || "";
  const dada = String(req.headers["x-admin-senha"] || "");
  if (certa.length < 6) return false;
  const a = crypto.createHash("sha256").update(certa).digest();
  const b = crypto.createHash("sha256").update(dada).digest();
  return crypto.timingSafeEqual(a, b);
}

// Mantém a venda do afiliado (se houver) com o mesmo status de pagamento do pedido.
async function espelharAfiliado(pedido, status) {
  try {
    const st = status === "cancelado" ? "cancelado" : (status === "pago" || status === "enviado") ? "pago" : "pendente";
    const [raw] = await db([["HGET", "af:vendas", pedido]]);
    if (!raw) return;
    const v = JSON.parse(raw);
    if (v.status === st) return;
    v.status = st;
    if (st !== "pago") v.comissaoPaga = false;
    await db([["HSET", "af:vendas", pedido, JSON.stringify(v)]]);
  } catch (e) { console.log("PEDIDO_AFILIADO_ERRO", pedido, e.message); }
}

// Pergunta ao Mercado Pago como está o pagamento de um pedido de cartão.
async function statusMP(mpId) {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token || !mpId) return null;
  try {
    const r = await fetch("https://api.mercadopago.com/v1/orders/" + encodeURIComponent(mpId), { headers: { Authorization: "Bearer " + token } });
    if (!r.ok) return null;
    const d = await r.json();
    return { status: String(d.status || ""), detalhe: String(d.status_detail || "") };
  } catch (e) { return null; }
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ erro: "Use POST" });
  if (!dbConfigurado()) return res.status(503).json({ erro: "SEM_BANCO" });

  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {}; }
  catch (e) { return res.status(400).json({ erro: "JSON inválido" }); }
  const acao = body.acao;

  try {
    if (acao === "novo-pix") {
      const pedido = String(body.pedido || "");
      if (!/^T3D-PIX-\d{10,16}$/.test(pedido)) return res.status(400).json({ erro: "Pedido inválido" });
      const p = await salvarPedido({ pedido, metodo: "pix", itens: body.itens, comprador: body.comprador, frete: body.frete,
        total: body.total, chaveiros: body.chaveiros, afiliado: body.afiliado });
      return res.status(200).json({ salvo: !!p });
    }

    if (!senhaOk(req)) return res.status(401).json({ erro: "Senha incorreta" });

    if (acao === "listar") {
      const [raw] = await db([["HGETALL", "pd:pedidos"]]);
      const pedidos = [];
      for (let i = 0; raw && i < raw.length; i += 2) pedidos.push(JSON.parse(raw[i + 1]));
      // Cartão ainda "aguardando": confere no Mercado Pago e atualiza sozinho.
      const conferir = pedidos.filter(function (p) { return p.metodo !== "pix" && p.status === "aguardando" && p.mpId; }).slice(0, 30);
      await Promise.all(conferir.map(async function (p) {
        const mp = await statusMP(p.mpId);
        if (!mp) return;
        p.mp = mp.status;
        let novo = null;
        if (mp.status === "processed") novo = "pago";
        else if (["canceled", "expired", "failed", "refunded", "charged_back"].includes(mp.status)) novo = "cancelado";
        if (novo) {
          p.status = novo; p.auto = true;
          await db([["HSET", "pd:pedidos", p.pedido, JSON.stringify(p)]]);
          await espelharAfiliado(p.pedido, novo);
        }
      }));
      pedidos.sort(function (a, b) { return a.data < b.data ? 1 : -1; });
      return res.status(200).json({ pedidos });
    }

    if (acao === "status") {
      const pedido = String(body.pedido || "").slice(0, 40);
      if (!STATUS.includes(body.status)) return res.status(400).json({ erro: "Status inválido" });
      const [raw] = await db([["HGET", "pd:pedidos", pedido]]);
      if (!raw) return res.status(404).json({ erro: "Pedido não encontrado" });
      const p = JSON.parse(raw);
      p.status = body.status;
      if (body.rastreio != null) p.rastreio = String(body.rastreio).trim().toUpperCase().slice(0, 40);
      p.atualizado = new Date().toISOString();
      await db([["HSET", "pd:pedidos", pedido, JSON.stringify(p)]]);
      await espelharAfiliado(pedido, p.status);
      return res.status(200).json({ ok: true, pedido: p });
    }

    return res.status(400).json({ erro: "Ação desconhecida" });
  } catch (e) {
    console.log("PEDIDOS_ERRO", acao, e.message);
    return res.status(500).json({ erro: "Falha no banco de dados" });
  }
};
