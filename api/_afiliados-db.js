// Banco de dados do sistema de afiliados (Upstash Redis, plano gratuito, ligado pela própria Vercel).
// Arquivos em /api que começam com "_" não viram endereço público: este é só um ajudante.
//
// Variáveis de ambiente (a Vercel cria as duas primeiras sozinha ao conectar o Upstash em Storage):
//   KV_REST_API_URL / KV_REST_API_TOKEN   (ou UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN)
//   ADMIN_SENHA                            senha do painel de afiliados
//   COMISSAO_PADRAO                        percentual padrão, ex. 10 (opcional, padrão 10)

const PRECO = 67.90;
const CORES = ["preto", "branco", "vinho", "laranja"];

const URL_DB = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN_DB = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

function dbConfigurado() { return !!(URL_DB && TOKEN_DB); }

// Executa vários comandos Redis de uma vez. Ex.: db([["INCR","x"],["HGET","h","f"]])
async function db(comandos) {
  if (!dbConfigurado()) throw new Error("SEM_BANCO");
  const r = await fetch(URL_DB.replace(/\/$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN_DB, "Content-Type": "application/json" },
    body: JSON.stringify(comandos)
  });
  if (!r.ok) throw new Error("Banco respondeu " + r.status);
  const out = await r.json();
  return out.map(function (x) { if (x.error) throw new Error(x.error); return x.result; });
}

// Código do afiliado: letras, números, hífen. Sempre em maiúsculas.
function limparCodigo(c) {
  const s = String(c || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 30);
  return s.length >= 2 ? s : null;
}

function comissaoPadrao() {
  const n = Number(process.env.COMISSAO_PADRAO);
  return n > 0 && n < 100 ? n : 10;
}

async function buscarAfiliado(codigo) {
  const [raw] = await db([["HGET", "af:lista", codigo]]);
  return raw ? JSON.parse(raw) : null;
}

// Subtotal dos produtos recalculado no servidor (comissão não incide sobre o frete).
function subtotalProdutos(itens) {
  let un = 0;
  Object.entries(itens || {}).forEach(function ([cor, q]) {
    if (CORES.includes(cor) && Number.isInteger(q) && q > 0 && q <= 50) un += q;
  });
  return { unidades: un, subtotal: +(un * PRECO).toFixed(2) };
}

// Identifica "a mesma compra": nome do comprador + cores e quantidades (vale para cartão e Pix).
function assinaturaCompra(comprador, itens) {
  const quem = String((comprador && comprador.nome) || "").trim().toLowerCase().replace(/\s+/g, " ");
  const oque = Object.keys(itens || {}).sort().map(function (k) { return k + ":" + itens[k]; }).join(",");
  return require("crypto").createHash("sha1").update(quem + "#" + oque).digest("hex").slice(0, 16);
}

// Registra uma venda indicada como "pendente". Quem confirma é a dona da loja, no painel.
// Nunca derruba o checkout: qualquer erro aqui é só registrado no log.
async function registrarVenda({ codigo, pedido, metodo, itens, total, comprador }) {
  try {
    const c = limparCodigo(codigo);
    if (!c || !pedido) return null;
    const af = await buscarAfiliado(c);
    if (!af) return null;
    const { unidades, subtotal } = subtotalProdutos(itens);
    if (!unidades) return null;
    const pct = Number(af.comissao) || comissaoPadrao();
    const venda = {
      pedido, codigo: c, data: new Date().toISOString(), metodo,
      unidades, subtotal, total: Number(total) || null,
      percentual: pct, comissao: +(subtotal * pct / 100).toFixed(2),
      comprador: String((comprador && comprador.nome) || "").slice(0, 80),
      status: "pendente", comissaoPaga: false
    };
    // Mesma pessoa, mesmos produtos, mesmo afiliado nas últimas 2 horas = nova tentativa do mesmo pedido
    // (ex.: abriu o pagamento, voltou e abriu de novo). A venda anterior, se ainda pendente, é trocada por esta.
    const chaveTentativa = "af:tentativa:" + c + ":" + assinaturaCompra(comprador, itens);
    const [anterior] = await db([["GET", chaveTentativa]]);
    if (anterior && anterior !== pedido) {
      const [rawAnt] = await db([["HGET", "af:vendas", anterior]]);
      if (rawAnt && JSON.parse(rawAnt).status === "pendente") {
        await db([["HDEL", "af:vendas", anterior]]);
        console.log("VENDA_AFILIADO_REPETIDA", c, anterior, "->", pedido);
      }
    }
    await db([["HSETNX", "af:vendas", pedido, JSON.stringify(venda)], ["SET", chaveTentativa, pedido, "EX", 7200]]);
    console.log("VENDA_AFILIADO", c, pedido, subtotal);
    return venda;
  } catch (e) {
    console.log("VENDA_AFILIADO_ERRO", codigo, pedido, e.message);
    return null;
  }
}

module.exports = { db, dbConfigurado, limparCodigo, comissaoPadrao, buscarAfiliado, subtotalProdutos, registrarVenda };
