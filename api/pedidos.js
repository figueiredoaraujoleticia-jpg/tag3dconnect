// Endereço dos pedidos da loja: /api/pedidos (sempre POST com JSON { acao: ... }).
//
// Ação pública (usada pelo site):
//   novo-pix   registra um pedido Pix quando o cliente toca em "Já paguei" (fica "aguardando") e avisa no WhatsApp
//   conferir   o cliente voltou do Mercado Pago: confere o pagamento do cartão e, se aprovado, avisa no WhatsApp
//
// Ações do painel (exigem o cabeçalho x-admin-senha igual à variável ADMIN_SENHA):
//   listar     todos os pedidos; os de cartão têm o status conferido no Mercado Pago
//   status     muda o status: aguardando, pago, enviado, cancelado (e o código de rastreio)
//   remetente  lê os dados do remetente da etiqueta (ou salva, se vier "dados")
//   etiqueta   cria a pré-postagem nos Correios (se ainda não existe) e devolve o PDF da etiqueta

const crypto = require("crypto");
const { db, dbConfigurado } = require("./_afiliados-db");
const { salvarPedido } = require("./_pedidos");
const { avisarVenda, configurado } = require("./_whatsapp");
const { criarPrePostagens, pedirRotulo, baixarRotulo, testarAcesso } = require("./_etiqueta");

const espera = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
function campo(v, n) { return String(v == null ? "" : v).trim().slice(0, n); }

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

// Avisa a venda no WhatsApp uma vez só por pedido (marca "avisado" no registro).
async function avisarUmaVez(p) {
  if (p.avisado) return;
  if (await avisarVenda(p)) { p.avisado = new Date().toISOString(); await db([["HSET", "pd:pedidos", p.pedido, JSON.stringify(p)]]); }
}

