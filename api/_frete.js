// Cálculo de frete pelos Correios (API oficial de contrato: api.correios.com.br).
// Arquivos em /api que começam com "_" não viram endereço público: este é só um ajudante,
// usado por /api/frete (o site consulta) e por /api/criar-pagamento (o valor é recalculado no servidor).
//
// Credenciais do contrato: ficam SÓ nas variáveis de ambiente da Vercel, nunca aqui no código.
//   CORREIOS_USUARIO        usuário do Meu Correios / CNPJ usado no contrato
//   CORREIOS_CODIGO_ACESSO  código de acesso às APIs (gerado no portal CWS dos Correios)
//   CORREIOS_CARTAO         número do cartão de postagem
//   CORREIOS_COD_PAC        (opcional) código do serviço PAC do seu contrato, padrão 03298
//   CORREIOS_COD_SEDEX      (opcional) código do serviço SEDEX do seu contrato, padrão 03220
//
// Se as credenciais não estiverem configuradas, ou se os Correios demorarem/falharem,
// a loja usa a TABELA DE RESERVA abaixo. Assim a venda nunca trava.

// ===== Dados da loja e do pacote =====
const CEP_ORIGEM = "71938180"; // Águas Claras (DF)

// Dados informados pela Leticia em 01/12/2026.
const PACOTE = {
  pesoChaveiroG: 5,      // REAL (Leticia): 1 chaveiro pesa 5 g e mede 6 x 3 cm
  pesoEmbalagemG: 50,    // REAL (Leticia): sacolinha, peso total 50 g (lido como sacolinha vazia)
  comprimentoCm: 6,      // REAL: sacolinha 6 x 5 x 2 cm (Correios cobram no mínimo 16 x 11 x 2)
  larguraCm: 5,
  alturaCm: 2,
  alturaPorUnidadeCm: 0, // sacolinha: a altura não muda com a quantidade
  porEmbalagem: 10       // REAL (Leticia): até 10 chaveiros numa sacolinha (acima disso, mais de um envio)
};
const DIAS_PREPARO = 1;  // REAL (Leticia): posta em 1 dia útil. Dias úteis somados ao prazo dos Correios (tempo de produção/postagem)

// ===== Tabela de reserva (mesmos valores que o site usava antes) =====
const RESERVA = {
  DF: { pac: [15.90, "2 a 3"], sedex: [19.90, "1"] },
  CO: { pac: [21.90, "4 a 6"], sedex: [34.90, "2"] },
  SE: { pac: [24.90, "5 a 8"], sedex: [42.90, "2 a 3"] },
  S:  { pac: [27.90, "6 a 9"], sedex: [49.90, "3 a 4"] },
  NE: { pac: [27.90, "6 a 10"], sedex: [52.90, "3 a 5"] },
  N:  { pac: [32.90, "8 a 12"], sedex: [64.90, "4 a 6"] }
};
const REGIAO = { DF:"DF", GO:"CO", MT:"CO", MS:"CO", TO:"N", SP:"SE", RJ:"SE", ES:"SE", MG:"SE", PR:"S", SC:"S", RS:"S",
  BA:"NE", SE:"NE", PE:"NE", AL:"NE", PB:"NE", RN:"NE", CE:"NE", PI:"NE", MA:"NE", PA:"N", AP:"N", AM:"N", RR:"N", AC:"N", RO:"N" };
const CEP_UF = [[1000,19999,"SP"],[20000,28999,"RJ"],[29000,29999,"ES"],[30000,39999,"MG"],[40000,48999,"BA"],[49000,49999,"SE"],
  [50000,56999,"PE"],[57000,57999,"AL"],[58000,58999,"PB"],[59000,59999,"RN"],[60000,63999,"CE"],[64000,64999,"PI"],[65000,65999,"MA"],
  [66000,68899,"PA"],[68900,68999,"AP"],[69000,69299,"AM"],[69300,69399,"RR"],[69400,69899,"AM"],[69900,69999,"AC"],
  [70000,72799,"DF"],[72800,72999,"GO"],[73000,73699,"DF"],[73700,76799,"GO"],[76800,76999,"RO"],[77000,77999,"TO"],
  [78000,78899,"MT"],[79000,79999,"MS"],[80000,87999,"PR"],[88000,89999,"SC"],[90000,99999,"RS"]];

