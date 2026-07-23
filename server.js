// Radar de Clientes — servidor local
// Busca PMEs bem avaliadas no Google (via Serper API), qualifica quem não tem
// site (ou tem site desatualizado) e organiza os leads para contato.

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const LEADS_PATH = path.join(DATA_DIR, 'leads.json');
const VAGAS_PATH = path.join(DATA_DIR, 'vagas.json');
const PORT = process.env.PORT || 3010;

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------- utilidades

function lerJson(arquivo, padrao) {
  try {
    return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch {
    return padrao;
  }
}

function salvarJson(arquivo, dados) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2), 'utf8');
}

const TEMPLATE_PADRAO =
  'Olá! Encontrei a *{empresa}* no Google — nota {nota} com {avaliacoes} avaliações, parabéns pelo trabalho! 👏\n\n' +
  'Sou da Cross Design Studio. Preparei uma prévia de como poderia ficar o site de vocês — ' +
  'posso te mandar um vídeo rápido (1 min) mostrando?';

const VAGA_ASSUNTO_PADRAO = 'Candidatura: {titulo} — {empresa}';
const VAGA_CORPO_PADRAO =
  'Olá!\n\nVi a vaga de *{titulo}* na {empresa} e tenho grande interesse em concorrer — ' +
  'atuo como {cargo} nível {nivel}.\n\nSegue meu currículo em anexo. Fico à disposição para conversar!\n\nAbraço,';

function lerConfig() {
  return {
    serperApiKey: '',
    apifyApiKey: '',
    template: TEMPLATE_PADRAO,
    vagaTemplateAssunto: VAGA_ASSUNTO_PADRAO,
    vagaTemplateCorpo: VAGA_CORPO_PADRAO,
    ...lerJson(CONFIG_PATH, {}),
  };
}

function lerLeads() {
  return lerJson(LEADS_PATH, []);
}

function lerVagas() {
  return lerJson(VAGAS_PATH, []);
}

// Executa tarefas assíncronas com limite de concorrência
async function emLotes(itens, limite, fn) {
  const resultados = [];
  let i = 0;
  async function operario() {
    while (i < itens.length) {
      const idx = i++;
      resultados[idx] = await fn(itens[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limite, itens.length) }, operario));
  return resultados;
}

// ------------------------------------------------------------------- Serper

async function serper(endpoint, corpo, apiKey) {
  const resp = await fetch(`https://google.serper.dev${endpoint}`, {
    method: 'POST',
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(20000),
  });
  if (resp.status === 401 || resp.status === 403) {
    throw new Error('Chave da Serper API inválida ou sem créditos. Confira em serper.dev → API Key.');
  }
  if (!resp.ok) {
    throw new Error(`Serper API respondeu com erro ${resp.status}.`);
  }
  return resp.json();
}

// -------------------------------------------------------- análise do site

const DOMINIOS_SOCIAIS = [
  'instagram.com', 'facebook.com', 'm.facebook.com', 'fb.com',
  'wa.me', 'api.whatsapp.com', 'whatsapp.com', 'chat.whatsapp.com',
  'linktr.ee', 'beacons.ai', 'taplink.cc', 'lnk.bio', 'linklist.bio',
  'bio.link', 'ifood.com.br', 'tiktok.com',
];

const DOMINIOS_GRATUITOS = [
  'wixsite.com', 'blogspot.com', 'wordpress.com', 'webnode.com',
  'webnode.page', 'weebly.com', 'yolasite.com', 'site123.me', 'ueniweb.com',
];