// Pedido de cartão ainda "aguardando": pergunta ao Mercado Pago e atualiza (pago avisa no WhatsApp).
async function atualizarPeloMP(p) {
  const mp = await statusMP(p.mpId);
  if (!mp) return;
  p.mp = mp.status;
  let novo = null;
  if (mp.status === "processed") novo = "pago";
  else if (["canceled", "expired", "failed", "refunded", "charged_back"].includes(mp.status)) novo = "cancelado";
  if (!novo) return;
  p.status = novo; p.auto = true;
  await db([["HSET", "pd:pedidos", p.pedido, JSON.stringify(p)]]);
  await espelharAfiliado(p.pedido, novo);
  if (novo === "pago") await avisarUmaVez(p);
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
      if (p) await avisarUmaVez(p);
      return res.status(200).json({ salvo: !!p });
    }

    if (acao === "conferir") {
      const pedido = String(body.pedido || "");
      if (!/^T3D-\d{10,16}$/.test(pedido)) return res.status(400).json({ erro: "Pedido inválido" });
      const [raw] = await db([["HGET", "pd:pedidos", pedido]]);
      if (!raw) return res.status(404).json({ erro: "Pedido não encontrado" });
      const p = JSON.parse(raw);
      if (p.status === "aguardando" && p.mpId) await atualizarPeloMP(p);
      return res.status(200).json({ status: p.status });
    }

    if (!senhaOk(req)) return res.status(401).json({ erro: "Senha incorreta" });

    if (acao === "listar") {
      const [raw] = await db([["HGETALL", "pd:pedidos"]]);
      const pedidos = [];
      for (let i = 0; raw && i < raw.length; i += 2) pedidos.push(JSON.parse(raw[i + 1]));
      // Cartão ainda "aguardando": confere no Mercado Pago e atualiza sozinho.
      const conferir = pedidos.filter(function (p) { return p.metodo !== "pix" && p.status === "aguardando" && p.mpId; }).slice(0, 30);
      await Promise.all(conferir.map(atualizarPeloMP));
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

    if (acao === "remetente") {
      if (body.dados) {
        const d = body.dados, rem = {};
        [["nome", 50], ["documento", 18], ["tel", 20], ["email", 50], ["cep", 9], ["rua", 50], ["numero", 6], ["complemento", 30], ["bairro", 30], ["cidade", 30], ["uf", 2]]
          .forEach(function (f) { rem[f[0]] = campo(d[f[0]], f[1]); });
        rem.uf = rem.uf.toUpperCase();
        await db([["SET", "cfg:remetente", JSON.stringify(rem)]]);
        return res.status(200).json({ ok: true, remetente: rem });
      }
      const [raw] = await db([["GET", "cfg:remetente"]]);
      return res.status(200).json({ remetente: raw ? JSON.parse(raw) : null });
    }

    if (acao === "testar-whatsapp") {
      if (!configurado()) return res.status(200).json({ ok: false, motivo: "Faltam as variáveis WHATSAPP_TOKEN e WHATSAPP_PHONE_ID na Vercel." });
      const r = await avisarVenda({ pedido: "TESTE", metodo: "pix", total: 67.9, frete: { id: "retirada" },
        chaveiros: [{ cor: "preto", tipo: "instagram", valor: "@exemplo" }], comprador: { nome: "Teste do painel", tel: "-" } }, true);
      return res.status(200).json({ ok: r.ok, motivo: r.ok ? "" : "O WhatsApp recusou: " + (r.erro || "confira o token, o número e o modelo.") });
    }

    if (acao === "testar-correios") {
      const t = await testarAcesso();
      console.log("TESTE_CORREIOS", JSON.stringify(t));
      return res.status(200).json(t);
    }

    if (acao === "etiqueta") {
      const pedido = String(body.pedido || "").slice(0, 40);
      const [raw, rawRem] = await db([["HGET", "pd:pedidos", pedido], ["GET", "cfg:remetente"]]);
      if (!raw) return res.status(404).json({ erro: "Pedido não encontrado" });
      const p = JSON.parse(raw);
      if (p.frete && p.frete.id === "retirada") return res.status(400).json({ erro: "Este pedido é de retirada: não precisa de etiqueta." });
      if (p.status === "cancelado" || p.status === "aguardando") return res.status(400).json({ erro: "Confirme o pagamento antes de gerar a etiqueta." });
      const salvar = function () { return db([["HSET", "pd:pedidos", pedido, JSON.stringify(p)]]); };
      try {
        p.etiqueta = p.etiqueta || {};
        if (!p.etiqueta.objetos) {
          p.etiqueta.objetos = await criarPrePostagens(p, rawRem ? JSON.parse(rawRem) : null);
          const codigos = p.etiqueta.objetos.map(function (o) { return o.codigoObjeto; }).filter(Boolean);
          if (codigos.length && !p.rastreio) p.rastreio = codigos.join(" ");
          p.etiqueta.criada = new Date().toISOString();
          await salvar();
        }
        const ids = p.etiqueta.objetos.map(function (o) { return o.id; });
        for (let tentativa = 0; tentativa < 4; tentativa++) {
          if (!p.etiqueta.recibo) { p.etiqueta.recibo = await pedirRotulo(ids); await salvar(); await espera(2500); }
          const b = await baixarRotulo(p.etiqueta.recibo);
          if (b.pdf) return res.status(200).json({ pdf: b.pdf, nome: "etiqueta-" + pedido + ".pdf", pedido: p });
          if (b.pendente) { p.etiqueta.recibo = null; await salvar(); }
          await espera(2000);
        }
        return res.status(202).json({ emGeracao: true, pedido: p, erro: "Os Correios ainda estão gerando a etiqueta. Clique de novo em alguns segundos." });
      } catch (e) {
        console.log("ETIQUETA_ERRO", pedido, e.status || "", e.message);
        const m = e.codigo === "DADOS" || e.codigo === "SEM_CORREIOS" ? e.message
          : (e.status === 401 || e.status === 403) ? "Os Correios recusaram o acesso. Confira se a API de Pré-postagem está liberada no portal CWS para o seu código de acesso."
          : "Os Correios recusaram: " + e.message;
        return res.status(e.codigo === "DADOS" ? 400 : 502).json({ erro: m });
      }
    }

    return res.status(400).json({ erro: "Ação desconhecida" });
  } catch (e) {
    console.log("PEDIDOS_ERRO", acao, e.message);
    return res.status(500).json({ erro: "Falha no banco de dados" });
  }
};