const API = "https://api.correios.com.br";
const TEMPO_LIMITE_MS = 4000;          // se os Correios não responderem em 4 s, usa a reserva
const CACHE_SEG = 6 * 60 * 60;         // cotação guardada por 6 horas
// Mini Envios: só aparece quando os Correios respondem (não tem tabela de reserva) e o pedido cabe nas regras:
// até 300 g e valor dos produtos até MINI_VALOR_MAX (limite de valor segurado do Mini Envios; conferir com os Correios).
const PRECO_PRODUTO = 67.90;
const MINI_VALOR_MAX = 111.93;
const MINI_PESO_MAX_G = 300;
const SERVICOS = [
  { id: "mini", nome: "Mini Envios", cod: () => process.env.CORREIOS_COD_MINI || "04227", min: [13, 8, 1], soCorreios: true },
  { id: "pac", nome: "PAC", cod: () => process.env.CORREIOS_COD_PAC || "03298", min: [16, 11, 2] },
  { id: "sedex", nome: "SEDEX", cod: () => process.env.CORREIOS_COD_SEDEX || "03220", min: [16, 11, 2] }
];
const COM_RESERVA = SERVICOS.filter(s => !s.soCorreios);

function limparCep(cep) {
  const d = String(cep || "").replace(/\D/g, "");
  return d.length === 8 ? d : null;
}
function ufDoCep(cep) {
  const d = limparCep(cep); if (!d) return null;
  const n = parseInt(d.slice(0, 5), 10);
  const r = CEP_UF.find(([a, b]) => n >= a && n <= b);
  return r ? r[2] : null;
}
function credenciais() {
  const u = process.env.CORREIOS_USUARIO, c = process.env.CORREIOS_CODIGO_ACESSO, k = process.env.CORREIOS_CARTAO;
  return u && c && k ? { usuario: u.trim(), codigo: c.trim(), cartao: k.replace(/\D/g, "") } : null;
}
function dimensoes(unidades, min) {
  // A API exige medidas mínimas por serviço (PAC/SEDEX 16 x 11 x 2 cm, Mini Envios 13 x 8 x 1 cm);
  // abaixo disso os Correios cobram como o mínimo de qualquer forma.
  return {
    psObjeto: Math.round(PACOTE.pesoEmbalagemG + unidades * PACOTE.pesoChaveiroG),
    comprimento: Math.max(min[0], PACOTE.comprimentoCm),
    largura: Math.max(min[1], PACOTE.larguraCm),
    altura: Math.max(min[2], Math.ceil(PACOTE.alturaCm + Math.max(0, unidades - 1) * PACOTE.alturaPorUnidadeCm))
  };
}
function reserva(uf, unidades) {
  const t = RESERVA[REGIAO[uf]];
  const extra = Math.max(0, unidades - 1) * 1.5; // cada unidade extra soma um pouco de peso
  return COM_RESERVA.map(s => ({ id: s.id, nome: s.nome, valor: +(t[s.id][0] + extra).toFixed(2), prazo: t[s.id][1], fonte: "tabela" }));
}

async function chamar(url, opcoes) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TEMPO_LIMITE_MS);
  try {
    const r = await fetch(url, Object.assign({ signal: ctrl.signal }, opcoes));
    const txt = await r.text();
    let data; try { data = JSON.parse(txt); } catch (e) { data = { bruto: txt.slice(0, 300) }; }
    if (!r.ok) { const e = new Error("Correios " + r.status); e.detalhe = data; e.status = r.status; throw e; }
    return data;
  } finally { clearTimeout(t); }
}

// ===== Token do contrato (vale ~24 h; guardado na memória da função) =====
let tokenCache = null; // { token, contrato, dr, expira }
async function token(cred) {
  if (tokenCache && tokenCache.expira > Date.now() + 5 * 60 * 1000) return tokenCache;
  const data = await chamar(API + "/token/v1/autentica/cartaopostagem", {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(cred.usuario + ":" + cred.codigo).toString("base64"),
      "Content-Type": "application/json", Accept: "application/json"
    },
    body: JSON.stringify({ numero: cred.cartao })
  });
  const cp = data.cartaoPostagem || {};
  const exp = Date.parse(data.expiraEm) || Date.now() + 60 * 60 * 1000;
  tokenCache = { token: data.token, contrato: cp.contrato, dr: cp.dr, expira: exp };
  return tokenCache;
}

function numeroBR(v) {
  if (typeof v === "number") return v;
  return Number(String(v || "").replace(/\./g, "").replace(",", "."));
}

async function cotarServico(tk, s, destino, dim) {
  const cod = s.cod();
  const h = { Authorization: "Bearer " + tk.token, Accept: "application/json" };
  const qp = new URLSearchParams({ cepOrigem: CEP_ORIGEM, cepDestino: destino, psObjeto: String(dim.psObjeto), tpObjeto: "2",
    comprimento: String(dim.comprimento), largura: String(dim.largura), altura: String(dim.altura) });
  if (tk.contrato) qp.set("nuContrato", String(tk.contrato));
  if (tk.dr) qp.set("nuDR", String(tk.dr));
  const qz = new URLSearchParams({ cepOrigem: CEP_ORIGEM, cepDestino: destino });
  const [preco, prazo] = await Promise.all([
    chamar(API + "/preco/v1/nacional/" + cod + "?" + qp, { headers: h }),
    chamar(API + "/prazo/v1/nacional/" + cod + "?" + qz, { headers: h }).catch(() => null)
  ]);
  const valor = numeroBR(preco.pcFinal);
  if (!(valor > 0)) throw new Error("Preço inválido dos Correios: " + JSON.stringify(preco).slice(0, 200));
  const dias = prazo && Number(prazo.prazoEntrega);
  return { id: s.id, nome: s.nome, valor: +valor.toFixed(2), prazo: dias > 0 ? String(dias + DIAS_PREPARO) : null, fonte: "correios" };
}