function dominioDe(url) {
  try {
    return new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// Classifica o site da empresa. Retorna { situacao, sinais, site }
// situacao: SEM_SITE | SOCIAL | FORA_DO_AR | DESATUALIZADO | OK
async function analisarSite(urlOriginal) {
  if (!urlOriginal) {
    return { situacao: 'SEM_SITE', sinais: ['Empresa não tem nenhum site cadastrado no Google'], site: null };
  }

  const dominio = dominioDe(urlOriginal);

  if (dominio === 'business.site' || dominio === 'negocio.site' || dominio.endsWith('.business.site') || dominio.endsWith('.negocio.site')) {
    return {
      situacao: 'SEM_SITE',
      sinais: ['Usava o site gratuito do Google Meu Negócio, que foi DESATIVADO pelo Google em 2024 — o link está morto'],
      site: urlOriginal,
    };
  }

  if (DOMINIOS_SOCIAIS.some((d) => dominio === d || dominio.endsWith(`.${d}`))) {
    return {
      situacao: 'SOCIAL',
      sinais: [`Não tem site próprio — o "site" cadastrado é ${dominio} (rede social / link agregador)`],
      site: urlOriginal,
    };
  }

  const url = urlOriginal.startsWith('http') ? urlOriginal : `https://${urlOriginal}`;
  let resp, html;
  try {
    resp = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36' },
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) {
      return { situacao: 'FORA_DO_AR', sinais: [`Site fora do ar (erro ${resp.status})`], site: url };
    }
    html = await resp.text();
  } catch {
    return { situacao: 'FORA_DO_AR', sinais: ['Site não carrega (domínio expirado ou servidor fora do ar)'], site: url };
  }

  const sinais = [];
  let pontos = 0;
  const urlFinal = resp.url || url;

  if (urlFinal.startsWith('http://')) {
    pontos += 2;
    sinais.push('Sem certificado de segurança (HTTPS) — o navegador marca como "não seguro"');
  }

  const dominioFinal = dominioDe(urlFinal);
  const gratuito = DOMINIOS_GRATUITOS.find((d) => dominioFinal === d || dominioFinal.endsWith(`.${d}`));
  if (gratuito) {
    pontos += 2;
    sinais.push(`Site em plataforma gratuita (${gratuito}) — sem domínio próprio`);
  }

  if (!/<meta[^>]+name=["']viewport["']/i.test(html)) {
    pontos += 3;
    sinais.push('Não é responsivo — o site quebra no celular (onde estão ~80% dos acessos)');
  }

  const anos = [...html.matchAll(/(?:©|&copy;|&#169;|copyright)[^0-9]{0,40}(20\d{2})/gi)].map((m) => Number(m[1]));
  if (anos.length) {
    const maisRecente = Math.max(...anos);
    if (maisRecente <= new Date().getFullYear() - 2) {
      pontos += 2;
      sinais.push(`Copyright parado em ${maisRecente} — site aparenta estar abandonado`);
    }
  }

  if (/jquery[/.-]1\.\d/i.test(html) || /\.swf["']/i.test(html) || /<frameset/i.test(html) || /<marquee/i.test(html)) {
    pontos += 3;
    sinais.push('Tecnologia obsoleta detectada (Flash, frames ou bibliotecas de 10+ anos atrás)');
  }

  const gerador = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/i);
  if (gerador && /frontpage|golive|dreamweaver|microsoft word/i.test(gerador[1])) {
    pontos += 3;
    sinais.push(`Feito em ferramenta descontinuada (${gerador[1].trim()})`);
  }

  if (/em constru[cç][aã]o|under construction|coming soon|em breve o nosso site/i.test(html)) {
    pontos += 3;
    sinais.push('Página "em construção" — o site nunca ficou pronto');
  }

  if (!/<meta[^>]+name=["']description["']/i.test(html)) {
    pontos += 1;
    sinais.push('Sem descrição para o Google (SEO básico ausente)');
  }

  if (html.length < 4000) {
    pontos += 1;
    sinais.push('Página quase vazia — parece um placeholder');
  }

  if (pontos >= 3) {
    return { situacao: 'DESATUALIZADO', sinais, site: urlFinal };
  }
  return { situacao: 'OK', sinais: sinais.length ? sinais : ['Site aparenta estar em ordem'], site: urlFinal };
}

// ----------------------------------------------------------- caça a e-mail

const REGEX_EMAIL = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

function filtrarEmails(texto) {
  const achados = texto.match(REGEX_EMAIL) || [];
  const invalidos = /\.(png|jpe?g|gif|webp|svg|css|js|woff2?)$|@(example|sentry|wixpress|sentry-next|schema|domain|email\.com|seudominio|localhost)|^(seuemail|seu-email|youremail|email|nome|name|exemplo|contato@contato)/i;
  return [...new Set(achados.map((e) => e.toLowerCase()))].filter((e) => !invalidos.test(e));
}

async function buscarEmailNoSite(siteUrl) {
  const base = new URL(siteUrl);
  const paginas = [siteUrl, new URL('/contato', base).href, new URL('/contact', base).href];
  for (const pagina of paginas) {
    try {
      const resp = await fetch(pagina, {
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) continue;
      const html = await resp.text();
      const mailto = html.match(/mailto:([^"'?\s>]+)/i);
      const candidatos = filtrarEmails((mailto ? mailto[1] + ' ' : '') + html);
      if (candidatos.length) return candidatos[0];
    } catch {
      /* tenta a próxima página */
    }
  }
  return null;
}

async function buscarEmailNoGoogle(empresa, cidade, apiKey) {
  try {
    const dados = await serper('/search', {
      q: `"${empresa}" ${cidade} email OR e-mail OR contato`,
      gl: 'br',
      hl: 'pt-br',
      num: 10,
    }, apiKey);
    const texto = (dados.organic || [])
      .map((r) => `${r.title || ''} ${r.snippet || ''}`)
      .join(' ');
    const candidatos = filtrarEmails(texto);
    return candidatos[0] || null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ leads

function telefoneParaWhatsApp(tel) {
  if (!tel) return null;
  let d = tel.replace(/\D/g, '');
  d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return d;
  return null;
}

function idDoLead(p) {
  if (p.cid) return String(p.cid);
  return crypto.createHash('sha1').update(`${p.title}|${p.address}`).digest('hex').slice(0, 12);
}

// -------------------------------------------------------------- vagas (LinkedIn)

// geoId do Brasil no LinkedIn — abrange o país inteiro (usuário quer "qualquer lugar do Brasil")
const GEO_ID_BRASIL = '106057199';

const NIVEL_LINKEDIN = {
  estagio: '1',
  junior: '2',
  pleno: '3',
  senior: '4',
  diretor: '5',
  executivo: '6',
};

// f_WT do LinkedIn: 1 presencial, 2 remoto, 3 híbrido
const MODALIDADE_LINKEDIN = { presencial: '1', remoto: '2', hibrido: '3' };

// Sem aspas, a busca do LinkedIn é "fuzzy" e traz vaga de qualquer área que
// compartilhe alguma palavra — mesmo problema que o usuário teve no Google.
// Colocamos cada termo (separado por OR/AND) entre aspas para virar busca exata.
function frasesExatas(cargo) {
  return cargo
    .split(/\s+(OR|AND)\s+/i)
    .map((parte) => {
      if (/^(OR|AND)$/i.test(parte)) return parte.toUpperCase();
      const termo = parte.trim().replace(/^"|"$/g, '');
      return termo.includes(' ') || termo ? `"${termo}"` : termo;
    })
    .join(' ');
}

function montarUrlLinkedIn({ cargo, localizacao, horas = 8, niveis = ['pleno', 'senior'], modalidade = 'remoto' }) {
  const params = new URLSearchParams();
  params.set('keywords', frasesExatas(cargo));
  if (localizacao && /brasil/i.test(localizacao)) {
    params.set('location', 'Brazil');
    params.set('geoId', GEO_ID_BRASIL);
  } else if (localizacao) {
    params.set('location', localizacao);
  }
  const segundos = Math.max(1, Math.round(Number(horas) * 3600));
  params.set('f_TPR', `r${segundos}`);
  const codigosNivel = niveis.map((n) => NIVEL_LINKEDIN[n]).filter(Boolean);
  if (codigosNivel.length) params.set('f_E', codigosNivel.join(','));
  if (modalidade && MODALIDADE_LINKEDIN[modalidade]) params.set('f_WT', MODALIDADE_LINKEDIN[modalidade]);
  return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
}

async function buscarVagasApify(urlBusca, rows, apiKey) {
  const resp = await fetch(
    `https://api.apify.com/v2/acts/curious_coder~linkedin-jobs-scraper/run-sync-get-dataset-items?token=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [urlBusca], count: Math.max(10, Number(rows) || 30) }),
      signal: AbortSignal.timeout(120000),
    },
  );
  if (resp.status === 401 || resp.status === 403) {
    throw new Error('Token da Apify inválido ou sem créditos. Confira em console.apify.com → Settings → API & Integrations.');
  }
  if (!resp.ok) {
    throw new Error(`Apify respondeu com erro ${resp.status}.`);
  }
  return resp.json();
}

// Abre a página da vaga no LinkedIn e procura o aviso de "não aceita mais candidaturas".
// Vagas do LinkedIn costumam ficar públicas mesmo sem login, mas o site pode bloquear
// o acesso automatizado às vezes — nesse caso retornamos 'desconhecido' em vez de errar.
async function verificarVagaAberta(link) {
  if (!link) return 'desconhecido';
  try {
    const resp = await fetch(link, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36' },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return 'desconhecido';
    const html = await resp.text();
    if (/n[aã]o (est[aá] mais )?aceit(a|ando) (mais )?candidatur|no longer accepting applications/i.test(html)) {
      return 'encerrada';
    }
    return 'aberta';
  } catch {
    return 'desconhecido';
  }
}

function idDaVaga(v) {
  if (v.id) return String(v.id);
  return crypto.createHash('sha1').update(String(v.link || v.title || Math.random())).digest('hex').slice(0, 12);
}

// ---------------------------------------------------------------- rotas

app.get('/api/config', (_req, res) => {
  const cfg = lerConfig();
  res.json({
    temChave: Boolean(cfg.serperApiKey),
    chaveMascarada: cfg.serperApiKey ? `${cfg.serperApiKey.slice(0, 6)}••••••••` : '',
    temChaveApify: Boolean(cfg.apifyApiKey),
    chaveApifyMascarada: cfg.apifyApiKey ? `${cfg.apifyApiKey.slice(0, 10)}••••••••` : '',
    template: cfg.template,
    vagaTemplateAssunto: cfg.vagaTemplateAssunto,
    vagaTemplateCorpo: cfg.vagaTemplateCorpo,
  });
});

app.post('/api/config', (req, res) => {
  const cfg = lerConfig();
  if (typeof req.body.serperApiKey === 'string' && req.body.serperApiKey.trim()) {
    cfg.serperApiKey = req.body.serperApiKey.trim();
  }
  if (typeof req.body.apifyApiKey === 'string' && req.body.apifyApiKey.trim()) {
    cfg.apifyApiKey = req.body.apifyApiKey.trim();
  }
  if (typeof req.body.template === 'string' && req.body.template.trim()) {
    cfg.template = req.body.template;
  }
  if (typeof req.body.vagaTemplateAssunto === 'string' && req.body.vagaTemplateAssunto.trim()) {
    cfg.vagaTemplateAssunto = req.body.vagaTemplateAssunto;
  }
  if (typeof req.body.vagaTemplateCorpo === 'string' && req.body.vagaTemplateCorpo.trim()) {
    cfg.vagaTemplateCorpo = req.body.vagaTemplateCorpo;
  }
  salvarJson(CONFIG_PATH, cfg);
  res.json({ ok: true });
});

app.post('/api/search', async (req, res) => {
  const cfg = lerConfig();
  if (!cfg.serperApiKey) {
    return res.status(400).json({ erro: 'Configure sua chave da Serper API primeiro (botão Configurações).' });
  }

  const {
    nicho,
    cidade,
    minRating = 4.8,
    minReviews = 300,
    paginas = 2,
    incluirOk = false,
    buscarEmails = true,
  } = req.body;

  if (!nicho || !cidade) {
    return res.status(400).json({ erro: 'Informe o nicho e a cidade.' });
  }

  try {
    // 1) Varre o Google Maps via Serper (endpoint /places)
    const encontrados = [];
    for (let pagina = 1; pagina <= Math.min(Number(paginas) || 1, 5); pagina++) {
      const dados = await serper('/places', {
        q: `${nicho} em ${cidade}`,
        gl: 'br',
        hl: 'pt-br',
        page: pagina,
      }, cfg.serperApiKey);
      const lote = dados.places || [];
      if (!lote.length) break;
      encontrados.push(...lote);
    }

    const vistos = new Set();
    const unicos = encontrados.filter((p) => {
      const id = idDoLead(p);
      if (vistos.has(id)) return false;
      vistos.add(id);
      return true;
    });

    // 2) Qualifica: nota, volume de avaliações E telefone de contato obrigatório
    const qualificados = unicos.filter(
      (p) => (p.rating ?? 0) >= Number(minRating) && (p.ratingCount ?? 0) >= Number(minReviews),
    );
    const comTelefone = qualificados.filter((p) => String(p.phoneNumber || '').trim());
    const semTelefone = qualificados.length - comTelefone.length;

    // 3) Analisa o site de cada empresa qualificada
    const analisados = await emLotes(comTelefone, 5, async (p) => {
      const analise = await analisarSite(p.website);
      return {
        id: idDoLead(p),
        empresa: p.title,
        categoria: p.category || '',
        endereco: p.address || '',
        telefone: p.phoneNumber || '',
        whatsapp: telefoneParaWhatsApp(p.phoneNumber),
        nota: p.rating ?? null,
        avaliacoes: p.ratingCount ?? 0,
        site: analise.site,
        situacao: analise.situacao,
        sinais: analise.sinais,
        email: null,
        emailFonte: null,
        nicho,
        cidade,
        status: 'novo',
        criadoEm: new Date().toISOString(),
      };
    });

    // 4) Só interessa quem NÃO tem site ou tem site problemático
    const leadsNovos = analisados.filter((l) => incluirOk || l.situacao !== 'OK');

    // 5) Caça e-mails (no site quando existe; senão, busca no Google)
    if (buscarEmails) {
      await emLotes(leadsNovos, 3, async (lead) => {
        if (lead.site && (lead.situacao === 'DESATUALIZADO' || lead.situacao === 'OK')) {
          lead.email = await buscarEmailNoSite(lead.site);
          if (lead.email) lead.emailFonte = 'site';
        }
        if (!lead.email) {
          lead.email = await buscarEmailNoGoogle(lead.empresa, cidade, cfg.serperApiKey);
          if (lead.email) lead.emailFonte = 'google';
        }
      });
    }

    // 6) Mescla com a base salva (preserva status e anotações de quem já existia)
    const base = lerLeads();
    const porId = new Map(base.map((l) => [l.id, l]));
    for (const lead of leadsNovos) {
      const existente = porId.get(lead.id);
      if (existente) {
        porId.set(lead.id, {
          ...lead,
          status: existente.status,
          notas: existente.notas,
          criadoEm: existente.criadoEm,
          contatadoEm: existente.contatadoEm ?? null,
          email: lead.email || existente.email,
          emailFonte: lead.email ? lead.emailFonte : existente.emailFonte,
        });
      } else {
        porId.set(lead.id, lead);
      }
    }
    const atualizados = [...porId.values()];
    salvarJson(LEADS_PATH, atualizados);

    res.json({
      encontrados: unicos.length,
      qualificados: qualificados.length,
      semTelefone,
      novosLeads: leadsNovos.length,
      leads: atualizados,
    });
  } catch (e) {
    res.status(500).json({ erro: e.message || 'Erro inesperado na busca.' });
  }
});

app.get('/api/leads', (_req, res) => {
  res.json(lerLeads());
});

app.patch('/api/leads/:id', (req, res) => {
  const leads = lerLeads();
  const lead = leads.find((l) => l.id === req.params.id);
  if (!lead) return res.status(404).json({ erro: 'Lead não encontrado.' });
  if (typeof req.body.status === 'string') {
    lead.status = req.body.status;
    // registra a data do 1º contato
    if (req.body.status === 'contatado' && !lead.contatadoEm) {
      lead.contatadoEm = new Date().toISOString();
    }
  }
  if (typeof req.body.notas === 'string') lead.notas = req.body.notas;
  if (typeof req.body.email === 'string') {
    lead.email = req.body.email.trim() || null;
    lead.emailFonte = lead.email ? 'manual' : null;
  }
  salvarJson(LEADS_PATH, leads);
  res.json(lead);
});

app.delete('/api/leads/:id', (req, res) => {
  const leads = lerLeads().filter((l) => l.id !== req.params.id);
  salvarJson(LEADS_PATH, leads);
  res.json({ ok: true });
});

app.get('/api/export.csv', (_req, res) => {
  const leads = lerLeads();
  const cab = ['Empresa', 'Categoria', 'Nota', 'Avaliações', 'Situação do site', 'Motivos', 'Telefone', 'WhatsApp (link)', 'E-mail', 'Site', 'Google', 'Endereço', 'Cidade', 'Nicho', 'Status', 'Contatado em'];
  const situacoes = {
    SEM_SITE: 'Sem site',
    SOCIAL: 'Só rede social',
    FORA_DO_AR: 'Site fora do ar',
    DESATUALIZADO: 'Site desatualizado',
    OK: 'Site ok',
  };
  const linkGoogle = (l) => /^\d{6,}$/.test(String(l.id))
    ? `https://www.google.com/maps?cid=${l.id}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([l.empresa, l.endereco || l.cidade || ''].filter(Boolean).join(' '))}`;
  const fmtData = (iso) => { if (!iso) return ''; try { return new Date(iso).toLocaleDateString('pt-BR'); } catch { return ''; } };
  const escapa = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = leads.map((l) =>
    [
      l.empresa, l.categoria, l.nota, l.avaliacoes,
      situacoes[l.situacao] || l.situacao,
      (l.sinais || []).join(' | '),
      l.telefone,
      l.whatsapp ? `https://wa.me/${l.whatsapp}` : '',
      l.email || '', l.site || '', linkGoogle(l), l.endereco, l.cidade, l.nicho, l.status,
      fmtData(l.contatadoEm),
    ].map(escapa).join(';'),
  );
  const csv = '﻿' + [cab.map(escapa).join(';'), ...linhas].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="leads-radar.csv"');
  res.send(csv);
});

// ------------------------------------------------------------- rotas · vagas

app.post('/api/vagas/search', async (req, res) => {
  const cfg = lerConfig();
  if (!cfg.apifyApiKey) {
    return res.status(400).json({ erro: 'Configure seu token da Apify primeiro (botão Configurações).' });
  }

  const {
    cargo,
    localizacao = 'Brasil',
    horas = 8,
    niveis = ['pleno', 'senior'],
    modalidade = 'remoto',
    rows = 30,
    checarAberta = true,
  } = req.body;

  if (!cargo) {
    return res.status(400).json({ erro: 'Informe o cargo (ex.: designer gráfico, diretor de arte).' });
  }

  try {
    const urlBusca = montarUrlLinkedIn({ cargo, localizacao, horas, niveis, modalidade });
    const itens = await buscarVagasApify(urlBusca, rows, cfg.apifyApiKey);

    const vistos = new Set();
    const unicas = (itens || []).filter((v) => {
      const id = idDaVaga(v);
      if (vistos.has(id)) return false;
      vistos.add(id);
      return true;
    });

    const preparadas = unicas.map((v) => ({
      id: idDaVaga(v),
      titulo: v.title || '',
      empresa: v.companyName || '',
      local: v.location || '',
      link: v.link || '',
      postadaEm: v.postedAt || null,
      nivel: v.seniorityLevel || '',
      tipoContrato: v.employmentType || '',
      candidatos: v.applicantsCount ?? null,
      salario: Array.isArray(v.salaryInfo) ? v.salaryInfo.join(' – ') : (v.salaryInfo || ''),
      descricao: v.descriptionText || '',
      emailContato: filtrarEmails(v.descriptionText || '')[0] || null,
      situacao: 'desconhecido',
      cargoBusca: cargo,
      status: 'novo',
      criadoEm: new Date().toISOString(),
    }));

    if (checarAberta) {
      await emLotes(preparadas, 5, async (vaga) => {
        vaga.situacao = await verificarVagaAberta(vaga.link);
      });
    }

    const base = lerVagas();
    const porId = new Map(base.map((v) => [v.id, v]));
    for (const vaga of preparadas) {
      const existente = porId.get(vaga.id);
      if (existente) {
        porId.set(vaga.id, {
          ...vaga,
          status: existente.status,
          notas: existente.notas,
          criadoEm: existente.criadoEm,
        });
      } else {
        porId.set(vaga.id, vaga);
      }
    }
    const atualizadas = [...porId.values()];
    salvarJson(VAGAS_PATH, atualizadas);

    res.json({
      encontradas: unicas.length,
      novasVagas: preparadas.length,
      vagas: atualizadas,
    });
  } catch (e) {
    res.status(500).json({ erro: e.message || 'Erro inesperado na busca de vagas.' });
  }
});

app.get('/api/vagas', (_req, res) => {
  res.json(lerVagas());
});

app.patch('/api/vagas/:id', (req, res) => {
  const vagas = lerVagas();
  const vaga = vagas.find((v) => v.id === req.params.id);
  if (!vaga) return res.status(404).json({ erro: 'Vaga não encontrada.' });
  if (typeof req.body.status === 'string') vaga.status = req.body.status;
  if (typeof req.body.notas === 'string') vaga.notas = req.body.notas;
  salvarJson(VAGAS_PATH, vagas);
  res.json(vaga);
});

app.delete('/api/vagas/:id', (req, res) => {
  const vagas = lerVagas().filter((v) => v.id !== req.params.id);
  salvarJson(VAGAS_PATH, vagas);
  res.json({ ok: true });
});

app.get('/api/vagas/export.csv', (_req, res) => {
  const vagas = lerVagas();
  const cab = ['Título', 'Empresa', 'Local', 'Nível', 'Contrato', 'Candidatos', 'Salário', 'Situação', 'Postada em', 'Link', 'Cargo buscado', 'Status'];
  const situacoes = { aberta: 'Aberta', encerrada: 'Encerrada', desconhecido: 'Não verificado' };
  const escapa = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = vagas.map((v) =>
    [
      v.titulo, v.empresa, v.local, v.nivel, v.tipoContrato, v.candidatos,
      v.salario, situacoes[v.situacao] || v.situacao, v.postadaEm, v.link, v.cargoBusca, v.status,
    ].map(escapa).join(';'),
  );
  const csv = '﻿' + [cab.map(escapa).join(';'), ...linhas].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="vagas-radar.csv"');
  res.send(csv);
});

app.listen(PORT, () => {
  console.log(`\n  ◉ Radar de Clientes rodando em http://localhost:${PORT}\n`);
});
