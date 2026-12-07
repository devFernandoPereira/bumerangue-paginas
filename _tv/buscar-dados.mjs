// Busca notícias, cotação e clima para as TVs e grava tv/<id>/dados.json.
// Roda no GitHub Actions do repositório de páginas (algumas vezes por dia; o GitHub atrasa e pula horários) ou à mão: node _tv/buscar-dados.mjs
// Sem dependências: só Node 20+. Copiado para publicar/_tv/ pelo `npm run tv`; o original fica em src/tv/.
//
// Entre uma rodada e outra, a própria TV busca clima, cotação e as fontes com "direto": true (ver tv.html).
//
// Regra de ouro: se uma fonte falhar, reaproveita o que já estava publicado. A TV nunca fica sem nada.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { lerNoticias, intercalar, URL_COTACAO, lerCotacao, urlClima, lerClima } from './dados-comuns.mjs';

const RAIZ = path.resolve(process.argv[2] ?? '.');
const SITE = 'https://bumerangue.net.br';
const AGENTE = 'bumerangue-tv/1.0 (+https://bumerangue.net.br)';

async function buscar(url, tipo = 'text') {
  const r = await fetch(url, { headers: { 'user-agent': AGENTE }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return tipo === 'json' ? r.json() : r.text();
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
  const porFonte = [];
  let falhas = 0;
  for (const f of n.fontes ?? []) {
    try {
      porFonte.push(lerNoticias(await buscar(f.url), f, n));
    } catch (e) {
      falhas++;
      console.warn(`  notícias: ${e.message}`);
    }
  }
  const itens = intercalar(porFonte);
  if (!itens.length && falhas) throw new Error('nenhuma fonte de notícia respondeu');
  for (const item of itens) {
    if (!item.foto) continue;
    try {
      item.foto = await baixarFoto(item.foto, pastaFotos);
    } catch (e) {
      console.warn(`  foto: ${e.message}`);
      delete item.foto;
      delete item.creditoFoto;
    }
  }
  // Apaga fotos de notícias que já saíram da lista.
  if (fs.existsSync(pastaFotos)) {
    const usadas = new Set(itens.map((i) => i.foto && path.basename(i.foto)));
    for (const a of fs.readdirSync(pastaFotos)) if (!usadas.has(a)) fs.rmSync(path.join(pastaFotos, a));
  }
  return { em: new Date().toISOString(), itens };
}

const cotacao = async () => lerCotacao(await buscar(URL_COTACAO, 'json'));
const clima = async (cfg) => lerClima(await buscar(urlClima(cfg.cidade), 'json'), cfg);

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
  h.update(fs.readFileSync(new URL('./dados-comuns.mjs', import.meta.url)));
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
