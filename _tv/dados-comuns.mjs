// Leitura das notícias, da cotação e do clima. Usado nos dois lados: pelo robô (buscar-dados.mjs, no GitHub) e pela
// página da TV (tv.html), que busca direto o que a fonte deixa. Por isso aqui só entra código que roda nos dois.

// Palavras que tiram a notícia da TV (comparadas sem acento e em minúsculas, no começo da palavra).
const RUINS = [
  'morre', 'morte', 'morto', 'morta', 'mata', 'matou', 'assassin', 'homicid', 'feminicid', 'latrocin', 'estupr',
  'tragedia', 'acidente', 'atropel', 'capot', 'colisao', 'batida', 'tiro', 'baleado', 'baleada', 'crime', 'criminos',
  'preso', 'presa', 'prisao', 'roubo', 'rouba', 'assalt', 'furto', 'furta', 'violencia', 'abuso', 'cadaver', 'corpo',
  'suicid', 'sequestr', 'trafic', 'droga', 'facada', 'esfaque', 'agress', 'ferid', 'desaparec',
  'velorio', 'enterr', 'luto', 'policia', 'detid', 'suspeit', 'atear', 'incendi', 'investigad', 'denuncia', 'golpe', 'fraude', 'vitima', 'guerra', 'ataque', 'bomba', 'explos',
  'pedofil', 'abusad', 'overdose', 'afoga', 'soterr', 'desabamento', 'chacina',
];
const POLITICA = [
  'lula', 'bolsonaro', 'eleic', 'eleitor', 'candidat', 'partido', 'stf', 'congresso', 'senado', 'senador', 'deputad',
  'ministr', 'planalto', 'impeachment', 'pt ', 'pl ', 'psdb', 'governo federal', 'trump', 'oposicao', 'cpi',
];

const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const bloqueada = (texto, lista) => {
  const t = ` ${semAcento(texto).replace(/[^a-z0-9 ]/g, ' ')} `;
  return lista.some((p) => t.includes(` ${semAcento(p)}`));
};

function textoDe(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  if (!m) return '';
  return m[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const decodificar = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');

/** Resumo: o subtítulo do g1 ou o primeiro parágrafo da descrição (Agência Brasil), com até ~230 letras. */
function resumoDe(bloco) {
  let t = textoDe(bloco, 'atom:subtitle');
  if (!t) {
    const m = bloco.match(/<description[^>]*>([\s\S]*?)<\/description>/);
    if (m) {
      const html = decodificar(m[1]).split(/<h3|Notícias relacionadas/i)[0];
      t = decodificar(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    }
  }
  if (t.length <= 230) return t;
  const corte = t.slice(0, 230);
  const ponto = corte.lastIndexOf('. ');
  return ponto > 120 ? corte.slice(0, ponto + 1) : `${corte.slice(0, corte.lastIndexOf(' '))}…`;
}

/** Foto da notícia: só de fontes com licença aberta ("fotos": true no tv.json, ex.: Agência Brasil, CC BY). */
function fotoDe(bloco) {
  const m =
    bloco.match(/<imagem-destaque>\s*([^<\s]+)\s*<\/imagem-destaque>/) ??
    bloco.match(/<enclosure[^>]+url="([^"]+)"[^>]*type="image/) ??
    bloco.match(/<media:content[^>]+url="([^"]+)"/);
  return m ? decodificar(m[1]) : null;
}

