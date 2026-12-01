// Busca notícias, cotação e clima para as TVs e grava tv/<id>/dados.json.
// Roda no GitHub Actions do repositório de páginas (a cada 15 min) ou à mão: node _tv/buscar-dados.mjs
// Sem dependências: só Node 20+. Copiado para publicar/_tv/ pelo `npm run tv`; o original fica em src/tv/.
//
// Regra de ouro: se uma fonte falhar, reaproveita o que já estava publicado. A TV nunca fica sem nada.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const RAIZ = path.resolve(process.argv[2] ?? '.');
const SITE = 'https://bumerangue.net.br';
const AGENTE = 'bumerangue-tv/1.0 (+https://bumerangue.net.br)';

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

async function buscar(url, tipo = 'text') {
  const r = await fetch(url, { headers: { 'user-agent': AGENTE }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return tipo === 'json' ? r.json() : r.text();
}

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

/** Baixa a foto para tv/<id>/fotos/: abre rápido na TV, fica no cache do navegador e não depende do site deles. */
async function baixarFoto(url, pastaFotos) {
  const nome = `${crypto.createHash('sha1').update(url).digest('hex').slice(0, 16)}.jpg`;
  const destino = path.join(pastaFotos, nome);
  if (!fs.existsSync(destino)) {
    const r = await fetch(url, { headers: { 'user-agent': AGENTE }, signal: AbortSignal.timeout(20000) });
    if (!r.ok || !(r.headers.get('content-type') ?? '').startsWith('image/')) throw new Error(`foto HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 2_000_000) throw new Error('foto grande demais');
    fs.mkdirSync(pastaFotos, { recursive: true });
    fs.writeFileSync(destino, buf);
  }
  return `fotos/${nome}`;
}

async function noticias(cfg, pasta) {
  const pastaFotos = path.join(pasta, 'fotos');
  const n = cfg.noticias ?? {};
  const ruins = [...RUINS, ...(n.palavrasBloqueadas ?? [])];
  const limite = Date.now() - (n.maxHoras ?? 24) * 3600_000;
  const porFonte = [];
  const vistos = new Set();
  let falhas = 0;
  for (const f of n.fontes ?? []) {
    try {
      const xml = await buscar(f.url);
      const daFonte = [];
      porFonte.push(daFonte);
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
        const chave = semAcento(titulo);
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        const item = { titulo, resumo, fonte: f.nome, assunto: f.assunto, cor: f.cor, emoji: f.emoji, quando: new Date(quando).toISOString() };
        const urlFoto = f.fotos ? fotoDe(bloco) : null;
        if (urlFoto) {
          try {
            item.foto = await baixarFoto(urlFoto, pastaFotos);
            item.creditoFoto = f.creditoFoto ?? `Foto: ${f.nome}`;
          } catch (e) {
            console.warn(`  foto: ${e.message}`);
          }
        }
        daFonte.push(item);
        if (daFonte.length >= (n.maxPorFonte ?? 12)) break;
      }
    } catch (e) {
      falhas++;
      console.warn(`  notícias: ${e.message}`);
    }
  }
  // Intercala os assuntos (região, economia, esporte...) para a TV não passar dez de futebol seguidas.
  const itens = [];
  for (let i = 0; porFonte.some((l) => i < l.length); i++) for (const l of porFonte) if (l[i]) itens.push(l[i]);
  if (!itens.length && falhas) throw new Error('nenhuma fonte de notícia respondeu');
  // Apaga fotos de notícias que já saíram da lista.
  if (fs.existsSync(pastaFotos)) {
    const usadas = new Set(itens.map((i) => i.foto && path.basename(i.foto)));
    for (const a of fs.readdirSync(pastaFotos)) if (!usadas.has(a)) fs.rmSync(path.join(pastaFotos, a));
  }
  return { em: new Date().toISOString(), itens };
}

async function cotacao() {
  const j = await buscar('https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL', 'json');
  const moeda = (m) => ({ valor: Number(m.bid), variacao: Number(m.pctChange) });
  return { em: new Date().toISOString(), dolar: moeda(j.USDBRL), euro: moeda(j.EURBRL) };
}

// Brasil sem horário de verão: hora local = UTC-3 (Cabreúva e região).
const diaLocal = (iso) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10);
const horaLocal = (iso) => new Date(Date.parse(iso) - 3 * 3600_000).getUTCHours();

async function clima(cfg) {
  const { lat, lon } = cfg.cidade;
  const j = await buscar(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`, 'json');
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

function versao(pasta) {
  // Muda quando trocamos a página, a configuração ou um anúncio: a TV percebe e recarrega sozinha.
  const h = crypto.createHash('sha1');
  const arquivos = ['index.html', 'config.json'];
  const anuncios = path.join(pasta, 'anuncios');
  if (fs.existsSync(anuncios)) for (const a of fs.readdirSync(anuncios).sort()) arquivos.push(path.join('anuncios', a));
  for (const a of arquivos) {
    const p = path.join(pasta, a);
    if (fs.existsSync(p)) h.update(a).update(fs.readFileSync(p));
  }
  return h.digest('hex').slice(0, 12);
}

async function anterior(id) {
  try {
    return await buscar(`${SITE}/tv/${id}/dados.json?t=${Date.now()}`, 'json');
  } catch {
    return {};
  }
}

async function main() {
  const base = path.join(RAIZ, 'tv');
  if (!fs.existsSync(base)) return console.log('Nenhuma TV em tv/.');
  for (const id of fs.readdirSync(base)) {
    const pasta = path.join(base, id);
    const arqCfg = path.join(pasta, 'config.json');
    if (!fs.existsSync(arqCfg)) continue;
    const cfg = JSON.parse(fs.readFileSync(arqCfg, 'utf8'));
    console.log(`TV ${id}`);
    let velho = null;
    const parte = async (nome, fn) => {
      try {
        return await fn();
      } catch (e) {
        console.warn(`  ${nome} falhou (${e.message}); usando o que já estava publicado`);
        velho ??= await anterior(id);
        return velho[nome] ?? null;
      }
    };
    const dados = {
      versao: versao(pasta),
      geradoEm: new Date().toISOString(),
      noticias: await parte('noticias', () => noticias(cfg, pasta)),
      cotacao: await parte('cotacao', () => cotacao()),
      clima: await parte('clima', () => clima(cfg)),
    };
    fs.writeFileSync(path.join(pasta, 'dados.json'), JSON.stringify(dados));
    console.log(`  ${dados.noticias?.itens.length ?? 0} notícias, cotação ${dados.cotacao ? 'ok' : '—'}, clima ${dados.clima ? 'ok' : '—'}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
