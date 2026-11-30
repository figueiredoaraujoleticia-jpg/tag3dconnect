// Endereço único do sistema de afiliados: /api/afiliados (sempre POST com JSON { acao: ... }).
//
// Ações públicas (usadas pelo site e pela página do afiliado):
//   clique       { codigo }                      conta uma visita vinda do link do afiliado
//   venda-pix    { codigo, pedido, itens, ... }  registra um pedido Pix indicado (fica "pendente")
//   meus-dados   { codigo, chave }               números do próprio afiliado (página /afiliado)
//
// Ações do painel (exigem o cabeçalho x-admin-senha igual à variável ADMIN_SENHA):
//   painel, salvar-afiliado, remover-afiliado, status-venda, comissao-paga

const crypto = require("crypto");
const { db, dbConfigurado, limparCodigo, comissaoPadrao, buscarAfiliado, registrarVenda } = require("./_afiliados-db");

function senhaOk(req) {
  const certa = process.env.ADMIN_SENHA || "";
  const dada = String(req.headers["x-admin-senha"] || "");
  if (certa.length < 6) return false;
  const a = crypto.createHash("sha256").update(certa).digest();
  const b = crypto.createHash("sha256").update(dada).digest();
  return crypto.timingSafeEqual(a, b);
}

function texto(v, n) { return String(v == null ? "" : v).trim().slice(0, n); }

async function todasVendas() {
  const [raw] = await db([["HGETALL", "af:vendas"]]);
  const out = [];
  for (let i = 0; raw && i < raw.length; i += 2) out.push(JSON.parse(raw[i + 1]));
  return out.sort(function (a, b) { return a.data < b.data ? 1 : -1; });
}

function resumo(vendas) {
  const r = { pendentes: 0, pagas: 0, faturado: 0, comissaoAPagar: 0, comissaoPaga: 0 };
  vendas.forEach(function (v) {
    if (v.status === "pendente") r.pendentes++;
    if (v.status !== "pago") return;
    r.pagas++; r.faturado += v.subtotal;
    if (v.comissaoPaga) r.comissaoPaga += v.comissao; else r.comissaoAPagar += v.comissao;
  });
  ["faturado", "comissaoAPagar", "comissaoPaga"].forEach(function (k) { r[k] = +r[k].toFixed(2); });
  return r;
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
    // ---------- Públicas ----------
    if (acao === "clique") {
      const c = limparCodigo(body.codigo);
      if (!c) return res.status(200).json({ valido: false });
      const af = await buscarAfiliado(c);
      if (!af) return res.status(200).json({ valido: false });
      const dia = new Date().toISOString().slice(0, 10);
      await db([["HINCRBY", "af:cliques", c, 1], ["HINCRBY", "af:cliques-dia:" + c, dia, 1]]);
      return res.status(200).json({ valido: true, codigo: c });
    }

    if (acao === "venda-pix") {
      const pedido = texto(body.pedido, 40);
      if (!/^T3D-PIX-\d{10,16}$/.test(pedido)) return res.status(400).json({ erro: "Pedido inválido" });
      const v = await registrarVenda({ codigo: body.codigo, pedido, metodo: "pix", itens: body.itens, total: body.total, comprador: body.comprador });
      return res.status(200).json({ registrada: !!v });
    }

    if (acao === "meus-dados") {
      const c = limparCodigo(body.codigo);
      const af = c && await buscarAfiliado(c);
      if (!af || !body.chave || String(body.chave) !== af.chave) return res.status(404).json({ erro: "Link inválido" });
      const [cliques] = await db([["HGET", "af:cliques", c]]);
      const vendas = (await todasVendas()).filter(function (v) { return v.codigo === c && v.status !== "cancelado"; })
        .map(function (v) { return { data: v.data, unidades: v.unidades, subtotal: v.subtotal, comissao: v.comissao, status: v.status, comissaoPaga: v.comissaoPaga }; });
      return res.status(200).json({ nome: af.nome, codigo: c, comissao: Number(af.comissao) || comissaoPadrao(), cliques: Number(cliques) || 0, resumo: resumo(vendas), vendas });
    }

    // ---------- Painel (dona da loja) ----------
    if (!senhaOk(req)) return res.status(401).json({ erro: "Senha incorreta" });

    if (acao === "painel") {
      const [lista, cliques] = await db([["HGETALL", "af:lista"], ["HGETALL", "af:cliques"]]);
      const cl = {};
      for (let i = 0; cliques && i < cliques.length; i += 2) cl[cliques[i]] = Number(cliques[i + 1]);
      const vendas = await todasVendas();
      const afiliados = [];
      for (let i = 0; lista && i < lista.length; i += 2) {
        const af = JSON.parse(lista[i + 1]);
        af.cliques = cl[af.codigo] || 0;
        af.resumo = resumo(vendas.filter(function (v) { return v.codigo === af.codigo; }));
        afiliados.push(af);
      }
      afiliados.sort(function (a, b) { return b.resumo.faturado - a.resumo.faturado || b.cliques - a.cliques; });
      return res.status(200).json({ comissaoPadrao: comissaoPadrao(), afiliados, vendas });
    }

    if (acao === "salvar-afiliado") {
      const c = limparCodigo(body.codigo);
      if (!c) return res.status(400).json({ erro: "Código precisa ter ao menos 2 letras ou números" });
      const nome = texto(body.nome, 80);
      if (!nome) return res.status(400).json({ erro: "Informe o nome do afiliado" });
      const pct = body.comissao === "" || body.comissao == null ? null : Number(body.comissao);
      if (pct != null && !(pct > 0 && pct < 100)) return res.status(400).json({ erro: "Comissão deve ser entre 0 e 100" });
      const antigo = await buscarAfiliado(c);
      const af = {
        codigo: c, nome, contato: texto(body.contato, 80), pix: texto(body.pix, 120), comissao: pct,
        chave: antigo ? antigo.chave : crypto.randomBytes(9).toString("base64url"),
        criado: antigo ? antigo.criado : new Date().toISOString()
      };
      await db([["HSET", "af:lista", c, JSON.stringify(af)]]);
      return res.status(200).json({ ok: true, afiliado: af, novo: !antigo });
    }

    if (acao === "remover-afiliado") {
      const c = limparCodigo(body.codigo);
      if (!c) return res.status(400).json({ erro: "Código inválido" });
      // As vendas antigas ficam guardadas no histórico.
      await db([["HDEL", "af:lista", c]]);
      return res.status(200).json({ ok: true });
    }

    if (acao === "status-venda" || acao === "comissao-paga") {
      const pedido = texto(body.pedido, 40);
      const [raw] = await db([["HGET", "af:vendas", pedido]]);
      if (!raw) return res.status(404).json({ erro: "Venda não encontrada" });
      const v = JSON.parse(raw);
      if (acao === "status-venda") {
        if (!["pendente", "pago", "cancelado"].includes(body.status)) return res.status(400).json({ erro: "Status inválido" });
        v.status = body.status;
        if (v.status !== "pago") v.comissaoPaga = false;
      } else {
        if (v.status !== "pago") return res.status(400).json({ erro: "Confirme o pagamento da venda antes" });
        v.comissaoPaga = !!body.paga;
      }
      await db([["HSET", "af:vendas", pedido, JSON.stringify(v)]]);
      return res.status(200).json({ ok: true, venda: v });
    }

    return res.status(400).json({ erro: "Ação desconhecida" });
  } catch (e) {
    console.log("AFILIADOS_ERRO", acao, e.message);
    return res.status(500).json({ erro: "Falha no banco de dados" });
  }
};
