// Aviso automático de venda no WhatsApp da loja.
// Jeito principal: WhatsApp oficial da Meta (Cloud API), com um modelo de mensagem aprovado. Variáveis na Vercel:
//   WHATSAPP_TOKEN     token permanente do usuário do sistema (Meta Business)
//   WHATSAPP_PHONE_ID  "Identificação do número de telefone" que aparece em WhatsApp > Configuração da API
//   WHATSAPP_MODELO    nome do modelo aprovado (padrão: nova_venda), idioma pt_BR, com uma variável {{1}}
// Reserva: CallMeBot (CALLMEBOT_APIKEY), se um dia for usado.
// AVISO_WHATSAPP muda o número que recebe (só números, com 55 e DDD). Sem nenhuma chave, nada é enviado e o site segue normal.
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
    l.push("Chaveiro " + (i + 1) + ": " + (CORES[k.cor] || k.cor || "?") + ", " + (TIPOS[k.tipo] || k.tipo || "link") + ": " + (k.valor || "-"));
  });
  l.push("", "Cliente: " + (c.nome || "-"), "WhatsApp: " + (c.tel || "-"));
  if (!retirada) l.push("Endereço: " + (c.end || "-") + (c.cep ? " - CEP " + c.cep : ""));
  if (p.afiliado) l.push("Indicação: " + p.afiliado);
  return l.join("\n");
}

function configurado() { return !!((process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID) || process.env.CALLMEBOT_APIKEY); }

// A Meta não aceita quebra de linha dentro da variável do modelo: as linhas viram " | ".
async function enviarMeta(p, numero) {
  const modelo = process.env.WHATSAPP_MODELO || "nova_venda";
  const detalhes = textoVenda(p).split("\n").filter(function (x) { return x.trim(); }).slice(1).join(" | ").replace(/\s{2,}/g, " ").slice(0, 900);
  const r = await fetch("https://graph.facebook.com/v21.0/" + encodeURIComponent(process.env.WHATSAPP_PHONE_ID) + "/messages", {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.WHATSAPP_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: numero, type: "template",
      template: { name: modelo, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: detalhes }] }] } })
  });
  const d = await r.json().catch(function () { return {}; });
  const erro = d.error ? (d.error.message || "") + (d.error.error_data && d.error.error_data.details ? " " + d.error.error_data.details : "") : "";
  console.log("AVISO_WHATSAPP meta", p.pedido, r.status, erro.slice(0, 200));
  return { ok: r.ok, erro: erro };
}

// Envia o aviso. Nunca derruba o pedido: um erro aqui só vai para o log. Devolve true se enviou.
async function avisarVenda(p, detalhado) {
  const chave = process.env.CALLMEBOT_APIKEY;
  const numero = String(process.env.AVISO_WHATSAPP || "5561981147079").replace(/\D/g, "");
  if (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID) {
    try { const m = await enviarMeta(p, numero); return detalhado ? m : m.ok; }
    catch (e) { console.log("AVISO_WHATSAPP_ERRO", p.pedido, e.message); return detalhado ? { ok: false, erro: e.message } : false; }
  }
  if (!chave) { console.log("AVISO_WHATSAPP sem configuração", p.pedido); return detalhado ? { ok: false, erro: "" } : false; }
  try {
    const url = "https://api.callmebot.com/whatsapp.php?phone=" + numero + "&apikey=" + encodeURIComponent(chave) +
      "&text=" + encodeURIComponent(textoVenda(p).slice(0, 1500));
    const ctrl = new AbortController(); const t = setTimeout(function () { ctrl.abort(); }, 8000);
    const r = await fetch(url, { signal: ctrl.signal }); clearTimeout(t);
    const txt = await r.text();
    console.log("AVISO_WHATSAPP", p.pedido, r.status, txt.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160));
    return detalhado ? { ok: r.ok, erro: r.ok ? "" : "CallMeBot recusou" } : r.ok;
  } catch (e) { console.log("AVISO_WHATSAPP_ERRO", p.pedido, e.message); return detalhado ? { ok: false, erro: e.message } : false; }
}

module.exports = { avisarVenda, textoVenda, configurado };