// ===== Cache de cotações: memória + banco Upstash (se estiver ligado) =====
const memoria = new Map();
const URL_DB = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN_DB = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
async function redis(cmd) {
  if (!URL_DB || !TOKEN_DB) return null;
  try {
    const r = await fetch(URL_DB.replace(/\/$/, ""), { method: "POST",
      headers: { Authorization: "Bearer " + TOKEN_DB, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
    return r.ok ? (await r.json()).result : null;
  } catch (e) { return null; }
}
async function lerCache(chave) {
  const m = memoria.get(chave);
  if (m && m.ate > Date.now()) return m.v;
  const raw = await redis(["GET", "frete:" + chave]);
  if (!raw) return null;
  try { const v = JSON.parse(raw); memoria.set(chave, { v, ate: Date.now() + CACHE_SEG * 1000 }); return v; } catch (e) { return null; }
}
async function gravarCache(chave, v) {
  memoria.set(chave, { v, ate: Date.now() + CACHE_SEG * 1000 });
  if (memoria.size > 500) memoria.delete(memoria.keys().next().value);
  await redis(["SET", "frete:" + chave, JSON.stringify(v), "EX", String(CACHE_SEG)]);
}

// Retorna { uf, opts: [{ id, nome, valor, prazo, fonte }] } ou null se o CEP for inválido.
// Nunca lança erro: qualquer falha dos Correios cai na tabela de reserva.
async function calcularFrete(cep, unidades) {
  const destino = limparCep(cep), uf = ufDoCep(cep);
  if (!destino || !uf) return null;
  const un = Math.min(50, Math.max(1, parseInt(unidades, 10) || 1));
  const base = reserva(uf, un);
  const cred = credenciais();
  if (!cred) return { uf, opts: base };

  const chave = destino + ":" + un;
  const salvo = await lerCache(chave);
  if (salvo) return { uf, opts: salvo };

  // Pedido dividido em embalagens de até PACOTE.porEmbalagem chaveiros; cada embalagem é um envio.
  const cheias = Math.floor(un / PACOTE.porEmbalagem), resto = un % PACOTE.porEmbalagem;
  const tamanhos = [];
  if (cheias) tamanhos.push([PACOTE.porEmbalagem, cheias]);
  if (resto) tamanhos.push([resto, 1]);
  let tk;
  try { tk = await token(cred); }
  catch (e) { console.error("FRETE token falhou", e.message, JSON.stringify(e.detalhe || "").slice(0, 300)); return { uf, opts: base }; }

  const miniPode = un * PRECO_PRODUTO <= MINI_VALOR_MAX && dimensoes(Math.min(un, PACOTE.porEmbalagem), [0, 0, 0]).psObjeto <= MINI_PESO_MAX_G;
  const servicos = SERVICOS.filter(s => !s.soCorreios || miniPode);
  const res = await Promise.all(servicos.map(async (s) => {
    const reservaS = base.find(b => b.id === s.id) || null;
    try {
      const partes = await Promise.all(tamanhos.map(([n]) => cotarServico(tk, s, destino, dimensoes(n, s.min))));
      const valor = partes.reduce((soma, o, k) => soma + o.valor * tamanhos[k][1], 0);
      return Object.assign({}, partes[0], { valor: +valor.toFixed(2) });
    } catch (e) {
      if (e.status === 401 || e.status === 403) tokenCache = null;
      console.error("FRETE", s.nome, "falhou", e.message, JSON.stringify(e.detalhe || "").slice(0, 300));
      return reservaS;
    }
  }));
  // prazo dos Correios faltando: usa o da tabela (Mini Envios sem prazo usa o do PAC)
  const prazoReserva = id => (base.find(b => b.id === id) || base[0]).prazo;
  const opts = res.filter(Boolean).map(o => (o.prazo ? o : Object.assign({}, o, { prazo: prazoReserva(o.id) })));
  if (opts.filter(o => o.id !== "mini").every(o => o.fonte === "correios")) await gravarCache(chave, opts);
  return { uf, opts };
}

module.exports = { calcularFrete, ufDoCep, limparCep, credenciais, token, dimensoes, PACOTE, SERVICOS, CEP_ORIGEM };
