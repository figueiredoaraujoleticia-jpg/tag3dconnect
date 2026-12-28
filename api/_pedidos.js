// Pedidos da loja, guardados no mesmo banco dos afiliados (Upstash Redis, ver _afiliados-db.js).
// Arquivos em /api que começam com "_" não viram endereço público: este é só um ajudante.

const { db, dbConfigurado } = require("./_afiliados-db");

const PRECO = 67.90;
const CORES = ["preto", "branco", "vinho", "laranja"];
const TIPOS = ["whatsapp", "instagram", "site"];

function t(v, n) { return String(v == null ? "" : v).trim().slice(0, n); }

// Monta o registro do pedido a partir do que o site mandou, recalculando os produtos no servidor.
function montarPedido({ pedido, metodo, mpId, itens, comprador, frete, total, chaveiros, afiliado }) {
  const it = {};
  let unidades = 0;
  Object.entries(itens || {}).forEach(function ([cor, q]) {
    if (CORES.includes(cor) && Number.isInteger(q) && q > 0 && q <= 50) { it[cor] = q; unidades += q; }
  });
  if (!unidades) return null;
  const subtotal = +(unidades * PRECO).toFixed(2);
  const valorFrete = Math.max(0, Math.min(500, Number(frete && frete.valor) || 0));
  const c = comprador || {};
  return {
    pedido, data: new Date().toISOString(), metodo, mpId: mpId || null,
    status: "aguardando", rastreio: "",
    comprador: { nome: t(c.nome, 80), tel: t(c.tel, 30), end: t(c.end, 200), cep: t(c.cep, 9),
      rua: t(c.rua, 80), numero: t(c.numero, 10), complemento: t(c.complemento, 60), bairro: t(c.bairro, 60), cidade: t(c.cidade, 60), uf: t(c.uf, 2).toUpperCase() },
    itens: it, unidades, subtotal,
    frete: { id: t(frete && frete.id, 10), nome: t(frete && frete.nome, 40), valor: +valorFrete.toFixed(2) },
    total: Number(total) > 0 ? +Number(total).toFixed(2) : +(subtotal + valorFrete).toFixed(2),
    chaveiros: (Array.isArray(chaveiros) ? chaveiros : []).slice(0, 50).map(function (k) {
      return { cor: CORES.includes(k && k.cor) ? k.cor : "", tipo: TIPOS.includes(k && k.tipo) ? k.tipo : "", valor: t(k && k.valor, 200) };
    }),
    afiliado: t(afiliado, 30) || null
  };
}

// Guarda o pedido. Nunca derruba o checkout: um erro aqui só vai para o log.
async function salvarPedido(dados) {
  try {
    if (!dbConfigurado()) return null;
    const p = montarPedido(dados);
    if (!p) return null;
    const [novo] = await db([["HSETNX", "pd:pedidos", p.pedido, JSON.stringify(p)]]);
    if (!novo) return null; // já existia: não grava de novo nem avisa duas vezes
    console.log("PEDIDO_SALVO", p.pedido, p.metodo, p.total);
    return p;
  } catch (e) {
    console.log("PEDIDO_SALVO_ERRO", dados && dados.pedido, e.message);
    return null;
  }
}

module.exports = { salvarPedido, montarPedido };