/** Notícias boas de uma fonte (a foto vem com o endereço original). */
export function lerNoticias(xml, f, n) {
  const ruins = [...RUINS, ...(n.palavrasBloqueadas ?? [])];
  const horas = f.maxHoras ?? n.maxHoras ?? 24;
  const limite = Date.now() - horas * 3600_000;
  // Busca do Google Notícias: o título vem "Manchete - Site" e a descrição só repete o título.
  const google = /^https:\/\/news\.google\.com\//.test(f.url ?? '');
  const itens = [];
  for (const bloco of xml.split(/<item[\s>]/).slice(1)) {
    let titulo = textoDe(bloco, 'title')
      .replace(/\s+-\s+globoesporte\.com$/i, '')
      .replace(/[;:]\s*(VÍDEOS?|FOTOS?|AO VIVO)$/i, '')
      .trim();
    let fonte = f.nome;
    let resumo = resumoDe(bloco);
    if (google) {
      const site = textoDe(bloco, 'source') || titulo.slice(titulo.lastIndexOf(' - ') + 3);
      if (site && titulo.endsWith(` - ${site}`)) titulo = titulo.slice(0, -(site.length + 3)).trim();
      if (site) fonte = site.slice(0, 40);
      resumo = '';
    }
    const quando = Date.parse(textoDe(bloco, 'pubDate'));
    if (!titulo || titulo.length > 140 || !Number.isFinite(quando) || quando < limite) continue;
    const tudo = `${titulo} ${resumo}`;
    if (bloqueada(tudo, ruins) || (n.bloquearPolitica && bloqueada(tudo, POLITICA))) continue;
    const item = { titulo, resumo, fonte, assunto: f.assunto, cor: f.cor, emoji: f.emoji, quando: new Date(quando).toISOString() };
    const foto = f.fotos ? fotoDe(bloco) : null;
    if (foto && /^https:\/\/[^"\\\s]+$/.test(foto)) {
      item.foto = foto;
      item.creditoFoto = f.creditoFoto ?? `Foto: ${f.nome}`;
    }
    if (f.maxHoras) item.horas = horas;
    itens.push(item);
    if (itens.length >= (n.maxPorFonte ?? 12)) break;
  }
  return itens;
}

/** Tira repetidas e intercala os assuntos, para a TV não passar dez de futebol seguidas. */
export function intercalar(porFonte) {
  const vistos = new Set();
  const listas = porFonte.map((l) => l.filter((i) => {
    const chave = semAcento(i.titulo);
    return !vistos.has(chave) && vistos.add(chave);
  }));
  const itens = [];
  for (let i = 0; listas.some((l) => i < l.length); i++) for (const l of listas) if (l[i]) itens.push(l[i]);
  return itens;
}

export const URL_COTACAO = 'https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL';

export function lerCotacao(j) {
  const moeda = (m) => ({ valor: Number(m.bid), variacao: Number(m.pctChange) });
  return { em: new Date().toISOString(), dolar: moeda(j.USDBRL), euro: moeda(j.EURBRL) };
}

// Brasil sem horário de verão: hora local = UTC-3 (Cabreúva e região).
const diaLocal = (iso) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10);
const horaLocal = (iso) => new Date(Date.parse(iso) - 3 * 3600_000).getUTCHours();

export const urlClima = ({ lat, lon }) => `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`;

export function lerClima(j, cfg) {
  const serie = j.properties.timeseries;
  const agora = serie[0];
  const hoje = diaLocal(new Date().toISOString());
  const amanha = diaLocal(new Date(Date.now() + 86400_000).toISOString());
  const dia = (d) => {
    const pts = serie.filter((p) => diaLocal(p.time) === d);
    const temps = pts.map((p) => p.data.instant.details.air_temperature);
    // Chuva no horário útil (7h–21h), somando a previsão de hora em hora.
    const chuva = pts
      .filter((p) => horaLocal(p.time) >= 7 && horaLocal(p.time) <= 21)
      .reduce((s, p) => s + (p.data.next_1_hours?.details?.precipitation_amount ?? 0), 0);
    const meio = pts.find((p) => horaLocal(p.time) === 12) ?? pts[0];
    return {
      max: temps.length ? Math.round(Math.max(...temps)) : null,
      min: temps.length ? Math.round(Math.min(...temps)) : null,
      chuvaMm: Math.round(chuva * 10) / 10,
      simbolo: meio?.data.next_6_hours?.summary?.symbol_code ?? meio?.data.next_1_hours?.summary?.symbol_code ?? null,
    };
  };
  const am = dia(amanha);
  return {
    em: new Date().toISOString(),
    cidade: cfg.cidade.nome,
    agora: {
      temp: Math.round(agora.data.instant.details.air_temperature),
      simbolo: agora.data.next_1_hours?.summary?.symbol_code ?? null,
    },
    hoje: dia(hoje),
    amanha: am,
    chuvaAmanha: am.chuvaMm >= 2,
    credito: 'Dados de clima: MET Norway',
  };
}

