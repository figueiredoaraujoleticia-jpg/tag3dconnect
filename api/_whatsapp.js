// Aviso automático de venda no WhatsApp da loja, pelo CallMeBot (grátis, só manda para o seu próprio número).
// Configure na Vercel: CALLMEBOT_APIKEY (a chave que o CallMeBot manda no WhatsApp) e, se quiser trocar o
// número que recebe, AVISO_WHATSAPP (só números, com 55 e DDD). Sem a chave, nada é enviado e o site segue normal.
// Arquivos em /api que começam com "_" não viram endereço público: este é só um ajudante.

const CORES = { preto: "Preto", branco: "Branco", vinho: "Vinho", laranja: "Laranja" };
const TIPOS = { whatsapp: "WhatsApp", instagram: "Instagram", site: "Site" };
const METODO = { pix: "Pix", credito: "Cartão de crédito", debito: "Cartão de débito" };
const brl = function (v) { return "R$ " + Number(v || 0).toFixed(2).replace(".", ","); };

function textoVenda(p) {
  const c = p.comprador || {};
  const retirada = p.frete && p.frete.id === "retirada";
  const l = ["*Nova venda Tag 3D.connect*", "Pedido: " + p.pedido, ""];
  l.push("Pagamento: " + (METODO[p.metodo] || p.metodo) + (p.metodo === "pix" ? " (confira o Pix no app do Inter)" : " (aprovado no Mercado Pago)"));
  l.push("Total: " + brl(p.total));
  l.push("Entrega: " + (retirada ? "RETIRADA em Águas Claras (combinar pelo WhatsApp)" : "Correios " + ((p.frete && p.frete.nome) || "") + " " + brl(p.frete && p.frete.valor)));
  l.push("");
  (p.chaveiros || []).forEach(function (k, i) {
    l.push("Chaveiro " + (i + 1) + ": " + (CORES[k.cor] || k.cor || "?") + " | " + (TIPOS[k.tipo] || k.tipo || "link") + ": " + (k.valor || "-"));
  });
  l.push("", "Cliente: " + (c.nome || "-"), "WhatsApp: " + (c.tel || "-"));
  if (!retirada) l.push("Endereço: " + (c.end || "-") + (c.cep ? " - CEP " + c.cep : ""));
  if (p.afiliado) l.push("Indicação: " + p.afiliado);
  return l.join("\n");
}

// Envia o aviso. Nunca derruba o pedido: um erro aqui só vai para o log. Devolve true se enviou.
async function avisarVenda(p) {
  const chave = process.env.CALLMEBOT_APIKEY;
  const numero = String(process.env.AVISO_WHATSAPP || "5561981147079").replace(/\D/g, "");
  if (!chave) { console.log("AVISO_WHATSAPP sem CALLMEBOT_APIKEY", p.pedido); return false; }
  try {
    const url = "https://api.callmebot.com/whatsapp.php?phone=" + numero + "&apikey=" + encodeURIComponent(chave) +
      "&text=" + encodeURIComponent(textoVenda(p).slice(0, 1500));
    const ctrl = new AbortController(); const t = setTimeout(function () { ctrl.abort(); }, 8000);
    const r = await fetch(url, { signal: ctrl.signal }); clearTimeout(t);
    const txt = await r.text();
    console.log("AVISO_WHATSAPP", p.pedido, r.status, txt.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160));
    return r.ok;
  } catch (e) { console.log("AVISO_WHATSAPP_ERRO", p.pedido, e.message); return false; }
}

module.exports = { avisarVenda, textoVenda };
