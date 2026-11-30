// Endereço público que o site chama quando o cliente digita o CEP:
//   GET /api/frete?cep=01310100&qtd=2
// Responde com as opções PAC e SEDEX (valor e prazo). A lógica está em _frete.js.

const { calcularFrete } = require("./_frete");

module.exports = async (req, res) => {
  const q = req.query || {};
  const r = await calcularFrete(q.cep, q.qtd);
  if (!r) return res.status(400).json({ erro: "CEP inválido" });
  res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
  return res.status(200).json({ uf: r.uf, opts: r.opts.map(o => ({ id: o.id, nome: o.nome, valor: o.valor, prazo: o.prazo })),
    fonte: r.opts.every(o => o.fonte === "correios") ? "correios" : "tabela" });
};
