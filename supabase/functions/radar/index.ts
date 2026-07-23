// Radar de Clientes — API (Supabase Edge Function)
// Auth própria: PIN via header x-radar-pin (hash sha-256 comparado com radar_config.pin_hash).
import { createClient } from 'jsr:@supabase/supabase-js@2';

const supa = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-radar-pin',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

async function sha256(texto: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function lerConfig() {
  const { data } = await supa.from('radar_config').select('*').eq('id', 1).maybeSingle();
  return data ?? { id: 1, serper_key: null, template: '', pin_hash: null, apify_key: null, vaga_template_assunto: '', vaga_template_corpo: '' };
}

// ---------------- Serper ----------------
async function serper(endpoint: string, corpo: Record<string, unknown>, apiKey: string) {
  const resp = await fetch(`https://google.serper.dev${endpoint}`, {
    method: 'POST',
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(20000),
  });
  if (resp.status === 401 || resp.status === 403) {
    throw new Error('Chave da Serper API inválida ou sem créditos. Confira em serper.dev.');
  }
  if (!resp.ok) throw new Error(`Serper API respondeu com erro ${resp.status}.`);
  return resp.json();
}

// ---------------- análise do site ----------------
const DOMINIOS_SOCIAIS = ['instagram.com','facebook.com','m.facebook.com','fb.com','wa.me','api.whatsapp.com','whatsapp.com','chat.whatsapp.com','linktr.ee','beacons.ai','taplink.cc','lnk.bio','linklist.bio','bio.link','ifood.com.br','tiktok.com'];
const DOMINIOS_GRATUITOS = ['wixsite.com','blogspot.com','wordpress.com','webnode.com','webnode.page','weebly.com','yolasite.com','site123.me','ueniweb.com'];

function dominioDe(url: string): string {
  try { return new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, ''); }
  catch { return ''; }
}

