// Etiqueta dos Correios: cria a pré-postagem no contrato da loja e baixa o rótulo em PDF.
// Usa as mesmas credenciais do frete (CORREIOS_USUARIO, CORREIOS_CODIGO_ACESSO, CORREIOS_CARTAO).
// No portal CWS dos Correios, o código de acesso precisa ter a API "Pré-postagem" liberada.
// Arquivos em /api que começam com "_" não viram endereço público.

const { credenciais, token, dimensoes, PACOTE, SERVICOS } = require("./_frete");

const API = "https://api.correios.com.br/prepostagem";
const PRECO = 67.90;

async function chamar(metodo, caminho, tk, corpo) {
  const ctrl = new AbortController();
  const t = setTimeout(function () { ctrl.abort(); }, 20000);
  try {
    const r = await fetch(API + caminho, {
      method: metodo, signal: ctrl.signal,
      headers: Object.assign({ Authorization: "Bearer " + tk.token, Accept: "application/json" }, corpo ? { "Content-Type": "application/json" } : {}),
      body: corpo ? JSON.stringify(corpo) : undefined
    });
    const txt = await r.text();
    let data; try { data = JSON.parse(txt); } catch (e) { data = { bruto: txt.slice(0, 400) }; }
    if (!r.ok) {
      const msgs = [].concat(data.msgs || [], data.mensagem ? [data.mensagem] : [], data.causa ? [data.causa] : []).map(String);
      const e = new Error(msgs.join(" ") || ("Correios " + r.status)); e.status = r.status; e.msgs = msgs; throw e;
    }
    return data;
  } finally { clearTimeout(t); }
}

function so(d) { return String(d || "").replace(/\D/g, ""); }
function txt(v, n) { return String(v == null ? "" : v).trim().slice(0, n); }

function pessoa(x, destinatario) {
  const cel = so(x.tel).replace(/^55(?=\d{10,11}$)/, "");
  const out = {
    nome: txt(x.nome, 50),
    endereco: {
      cep: so(x.cep), logradouro: txt(x.rua, 50), numero: txt(x.numero, 6) || "S/N",
      bairro: txt(x.bairro, 30), cidade: txt(x.cidade, 30), uf: txt(x.uf, 2).toUpperCase()
    }
  };
  if (x.complemento) out.endereco.complemento = txt(x.complemento, 30);
  if (destinatario) out.endereco.regiao = out.endereco.uf;
  if (cel.length >= 10) { out.dddCelular = cel.slice(0, 2); out.celular = cel.slice(2); }
  if (x.documento) out.cpfCnpj = so(x.documento);
  if (x.email) out.email = txt(x.email, 50);
  return out;
}

function faltando(x, rotulo) {
  const f = [];
  if (!txt(x.nome, 50)) f.push("nome");
  if (so(x.cep).length !== 8) f.push("CEP");
  if (!txt(x.rua, 50)) f.push("rua");
  if (!txt(x.bairro, 30)) f.push("bairro");
  if (!txt(x.cidade, 30)) f.push("cidade");
  if (txt(x.uf, 2).length !== 2) f.push("estado");
  return f.length ? rotulo + ": falta " + f.join(", ") : null;
}

function servico(frete) {
  const nome = String((frete && (frete.id || frete.nome)) || "").toLowerCase();
  const s = SERVICOS.find(function (x) { return nome === x.id || nome === x.nome.toLowerCase(); }) || SERVICOS.find(function (x) { return x.id === "pac"; });
  return s;
}

// Cria as pré-postagens do pedido (uma por sacolinha de até 10 chaveiros).
async function criarPrePostagens(pedido, remetente) {
  const cred = credenciais();
  if (!cred) throw Object.assign(new Error("As credenciais dos Correios não estão configuradas na Vercel."), { codigo: "SEM_CORREIOS" });
  const erro = faltando(remetente || {}, "Remetente") || faltando(pedido.comprador || {}, "Endereço do cliente");
  if (erro) throw Object.assign(new Error(erro), { codigo: "DADOS" });
  const tk = await token(cred);
  const s = servico(pedido.frete);
  let resto = pedido.unidades || 1;
  const criadas = [];
  while (resto > 0) {
    const n = Math.min(resto, PACOTE.porEmbalagem); resto -= n;
    const dim = dimensoes(n, s.min);
    const corpo = {
      remetente: pessoa(remetente, false),
      destinatario: pessoa(pedido.comprador, true),
      codigoServico: s.cod(),
      itensDeclaracaoConteudo: [{ conteudo: "Chaveiro com tag NFC", quantidade: String(n), valor: PRECO.toFixed(2) }],
      pesoInformado: String(dim.psObjeto),
      codigoFormatoObjetoInformado: "2",
      alturaInformada: String(dim.altura), larguraInformada: String(dim.largura), comprimentoInformado: String(dim.comprimento),
      cienteObjetoNaoProibido: "1",
      pedidoExternoOrigem: pedido.pedido.slice(0, 25),
      observacao: ("Pedido " + pedido.pedido).slice(0, 50)
    };
    const d = await chamar("POST", "/v1/prepostagens", tk, corpo);
    criadas.push({ id: String(d.id), codigoObjeto: d.codigoObjeto || null, servico: s.nome });
  }
  return criadas;
}

async function pedirRotulo(ids) {
  const tk = await token(credenciais());
  const d = await chamar("POST", "/v1/prepostagens/rotulo/assincrono/pdf", tk,
    { idsPrePostagem: ids, tipoRotulo: "P", formatoRotulo: "ET", imprimeRemetente: "S", layoutImpressao: "PADRAO" });
  if (!d.idRecibo) throw new Error("Os Correios não devolveram o recibo do rótulo.");
  return String(d.idRecibo);
}

// Tenta baixar o PDF. Devolve { pdf } ou { emGeracao: true } ou { pendente: true } (pedir recibo novo).
async function baixarRotulo(recibo) {
  const tk = await token(credenciais());
  try {
    const d = await chamar("GET", "/v1/prepostagens/rotulo/download/assincrono/" + encodeURIComponent(recibo), tk);
    if (!d.dados) return { emGeracao: true };
    return { pdf: d.dados, nome: d.nome || "etiqueta.pdf" };
  } catch (e) {
    const m = e.message || "";
    if (m.indexOf("PPN-291") >= 0) return { emGeracao: true };
    if (m.indexOf("PPN-288") >= 0) return { pendente: true };
    throw e;
  }
}

// Teste só de leitura: consulta 1 pré-postagem para ver se o contrato tem acesso à API.
async function testarAcesso() {
  const cred = credenciais();
  if (!cred) return { ok: false, motivo: "As credenciais dos Correios não estão configuradas na Vercel." };
  let tk;
  try { tk = await token(cred); } catch (e) { return { ok: false, motivo: "Os Correios recusaram o usuário ou o código de acesso (" + (e.status || e.message) + ")." }; }
  try { await chamar("GET", "/v2/prepostagens?page=0&size=1", tk); return { ok: true }; }
  catch (e) {
    // 400 "Filtro insuficiente" = a API aceitou o acesso e só pediu mais filtros na consulta: o contrato tem acesso.
    if (e.status === 400) return { ok: true };
    if (e.status === 401 || e.status === 403) return { ok: false, motivo: "O contrato não tem acesso à API de Pré-postagem (" + e.status + "). " + e.message };
    return { ok: false, motivo: "Os Correios responderam " + (e.status || "") + ": " + e.message };
  }
}

module.exports = { criarPrePostagens, pedirRotulo, baixarRotulo, testarAcesso };