// ---------- planilha de produtos (Google Planilhas "Publicar na Web") ----------
// O lojista cuida sozinho: cada linha é um produto. Colunas (a ordem não importa, acento e maiúscula também não):
//   Produto | Preço | Parcelado | Detalhe | Etiqueta | Foto | Mostrar
// "Mostrar" com NÃO, VENDIDO, ESGOTADO, RESERVADO ou OCULTO tira o produto da vitrine e da TV.
// "Foto": link de foto do Google Drive (compartilhada como "qualquer pessoa com o link") ou de imagem https.

/** Link da planilha (publicado na Web, ou o link normal de compartilhar) → endereço do CSV. */
export function urlPlanilha(link) {
  const s = String(link || '').trim();
  let m = s.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/e\/([\w-]+)\/pub(?:html)?(?:\?(.*))?/);
  if (m) {
    const gid = (m[2] || '').match(/(?:^|&)gid=(\d+)/);
    return `https://docs.google.com/spreadsheets/d/e/${m[1]}/pub?output=csv${gid ? `&gid=${gid[1]}` : ''}`;
  }
  m = s.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/);
  if (m) {
    const gid = s.match(/[#&?]gid=(\d+)/);
    return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid[1]}` : ''}`;
  }
  // Arquivo nosso ao lado da TV (ex.: "vitrine.csv", da TV de demonstração da Bumerangue)
  if (/^[\w-]+\.csv$/.test(s)) return s;
  return null;
}

/** CSV (como o Google exporta: vírgula, aspas duplas, quebra de linha dentro de aspas) → linhas de células. */
export function lerCsv(texto) {
  const linhas = [];
  let linha = [], cel = '', aspas = false;
  const t = String(texto).replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') { cel += '"'; i++; }
      else if (c === '"') aspas = false;
      else cel += c;
    } else if (c === '"') aspas = true;
    else if (c === ',') { linha.push(cel); cel = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      linha.push(cel); linhas.push(linha); linha = []; cel = '';
    } else cel += c;
  }
  if (cel || linha.length) { linha.push(cel); linhas.push(linha); }
  return linhas;
}

/** Link de foto → endereço de imagem que abre no navegador (Drive vira miniatura grande). Inválido → ''. */
export function urlFoto(link) {
  const s = String(link || '').trim();
  const drive = s.match(/^https:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=|thumbnail\?(?:[^#]*&)?id=)([\w-]{20,})/);
  if (drive) return `https://drive.google.com/thumbnail?id=${drive[1]}&sz=w1000`;
  return /^https:\/\/[^\s"'<>\\]+$/.test(s) ? s : '';
}

const COLUNAS = {
  nome: ['produto', 'nome', 'modelo', 'item'],
  preco: ['preco', 'valor', 'preco a vista'],
  parcelado: ['parcelado', 'parcelamento', 'parcelas'],
  detalhe: ['detalhe', 'detalhes', 'descricao', 'obs', 'observacao'],
  etiqueta: ['etiqueta', 'destaque', 'selo'],
  foto: ['foto', 'imagem', 'link da foto'],
  mostrar: ['mostrar', 'status', 'situacao', 'mostrar?'],
};
const ESCONDE = /^(nao|n|vendid|esgotad|reservad|ocult|sem estoque)/;

/** CSV da planilha → [{ nome, preco, parcelado, detalhe, etiqueta, foto }], na ordem da planilha (no máximo 60). */
export function lerPlanilha(csv) {
  const linhas = lerCsv(csv).filter((l) => l.some((c) => c.trim()));
  if (!linhas.length) return [];
  const chave = (s) => semAcento(s).replace(/[^a-z ?]/g, ' ').replace(/\s+/g, ' ').trim();
  const cab = linhas[0].map(chave);
  const col = {};
  for (const [campo, nomes] of Object.entries(COLUNAS)) col[campo] = cab.findIndex((c) => nomes.includes(c));
  if (col.nome < 0) return [];
  const pega = (l, campo) => (col[campo] >= 0 ? String(l[col[campo]] || '').trim().slice(0, 120) : '');
  const itens = [];
  for (const l of linhas.slice(1)) {
    const nome = pega(l, 'nome');
    if (!nome || ESCONDE.test(semAcento(pega(l, 'mostrar')))) continue;
    itens.push({ nome, preco: pega(l, 'preco'), parcelado: pega(l, 'parcelado'), detalhe: pega(l, 'detalhe'),
      etiqueta: pega(l, 'etiqueta'), foto: urlFoto(pega(l, 'foto')) });
    if (itens.length >= 60) break;
  }
  return itens;
}
