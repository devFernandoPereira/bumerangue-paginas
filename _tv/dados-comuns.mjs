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
  const limite = Date.now() - (n.maxHoras ?? 24) * 3600_000;
  const itens = [];
  for (const bloco of xml.split(/<item[\s>]/).slice(1)) {
    const titulo = textoDe(bloco, 'title')
      .replace(/\s+-\s+globoesporte\.com$/i, '')
      .replace(/[;:]\s*(VÍDEOS?|FOTOS?|AO VIVO)$/i, '')
      .trim();
    const resumo = resumoDe(bloco);
    const quando = Date.parse(textoDe(bloco, 'pubDate'));
    if (!titulo || titulo.length > 140 || !Number.isFinite(quando) || quando < limite) continue;
    const tudo = `${titulo} ${resumo}`;
    if (bloqueada(tudo, ruins) || (n.bloquearPolitica && bloqueada(tudo, POLITICA))) continue;
    const item = { titulo, resumo, fonte: f.nome, assunto: f.assunto, cor: f.cor, emoji: f.emoji, quando: new Date(quando).toISOString() };
    const foto = f.fotos ? fotoDe(bloco) : null;
    if (foto && /^https:\/\/[^"\\\s]+$/.test(foto)) {
      item.foto = foto;
      item.creditoFoto = f.creditoFoto ?? `Foto: ${f.nome}`;
    }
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