async function analisarSite(urlOriginal: string | null | undefined) {
  if (!urlOriginal) {
    return { situacao: 'SEM_SITE', sinais: ['Empresa não tem nenhum site cadastrado no Google'], site: null };
  }
  const dominio = dominioDe(urlOriginal);
  if (dominio === 'business.site' || dominio === 'negocio.site' || dominio.endsWith('.business.site') || dominio.endsWith('.negocio.site')) {
    return { situacao: 'SEM_SITE', sinais: ['Usava o site gratuito do Google Meu Negócio, DESATIVADO pelo Google em 2024 — o link está morto'], site: urlOriginal };
  }
  if (DOMINIOS_SOCIAIS.some((d) => dominio === d || dominio.endsWith(`.${d}`))) {
    return { situacao: 'SOCIAL', sinais: [`Não tem site próprio — o "site" cadastrado é ${dominio} (rede social / link agregador)`], site: urlOriginal };
  }
  const url = urlOriginal.startsWith('http') ? urlOriginal : `https://${urlOriginal}`;
  let resp: Response, html: string;
  try {
    resp = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36' },
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) return { situacao: 'FORA_DO_AR', sinais: [`Site fora do ar (erro ${resp.status})`], site: url };
    html = await resp.text();
  } catch {
    return { situacao: 'FORA_DO_AR', sinais: ['Site não carrega (domínio expirado ou servidor fora do ar)'], site: url };
  }
  const sinais: string[] = [];
  let pontos = 0;
  const urlFinal = resp.url || url;
  if (urlFinal.startsWith('http://')) { pontos += 2; sinais.push('Sem certificado de segurança (HTTPS) — o navegador marca como "não seguro"'); }
  const dominioFinal = dominioDe(urlFinal);
  const gratuito = DOMINIOS_GRATUITOS.find((d) => dominioFinal === d || dominioFinal.endsWith(`.${d}`));
  if (gratuito) { pontos += 2; sinais.push(`Site em plataforma gratuita (${gratuito}) — sem domínio próprio`); }
  if (!/<meta[^>]+name=["']viewport["']/i.test(html)) { pontos += 3; sinais.push('Não é responsivo — o site quebra no celular (onde estão ~80% dos acessos)'); }
  const anos = [...html.matchAll(/(?:©|&copy;|&#169;|copyright)[^0-9]{0,40}(20\d{2})/gi)].map((m) => Number(m[1]));
  if (anos.length) {
    const maisRecente = Math.max(...anos);
    if (maisRecente <= new Date().getFullYear() - 2) { pontos += 2; sinais.push(`Copyright parado em ${maisRecente} — site aparenta estar abandonado`); }
  }
  if (/jquery[/.-]1\.\d/i.test(html) || /\.swf["']/i.test(html) || /<frameset/i.test(html) || /<marquee/i.test(html)) {
    pontos += 3; sinais.push('Tecnologia obsoleta detectada (Flash, frames ou bibliotecas de 10+ anos atrás)');
  }
  const gerador = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/i);
  if (gerador && /frontpage|golive|dreamweaver|microsoft word/i.test(gerador[1])) {
    pontos += 3; sinais.push(`Feito em ferramenta descontinuada (${gerador[1].trim()})`);
  }
  if (/em constru[cç][aã]o|under construction|coming soon|em breve o nosso site/i.test(html)) {
    pontos += 3; sinais.push('Página "em construção" — o site nunca ficou pronto');
  }
  if (!/<meta[^>]+name=["']description["']/i.test(html)) { pontos += 1; sinais.push('Sem descrição para o Google (SEO básico ausente)'); }
  if (html.length < 4000) { pontos += 1; sinais.push('Página quase vazia — parece um placeholder'); }
  if (pontos >= 3) return { situacao: 'DESATUALIZADO', sinais, site: urlFinal };
  return { situacao: 'OK', sinais: sinais.length ? sinais : ['Site aparenta estar em ordem'], site: urlFinal };
}

// ---------------- caça e-mail ----------------
const REGEX_EMAIL = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
function filtrarEmails(texto: string): string[] {
  const achados = texto.match(REGEX_EMAIL) || [];
  const invalidos = /\.(png|jpe?g|gif|webp|svg|css|js|woff2?)$|@(example|sentry|wixpress|sentry-next|schema|domain|email\.com|seudominio|localhost)|^(seuemail|seu-email|youremail|email|nome|name|exemplo|contato@contato)/i;
  return [...new Set(achados.map((e) => e.toLowerCase()))].filter((e) => !invalidos.test(e));
}

async function buscarEmailNoSite(siteUrl: string): Promise<string | null> {
  let base: URL;
  try { base = new URL(siteUrl); } catch { return null; }
  const paginas = [siteUrl, new URL('/contato', base).href, new URL('/contact', base).href];
  for (const pagina of paginas) {
    try {
      const resp = await fetch(pagina, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
      if (!resp.ok) continue;
      const html = await resp.text();
      const mailto = html.match(/mailto:([^"'?\s>]+)/i);
      const candidatos = filtrarEmails((mailto ? mailto[1] + ' ' : '') + html);
      if (candidatos.length) return candidatos[0];
    } catch { /* tenta a próxima */ }
  }
  return null;
}

async function buscarEmailNoGoogle(empresa: string, cidade: string, apiKey: string): Promise<string | null> {
  try {
    const dados = await serper('/search', { q: `"${empresa}" ${cidade} email OR e-mail OR contato`, gl: 'br', hl: 'pt-br', num: 10 }, apiKey);
    const texto = (dados.organic || []).map((r: { title?: string; snippet?: string }) => `${r.title || ''} ${r.snippet || ''}`).join(' ');
    return filtrarEmails(texto)[0] || null;
  } catch { return null; }
}

// ---------------- util ----------------
function telefoneParaWhatsApp(tel: string | null | undefined): string | null {
  if (!tel) return null;
  let d = tel.replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return d;
  return null;
}

async function idDoLead(p: { cid?: string | number; title?: string; address?: string }): Promise<string> {
  if (p.cid) return String(p.cid);
  return (await sha256(`${p.title}|${p.address}`)).slice(0, 12);
}

async function emLotes<T, R>(itens: T[], limite: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const resultados: R[] = [];
  let i = 0;
  async function operario() {
    while (i < itens.length) { const idx = i++; resultados[idx] = await fn(itens[idx], idx); }
  }
  await Promise.all(Array.from({ length: Math.min(limite, itens.length) }, operario));
  return resultados;
}

// ---------------- vagas (LinkedIn via Apify) ----------------
const GEO_ID_BRASIL = '106057199';
const NIVEL_LINKEDIN: Record<string, string> = { estagio: '1', junior: '2', pleno: '3', senior: '4', diretor: '5', executivo: '6' };
const MODALIDADE_LINKEDIN: Record<string, string> = { presencial: '1', remoto: '2', hibrido: '3' };

// Sem aspas, a busca do LinkedIn é "fuzzy" e traz vaga de qualquer área que
// compartilhe alguma palavra — mesmo problema que o Google dava.
function frasesExatas(cargo: string): string {
  return cargo
    .split(/\s+(OR|AND)\s+/i)
    .map((parte) => {
      if (/^(OR|AND)$/i.test(parte)) return parte.toUpperCase();
      const termo = parte.trim().replace(/^"|"$/g, '');
      return termo ? `"${termo}"` : termo;
    })
    .join(' ');
}

function montarUrlLinkedIn(opts: { cargo: string; localizacao?: string; horas?: number; niveis?: string[]; modalidade?: string }): string {
  const { cargo, localizacao, horas = 8, niveis = ['pleno', 'senior'], modalidade = 'remoto' } = opts;
  const params = new URLSearchParams();
  params.set('keywords', frasesExatas(cargo));
  if (localizacao && /brasil/i.test(localizacao)) {
    params.set('location', 'Brazil');
    params.set('geoId', GEO_ID_BRASIL);
  } else if (localizacao) {
    params.set('location', localizacao);
  }
  params.set('f_TPR', `r${Math.max(1, Math.round(Number(horas) * 3600))}`);
  const codigosNivel = niveis.map((n) => NIVEL_LINKEDIN[n]).filter(Boolean);
  if (codigosNivel.length) params.set('f_E', codigosNivel.join(','));
  if (modalidade && MODALIDADE_LINKEDIN[modalidade]) params.set('f_WT', MODALIDADE_LINKEDIN[modalidade]);
  return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
}

// deno-lint-ignore no-explicit-any
async function buscarVagasApify(urlBusca: string, rows: number, apiKey: string): Promise<any[]> {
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
  if (!resp.ok) throw new Error(`Apify respondeu com erro ${resp.status}.`);
  return resp.json();
}

// LinkedIn não expõe "vaga ainda aberta" como campo — abrimos a página e
// procuramos o aviso de encerramento.
async function verificarVagaAberta(link: string | null | undefined): Promise<string> {
  if (!link) return 'desconhecido';
  try {
    const resp = await fetch(link, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36' },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return 'desconhecido';
    const html = await resp.text();
    if (/n[aã]o (est[aá] mais )?aceit(a|ando) (mais )?candidatur|no longer accepting applications/i.test(html)) return 'encerrada';
    return 'aberta';
  } catch {
    return 'desconhecido';
  }
}

async function idDaVaga(v: { id?: string | number; link?: string; title?: string }): Promise<string> {
  if (v.id) return String(v.id);
  return (await sha256(String(v.link || v.title || Math.random()))).slice(0, 12);
}

// ---------------- handler ----------------
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ erro: 'Use POST.' }, 405);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ erro: 'JSON inválido.' }, 400); }
  const action = String(body.action || '');
  const cfg = await lerConfig();

  // --- ações públicas ---
  if (action === 'status') {
    return json({ temPin: Boolean(cfg.pin_hash), temChave: Boolean(cfg.serper_key) });
  }
  if (action === 'setup') {
    if (cfg.pin_hash) return json({ erro: 'O app já foi configurado. Use o PIN existente.' }, 403);
    const pin = String(body.pin || '');
    if (pin.length < 8) return json({ erro: 'A senha precisa ter pelo menos 8 caracteres.' }, 400);
    const patch: Record<string, unknown> = { id: 1, pin_hash: await sha256(pin) };
    if (typeof body.serperKey === 'string' && (body.serperKey as string).trim()) patch.serper_key = (body.serperKey as string).trim();
    if (typeof body.template === 'string' && (body.template as string).trim()) patch.template = body.template;
    const { error } = await supa.from('radar_config').upsert(patch);
    if (error) return json({ erro: error.message }, 500);
    return json({ ok: true });
  }

  // --- daqui pra baixo: PIN obrigatório ---
  const pinHeader = req.headers.get('x-radar-pin') || '';
  if (!cfg.pin_hash) return json({ erro: 'App ainda não configurado.', precisaSetup: true }, 403);
  if (!pinHeader || (await sha256(pinHeader)) !== cfg.pin_hash) {
    return json({ erro: 'Senha incorreta.', pinInvalido: true }, 401);
  }

  try {
    switch (action) {
      case 'config-get':
        return json({
          temChave: Boolean(cfg.serper_key),
          chaveMascarada: cfg.serper_key ? `${String(cfg.serper_key).slice(0, 6)}••••••••` : '',
          temChaveApify: Boolean(cfg.apify_key),
          chaveApifyMascarada: cfg.apify_key ? `${String(cfg.apify_key).slice(0, 10)}••••••••` : '',
          template: cfg.template || '',
          vagaTemplateAssunto: cfg.vaga_template_assunto || '',
          vagaTemplateCorpo: cfg.vaga_template_corpo || '',
        });

      case 'config-set': {
        const patch: Record<string, unknown> = { id: 1 };
        if (typeof body.serperKey === 'string' && (body.serperKey as string).trim()) patch.serper_key = (body.serperKey as string).trim();
        if (typeof body.apifyKey === 'string' && (body.apifyKey as string).trim()) patch.apify_key = (body.apifyKey as string).trim();
        if (typeof body.template === 'string' && (body.template as string).trim()) patch.template = body.template;
        if (typeof body.vagaTemplateAssunto === 'string' && (body.vagaTemplateAssunto as string).trim()) patch.vaga_template_assunto = body.vagaTemplateAssunto;
        if (typeof body.vagaTemplateCorpo === 'string' && (body.vagaTemplateCorpo as string).trim()) patch.vaga_template_corpo = body.vagaTemplateCorpo;
        if (typeof body.novoPin === 'string' && (body.novoPin as string).length >= 8) patch.pin_hash = await sha256(body.novoPin as string);
        const { error } = await supa.from('radar_config').upsert(patch);
        if (error) return json({ erro: error.message }, 500);
        return json({ ok: true });
      }

      case 'leads': {
        const { data, error } = await supa.from('radar_leads').select('*').order('criado_em', { ascending: false });
        if (error) return json({ erro: error.message }, 500);
        return json(data);
      }

      case 'update': {
        const id = String(body.id || '');
        const patch: Record<string, unknown> = { atualizado_em: new Date().toISOString() };
        if (typeof body.status === 'string') patch.status = body.status;
        if (typeof body.notas === 'string') patch.notas = body.notas;
        if (typeof body.email === 'string') { patch.email = (body.email as string).trim() || null; patch.email_fonte = patch.email ? 'manual' : null; }
        const { error } = await supa.from('radar_leads').update(patch).eq('id', id);
        if (error) return json({ erro: error.message }, 500);
        // registra a data do 1º contato (só se ainda não tiver)
        if (body.status === 'contatado') {
          await supa.from('radar_leads').update({ contatado_em: new Date().toISOString() }).eq('id', id).is('contatado_em', null);
        }
        return json({ ok: true });
      }

      case 'delete': {
        const { error } = await supa.from('radar_leads').delete().eq('id', String(body.id || ''));
        if (error) return json({ erro: error.message }, 500);
        return json({ ok: true });
      }

      case 'vagas': {
        const { data, error } = await supa.from('radar_vagas').select('*').order('criado_em', { ascending: false });
        if (error) return json({ erro: error.message }, 500);
        return json(data);
      }

      case 'vagas-update': {
        const id = String(body.id || '');
        const patch: Record<string, unknown> = {};
        if (typeof body.status === 'string') patch.status = body.status;
        if (typeof body.notas === 'string') patch.notas = body.notas;
        const { error } = await supa.from('radar_vagas').update(patch).eq('id', id);
        if (error) return json({ erro: error.message }, 500);
        return json({ ok: true });
      }

      case 'vagas-delete': {
        const { error } = await supa.from('radar_vagas').delete().eq('id', String(body.id || ''));
        if (error) return json({ erro: error.message }, 500);
        return json({ ok: true });
      }

      case 'vagas-search': {
        if (!cfg.apify_key) return json({ erro: 'Configure seu token da Apify primeiro (Configurações).' }, 400);
        const cargo = String(body.cargo || '').trim();
        if (!cargo) return json({ erro: 'Informe o cargo (ex.: designer gráfico, diretor de arte).' }, 400);
        const localizacao = String(body.localizacao || 'Brasil');
        const horas = Number(body.horas ?? 8);
        const niveis = Array.isArray(body.niveis) ? (body.niveis as string[]) : ['pleno', 'senior'];
        const modalidade = String(body.modalidade || 'remoto');
        const rows = Number(body.rows) || 30;
        const checarAberta = Boolean(body.checarAberta ?? true);

        const urlBusca = montarUrlLinkedIn({ cargo, localizacao, horas, niveis, modalidade });
        const itens = await buscarVagasApify(urlBusca, rows, cfg.apify_key);

        const vistos = new Set<string>();
        const unicas: Record<string, unknown>[] = [];
        for (const v of (itens || [])) {
          const id = await idDaVaga(v);
          if (!vistos.has(id)) { vistos.add(id); unicas.push({ ...v, _id: id }); }
        }

        const preparadas = unicas.map((v) => ({
          id: v._id as string,
          titulo: (v.title as string) || '',
          empresa: (v.companyName as string) || '',
          local: (v.location as string) || '',
          link: (v.link as string) || '',
          postada_em: (v.postedAt as string) || null,
          nivel: (v.seniorityLevel as string) || '',
          tipo_contrato: (v.employmentType as string) || '',
          candidatos: v.applicantsCount != null ? String(v.applicantsCount) : null,
          salario: Array.isArray(v.salaryInfo) ? (v.salaryInfo as string[]).join(' – ') : ((v.salaryInfo as string) || ''),
          descricao: (v.descriptionText as string) || '',
          email_contato: filtrarEmails((v.descriptionText as string) || '')[0] || null,
          situacao: 'desconhecido',
          cargo_busca: cargo,
        }));

        if (checarAberta) {
          await emLotes(preparadas, 5, async (vaga) => {
            (vaga as Record<string, unknown>).situacao = await verificarVagaAberta(vaga.link);
            return vaga;
          });
        }

        const ids = preparadas.map((v) => v.id);
        const { data: existentes } = ids.length
          ? await supa.from('radar_vagas').select('id, status, notas, criado_em').in('id', ids)
          : { data: [] as Record<string, unknown>[] };
        const porId = new Map((existentes || []).map((e: Record<string, unknown>) => [e.id as string, e]));
        const linhas = preparadas.map((v) => {
          const ex = porId.get(v.id);
          return {
            ...v,
            status: (ex?.status as string) || 'novo',
            notas: (ex?.notas as string) ?? null,
            criado_em: (ex?.criado_em as string) || new Date().toISOString(),
          };
        });
        if (linhas.length) {
          const { error } = await supa.from('radar_vagas').upsert(linhas);
          if (error) return json({ erro: error.message }, 500);
        }

        const { data: todas } = await supa.from('radar_vagas').select('*').order('criado_em', { ascending: false });
        return json({ encontradas: unicas.length, novasVagas: preparadas.length, vagas: todas || [] });
      }

      case 'search': {
        if (!cfg.serper_key) return json({ erro: 'Configure sua chave da Serper API primeiro (Configurações).' }, 400);
        const nicho = String(body.nicho || '').trim();
        const cidade = String(body.cidade || '').trim();
        if (!nicho || !cidade) return json({ erro: 'Informe o nicho e a cidade.' }, 400);
        const minRating = Number(body.minRating ?? 4.8);
        const minReviews = Number(body.minReviews ?? 300);
        const paginas = Math.min(Number(body.paginas) || 1, 5);
        const incluirOk = Boolean(body.incluirOk);
        const buscarEmails = Boolean(body.buscarEmails ?? true);

        const encontrados: Record<string, unknown>[] = [];
        for (let pagina = 1; pagina <= paginas; pagina++) {
          const dados = await serper('/places', { q: `${nicho} em ${cidade}`, gl: 'br', hl: 'pt-br', page: pagina }, cfg.serper_key);
          const lote = dados.places || [];
          if (!lote.length) break;
          encontrados.push(...lote);
        }

        const vistos = new Set<string>();
        const unicos: Record<string, unknown>[] = [];
        for (const p of encontrados) {
          const id = await idDoLead(p as { cid?: string; title?: string; address?: string });
          if (!vistos.has(id)) { vistos.add(id); unicos.push({ ...p, _id: id }); }
        }

        // qualifica por nota + avaliações E exige telefone de contato
        const qualificados = unicos.filter((p) => ((p.rating as number) ?? 0) >= minRating && ((p.ratingCount as number) ?? 0) >= minReviews);
        const comTelefone = qualificados.filter((p) => String((p.phoneNumber as string) || '').trim());
        const semTelefone = qualificados.length - comTelefone.length;

        const analisados = await emLotes(comTelefone, 5, async (p) => {
          const analise = await analisarSite(p.website as string | undefined);
          return {
            id: p._id as string,
            empresa: (p.title as string) || '',
            categoria: (p.category as string) || '',
            endereco: (p.address as string) || '',
            telefone: (p.phoneNumber as string) || '',
            whatsapp: telefoneParaWhatsApp(p.phoneNumber as string),
            nota: (p.rating as number) ?? null,
            avaliacoes: (p.ratingCount as number) ?? 0,
            site: analise.site,
            situacao: analise.situacao,
            sinais: analise.sinais,
            email: null as string | null,
            email_fonte: null as string | null,
            nicho, cidade,
          };
        });

        const leadsNovos = analisados.filter((l) => incluirOk || l.situacao !== 'OK');

        if (buscarEmails) {
          await emLotes(leadsNovos, 3, async (lead) => {
            if (lead.site && (lead.situacao === 'DESATUALIZADO' || lead.situacao === 'OK')) {
              lead.email = await buscarEmailNoSite(lead.site);
              if (lead.email) lead.email_fonte = 'site';
            }
            if (!lead.email) {
              lead.email = await buscarEmailNoGoogle(lead.empresa, cidade, cfg.serper_key);
              if (lead.email) lead.email_fonte = 'google';
            }
            return lead;
          });
        }

        // mescla preservando status/notas/e-mail/data-de-contato de quem já existe
        const ids = leadsNovos.map((l) => l.id);
        const { data: existentes } = ids.length
          ? await supa.from('radar_leads').select('id, status, notas, email, email_fonte, criado_em, contatado_em').in('id', ids)
          : { data: [] as Record<string, unknown>[] };
        const porId = new Map((existentes || []).map((e: Record<string, unknown>) => [e.id as string, e]));
        const linhas = leadsNovos.map((l) => {
          const ex = porId.get(l.id);
          return {
            ...l,
            status: (ex?.status as string) || 'novo',
            notas: (ex?.notas as string) ?? null,
            email: l.email || ((ex?.email as string) ?? null),
            email_fonte: l.email ? l.email_fonte : ((ex?.email_fonte as string) ?? null),
            contatado_em: (ex?.contatado_em as string) ?? null,
            criado_em: (ex?.criado_em as string) || new Date().toISOString(),
            atualizado_em: new Date().toISOString(),
          };
        });
        if (linhas.length) {
          const { error } = await supa.from('radar_leads').upsert(linhas);
          if (error) return json({ erro: error.message }, 500);
        }

        const { data: todos } = await supa.from('radar_leads').select('*').order('criado_em', { ascending: false });
        return json({ encontrados: unicos.length, qualificados: qualificados.length, semTelefone, novosLeads: leadsNovos.length, leads: todos || [] });
      }

      default:
        return json({ erro: `Ação desconhecida: ${action}` }, 400);
    }
  } catch (e) {
    return json({ erro: (e as Error).message || 'Erro inesperado.' }, 500);
  }
});
