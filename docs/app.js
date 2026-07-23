// Radar de Clientes — painel (versão hospedada, fala com a Supabase Edge Function)
'use strict';

const API = 'https://agsfaaertvwyrlqeywzn.supabase.co/functions/v1/radar';
const PIN_KEY = 'radar_pin';

const $ = (s, r = document) => r.querySelector(s);

const SITUACOES = {
  SEM_SITE:      { label: 'Sem site',           prioridade: 5 },
  SOCIAL:        { label: 'Só rede social',     prioridade: 4 },
  FORA_DO_AR:    { label: 'Site fora do ar',    prioridade: 3 },
  DESATUALIZADO: { label: 'Site desatualizado', prioridade: 2 },
  OK:            { label: 'Site ok',            prioridade: 1 },
};

const STATUS_OPTS = [
  ['novo', 'Novo'],
  ['contatado', 'Contatado'],
  ['respondeu', 'Respondeu'],
  ['fechado', 'Fechou 🎉'],
  ['descartado', 'Descartado'],
];

let LEADS = [];
let FILTRO_SIT = 'TODOS';
let FILTRO_STATUS = 'TODOS';
let BUSCA_TXT = '';
let ORDEM = 'oportunidade';
let TEMPLATE = '';

// ── API ───────────────────────────────────────────────────────────
function pin() { return localStorage.getItem(PIN_KEY) || ''; }

async function api(action, dados = {}) {
  const resp = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-radar-pin': pin() },
    body: JSON.stringify({ action, ...dados }),
  });
  const corpo = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (corpo.pinInvalido) { localStorage.removeItem(PIN_KEY); mostrarGate('login', 'PIN incorreto. Tente de novo.'); }
    throw new Error(corpo.erro || `Erro ${resp.status}`);
  }
  return corpo;
}

// ── utilidades ────────────────────────────────────────────────────
function estrelas(nota) { return nota == null ? '—' : `★ ${Number(nota).toFixed(1)}`; }
function fmtData(iso) {
  if (!iso) return '';
  try { return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
  catch { return ''; }
}
// Link para a ficha no Google (Meu Negócio / Maps). O id normalmente é o CID.
function linkGoogle(lead) {
  if (/^\d{6,}$/.test(String(lead.id))) return `https://www.google.com/maps?cid=${lead.id}`;
  const q = [lead.empresa, lead.endereco || lead.cidade || ''].filter(Boolean).join(' ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
function toast(msg, erro = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (erro ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 3200);
}
function montarMensagem(lead) {
  return (TEMPLATE || '')
    .replaceAll('{empresa}', lead.empresa || '')
    .replaceAll('{nota}', lead.nota != null ? Number(lead.nota).toFixed(1) : '')
    .replaceAll('{avaliacoes}', lead.avaliacoes ?? '')
    .replaceAll('{cidade}', lead.cidade || '');
}

// ── portão (senha / setup) ──────────────────────────────────────────
function mostrarGate(modo, erro = '') {
  $('#gate').hidden = false;
  $('#gate-login').hidden = modo !== 'login';
  $('#gate-setup').hidden = modo !== 'setup';
  if (modo === 'login') { $('#gate-err').textContent = erro; setTimeout(() => $('#gate-senha').focus(), 50); }
  else { $('#setup-err').textContent = erro; setTimeout(() => $('#setup-senha').focus(), 50); }
}
function esconderGate() { $('#gate').hidden = true; }

async function iniciar() {
  try {
    const st = await fetch(API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
    }).then((r) => r.json());

    if (!st.temPin) { mostrarGate('setup'); return; }
    if (!pin()) { mostrarGate('login'); return; }
    await entrar();
  } catch {
    mostrarGate('login', 'Não consegui falar com o servidor. Recarregue a página.');
  }
}

async function entrar() {
  try {
    const cfg = await api('config-get');
    TEMPLATE = cfg.template || '';
    $('#cfg-template').value = TEMPLATE;
    $('#cfg-key-status').innerHTML = cfg.temChave
      ? `<span class="cfg-ok">✓ chave salva (${cfg.chaveMascarada})</span>`
      : '⚠ nenhuma chave salva ainda';
    $('#cfg-apify-key-status').innerHTML = cfg.temChaveApify
      ? `<span class="cfg-ok">✓ token salvo (${cfg.chaveApifyMascarada})</span>`
      : '';
    VAGA_ASSUNTO = cfg.vagaTemplateAssunto || VAGA_ASSUNTO_PADRAO;
    VAGA_CORPO = cfg.vagaTemplateCorpo || VAGA_CORPO_PADRAO;
    $('#cfg-vaga-assunto').value = VAGA_ASSUNTO;
    $('#cfg-vaga-corpo').value = VAGA_CORPO;
    esconderGate();
    await carregarLeads();
  } catch (e) {
    if (!$('#gate').hidden) return; // gate já reaberto pelo api()
    toast(e.message, true);
  }
}

// Formulários reais (não apenas cliques em botão) são o que permite ao
// Chrome/Google Password Manager reconhecer e oferecer salvar a senha.
$('#form-gate-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const valor = $('#gate-senha').value.trim();
  if (!valor) return;
  localStorage.setItem(PIN_KEY, valor);
  $('#gate-err').textContent = '';
  await entrar();
});

$('#form-gate-setup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const novaSenha = $('#setup-senha').value.trim();
  const chave = $('#setup-key').value.trim();
  if (novaSenha.length < 8) { $('#setup-err').textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
  try {
    await fetch(API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'setup', pin: novaSenha, serperKey: chave }),
    }).then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.erro); });
    localStorage.setItem(PIN_KEY, novaSenha);
    toast('Radar ativado! 🎯');
    await entrar();
  } catch (e) {
    $('#setup-err').textContent = e.message;
  }
});

// ── render ────────────────────────────────────────────────────────
function atualizarStats() {
  $('#stat-total').textContent = LEADS.length;
  $('#stat-semsite').textContent = LEADS.filter((l) => l.situacao === 'SEM_SITE').length;
  $('#stat-contatados').textContent = LEADS.filter((l) => ['contatado', 'respondeu', 'fechado'].includes(l.status)).length;
}

function corSit(k) {
  return { SEM_SITE: '#ff5b38', SOCIAL: '#f5b13d', DESATUALIZADO: '#f5b13d', FORA_DO_AR: '#b58bff', OK: '#948a78' }[k] || '#948a78';
}

function montarChips() {
  const cont = $('#chips');
  const contagens = { TODOS: LEADS.length };
  for (const k of Object.keys(SITUACOES)) contagens[k] = LEADS.filter((l) => l.situacao === k).length;
  const defs = [['TODOS', 'Todos'], ...Object.entries(SITUACOES).map(([k, v]) => [k, v.label])];
  cont.innerHTML = '';
  for (const [key, label] of defs) {
    if (key !== 'TODOS' && !contagens[key]) continue;
    const b = document.createElement('button');
    b.className = 'chip' + (FILTRO_SIT === key ? ' active' : '');
    const dot = key === 'TODOS' ? '' : `<span class="dot" style="background:${corSit(key)}"></span>`;
    b.innerHTML = `${dot}${label} <span class="chip-count">${contagens[key]}</span>`;
    b.onclick = () => { FILTRO_SIT = key; render(); };
    cont.appendChild(b);
  }
}

const STATUS_CHIP = [
  ['TODOS', 'Todos', '#948a78'],
  ['novo', 'Novos', '#948a78'],
  ['contatado', 'Contatados', '#f5b13d'],
  ['respondeu', 'Responderam', '#7ff2c0'],
  ['fechado', 'Fechados', '#25d366'],
  ['descartado', 'Descartados', '#6b6353'],
];

function montarChipsStatus() {
  const cont = $('#chips-status');
  if (!cont) return;
  const contagens = { TODOS: LEADS.length };
  for (const [k] of STATUS_CHIP) if (k !== 'TODOS') contagens[k] = LEADS.filter((l) => (l.status || 'novo') === k).length;
  cont.innerHTML = '<span class="chips-label">Status:</span>';
  for (const [key, label, cor] of STATUS_CHIP) {
    if (key !== 'TODOS' && !contagens[key]) continue;
    const b = document.createElement('button');
    b.className = 'chip chip-st' + (FILTRO_STATUS === key ? ' active' : '');
    const dot = key === 'TODOS' ? '' : `<span class="dot" style="background:${cor}"></span>`;
    b.innerHTML = `${dot}${label} <span class="chip-count">${contagens[key]}</span>`;
    b.onclick = () => { FILTRO_STATUS = key; render(); };
    cont.appendChild(b);
  }
}

function leadsVisiveis() {
  let arr = LEADS.slice();
  if (FILTRO_SIT !== 'TODOS') arr = arr.filter((l) => l.situacao === FILTRO_SIT);
  if (FILTRO_STATUS !== 'TODOS') arr = arr.filter((l) => (l.status || 'novo') === FILTRO_STATUS);
  if (BUSCA_TXT) {
    const q = BUSCA_TXT.toLowerCase();
    arr = arr.filter((l) => (l.empresa || '').toLowerCase().includes(q) || (l.categoria || '').toLowerCase().includes(q));
  }
  const ordenadores = {
    oportunidade: (a, b) => (SITUACOES[b.situacao]?.prioridade || 0) - (SITUACOES[a.situacao]?.prioridade || 0) || (b.avaliacoes - a.avaliacoes),
    avaliacoes: (a, b) => b.avaliacoes - a.avaliacoes,
    nota: (a, b) => (b.nota || 0) - (a.nota || 0),
    nome: (a, b) => (a.empresa || '').localeCompare(b.empresa || ''),
  };
  arr.sort(ordenadores[ORDEM] || ordenadores.oportunidade);
  return arr;
}

function render() {
  atualizarStats();
  montarChips();
  montarChipsStatus();
  const cont = $('#resultados');
  const vazio = $('#vazio');
  const toolbar = $('#toolbar');
  cont.innerHTML = '';
  if (!LEADS.length) { vazio.hidden = false; toolbar.hidden = true; return; }
  vazio.hidden = true;
  toolbar.hidden = false;
  const visiveis = leadsVisiveis();
  visiveis.forEach((lead, i) => cont.appendChild(cardLead(lead, i)));
  if (!visiveis.length) {
    cont.innerHTML = `<p style="color:var(--muted);grid-column:1/-1;padding:30px 4px">Nenhum lead neste filtro.</p>`;
  }
}

function cardLead(lead, i) {
  const el = $('#tpl-lead').content.firstElementChild.cloneNode(true);
  el.dataset.id = lead.id;
  el.dataset.sit = lead.situacao;
  el.style.animationDelay = `${Math.min(i * 35, 400)}ms`;

  $('.lead-rank', el).textContent = String(i + 1).padStart(2, '0');
  $('.lead-name', el).textContent = lead.empresa || '(sem nome)';
  $('.lead-cat', el).textContent = lead.categoria || '';
  $('.lead-stars', el).textContent = estrelas(lead.nota);
  $('.lead-reviews', el).textContent = `${lead.avaliacoes ?? 0} avaliações`;

  $('.lead-badge', el).innerHTML =
    `<span class="badge badge-${lead.situacao}"><span class="b-dot"></span>${SITUACOES[lead.situacao]?.label || lead.situacao}</span>`;

  const contatadoEl = $('.lead-contatado', el);
  if (lead.contatado_em) {
    contatadoEl.textContent = `📞 Contatado em ${fmtData(lead.contatado_em)}`;
    contatadoEl.hidden = false;
  }

  const g = $('.pill-google', el);
  g.href = linkGoogle(lead);
  g.hidden = false;

  const sig = $('.lead-signals', el);
  (lead.sinais || []).slice(0, 3).forEach((s) => {
    const li = document.createElement('li');
    li.textContent = s;
    sig.appendChild(li);
  });

  const wpp = $('.pill-wpp', el);
  if (lead.whatsapp) {
    wpp.href = `https://wa.me/${lead.whatsapp}?text=${encodeURIComponent(montarMensagem(lead))}`;
    wpp.hidden = false;
    wpp.addEventListener('click', () => marcarContatado(lead));
  }
  const tel = $('.pill-tel', el);
  if (lead.telefone) {
    tel.href = `tel:${lead.telefone.replace(/\s/g, '')}`;
    $('.pill-tel-num', el).textContent = lead.telefone;
    tel.hidden = false;
  }
  const mail = $('.pill-mail', el);
  if (lead.email) {
    $('.pill-mail-addr', el).textContent = lead.email;
    mail.hidden = false;
    mail.title = 'Clique para copiar';
    mail.addEventListener('click', () => {
      navigator.clipboard?.writeText(lead.email);
      toast(`E-mail copiado: ${lead.email}`);
    });
  }
  const site = $('.pill-site', el);
  if (lead.site) { site.href = lead.site; site.hidden = false; }

  const sel = $('.lead-status', el);
  sel.innerHTML = STATUS_OPTS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  sel.value = lead.status || 'novo';
  sel.dataset.status = sel.value;
  sel.addEventListener('change', () => {
    sel.dataset.status = sel.value;
    lead.status = sel.value;
    api('update', { id: lead.id, status: sel.value }).catch(() => toast('Não consegui salvar.', true));
    atualizarStats();
  });

  const noteBtn = $('.lead-note-btn', el);
  const note = $('.lead-note', el);
  note.value = lead.notas || '';
  if (lead.notas) noteBtn.style.color = 'var(--amber)';
  noteBtn.addEventListener('click', () => { note.hidden = !note.hidden; if (!note.hidden) note.focus(); });
  note.addEventListener('blur', () => {
    if (note.value !== (lead.notas || '')) {
      lead.notas = note.value;
      api('update', { id: lead.id, notas: note.value }).catch(() => toast('Não consegui salvar.', true));
      noteBtn.style.color = note.value ? 'var(--amber)' : '';
    }
  });

  $('.lead-del', el).addEventListener('click', async () => {
    if (!confirm(`Remover "${lead.empresa}" da lista?`)) return;
    try {
      await api('delete', { id: lead.id });
      LEADS = LEADS.filter((l) => l.id !== lead.id);
      render();
      toast('Lead removido.');
    } catch (e) { toast(e.message, true); }
  });

  return el;
}

function marcarContatado(lead) {
  if (lead.status === 'novo') {
    lead.status = 'contatado';
    api('update', { id: lead.id, status: 'contatado' }).catch(() => {});
    setTimeout(() => render(), 400);
  }
}

async function carregarLeads() {
  try {
    LEADS = await api('leads');
    render();
  } catch (e) {
    if ($('#gate').hidden) toast('Não consegui carregar os leads: ' + e.message, true);
  }
}

// ── busca ─────────────────────────────────────────────────────────
async function buscar(e) {
  e.preventDefault();
  const btn = $('#btn-buscar');
  const corpo = {
    nicho: $('#nicho').value.trim(),
    cidade: $('#cidade').value.trim(),
    minRating: parseFloat($('#minRating').value) || 0,
    minReviews: parseInt($('#minReviews').value) || 0,
    paginas: parseInt($('#paginas').value) || 1,
    buscarEmails: $('#buscarEmails').checked,
    incluirOk: $('#incluirOk').checked,
  };
  if (!corpo.nicho || !corpo.cidade) { toast('Preencha nicho e cidade.', true); return; }

  btn.classList.add('loading'); btn.disabled = true;
  mostrarScan(corpo);
  $('#console-hint').textContent = '';

  try {
    const dados = await api('search', corpo);
    LEADS = dados.leads || [];
    FILTRO_SIT = 'TODOS';
    FILTRO_STATUS = 'TODOS';
    render();
    const semTel = dados.semTelefone ? ` · ${dados.semTelefone} sem telefone descartados` : '';
    const msg = dados.qualificados === 0
      ? `Nenhuma empresa passou nos filtros (nota ≥ ${corpo.minRating}, ${corpo.minReviews}+ avaliações). Tente afrouxar os filtros.`
      : `${dados.encontrados} empresas varridas · ${dados.qualificados} bem avaliadas${semTel} · ${dados.novosLeads} boas oportunidades.`;
    toast(dados.novosLeads > 0 ? `🎯 ${dados.novosLeads} leads no radar!` : 'Busca concluída.');
    $('#console-hint').textContent = msg;
    $('#console-hint').style.color = dados.qualificados === 0 ? 'var(--amber)' : 'var(--muted)';
  } catch (err) {
    toast(err.message, true);
    $('#console-hint').textContent = err.message;
  } finally {
    btn.classList.remove('loading'); btn.disabled = false;
    esconderScan();
  }
}

// ── overlay de varredura ──────────────────────────────────────────
const FRASES = [
  'Varrendo o Google Maps…',
  'Filtrando as mais bem avaliadas…',
  'Checando quem tem (ou não tem) site…',
  'Analisando sites por sinais de abandono…',
  'Caçando e-mails e WhatsApp…',
];
function mostrarScan(corpo) {
  const ov = $('#scan-overlay');
  ov.hidden = false;
  $('#scan-sub').textContent = `${corpo.nicho} · ${corpo.cidade}`;
  let i = 0;
  $('#scan-text').textContent = FRASES[0];
  mostrarScan._t = setInterval(() => { i = (i + 1) % FRASES.length; $('#scan-text').textContent = FRASES[i]; }, 1900);
}
function esconderScan() { clearInterval(mostrarScan._t); $('#scan-overlay').hidden = true; }

// ── CSV (gerado no navegador) ─────────────────────────────────────
function exportarCsv() {
  if (!LEADS.length) { toast('Nada para exportar ainda.', true); return; }
  const cab = ['Empresa', 'Categoria', 'Nota', 'Avaliações', 'Situação do site', 'Motivos', 'Telefone', 'WhatsApp (link)', 'E-mail', 'Site', 'Google', 'Endereço', 'Cidade', 'Nicho', 'Status', 'Contatado em', 'Anotações'];
  const nomes = { SEM_SITE: 'Sem site', SOCIAL: 'Só rede social', FORA_DO_AR: 'Site fora do ar', DESATUALIZADO: 'Site desatualizado', OK: 'Site ok' };
  const escapa = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = LEADS.map((l) => [
    l.empresa, l.categoria, l.nota, l.avaliacoes,
    nomes[l.situacao] || l.situacao,
    (l.sinais || []).join(' | '),
    l.telefone,
    l.whatsapp ? `https://wa.me/${l.whatsapp}` : '',
    l.email || '', l.site || '', linkGoogle(l), l.endereco, l.cidade, l.nicho, l.status,
    fmtData(l.contatado_em), l.notas || '',
  ].map(escapa).join(';'));
  const csv = '﻿' + [cab.map(escapa).join(';'), ...linhas].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'leads-radar.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

// ══════════════════════════════════════════════════════════════════
// Radar de Vagas (LinkedIn via Apify)
// ══════════════════════════════════════════════════════════════════
const SITUACAO_VAGA = {
  aberta:       { label: 'Aberta',        prioridade: 3 },
  desconhecido: { label: 'Não verificado', prioridade: 2 },
  encerrada:    { label: 'Encerrada',     prioridade: 1 },
};
const STATUS_OPTS_VAGA = [
  ['novo', 'Novo'],
  ['candidatado', 'Candidatei-me'],
  ['entrevista', 'Em entrevista'],
  ['descartado', 'Descartado'],
];
const VAGA_ASSUNTO_PADRAO = 'Candidatura: {titulo} — {empresa}';
const VAGA_CORPO_PADRAO =
  'Olá!\n\nVi a vaga de *{titulo}* na {empresa} e tenho grande interesse em concorrer — ' +
  'atuo como {cargo} nível {nivel}.\n\nSegue meu currículo em anexo. Fico à disposição para conversar!\n\nAbraço,';

let VAGAS = [];
let FILTRO_VAGA_SIT = 'TODOS';
let FILTRO_VAGA_STATUS = 'TODOS';
let BUSCA_VAGA_TXT = '';
let VAGA_ASSUNTO = VAGA_ASSUNTO_PADRAO;
let VAGA_CORPO = VAGA_CORPO_PADRAO;

function montarEmailVaga(vaga) {
  const troca = (txt) => (txt || '')
    .replaceAll('{titulo}', vaga.titulo || '')
    .replaceAll('{empresa}', vaga.empresa || '')
    .replaceAll('{cargo}', vaga.cargo_busca || '')
    .replaceAll('{nivel}', vaga.nivel || '');
  return { assunto: troca(VAGA_ASSUNTO), corpo: troca(VAGA_CORPO) };
}

function corSitVaga(k) {
  return { aberta: '#25d366', desconhecido: '#948a78', encerrada: '#ff5b38' }[k] || '#948a78';
}

const STATUS_CHIP_VAGA = [
  ['TODOS', 'Todos', '#948a78'],
  ['novo', 'Novas', '#948a78'],
  ['candidatado', 'Candidatei-me', '#f5b13d'],
  ['entrevista', 'Em entrevista', '#7ff2c0'],
  ['descartado', 'Descartadas', '#6b6353'],
];

function montarChipsVagas() {
  const cont = $('#chips-vagas-situacao');
  if (!cont) return;
  const contagens = { TODOS: VAGAS.length };
  for (const k of Object.keys(SITUACAO_VAGA)) contagens[k] = VAGAS.filter((v) => v.situacao === k).length;
  const defs = [['TODOS', 'Todas'], ...Object.entries(SITUACAO_VAGA).map(([k, v]) => [k, v.label])];
  cont.innerHTML = '';
  for (const [key, label] of defs) {
    if (key !== 'TODOS' && !contagens[key]) continue;
    const b = document.createElement('button');
    b.className = 'chip' + (FILTRO_VAGA_SIT === key ? ' active' : '');
    const dot = key === 'TODOS' ? '' : `<span class="dot" style="background:${corSitVaga(key)}"></span>`;
    b.innerHTML = `${dot}${label} <span class="chip-count">${contagens[key]}</span>`;
    b.onclick = () => { FILTRO_VAGA_SIT = key; renderVagas(); };
    cont.appendChild(b);
  }
}

function montarChipsStatusVagas() {
  const cont = $('#chips-vagas-status');
  if (!cont) return;
  const contagens = { TODOS: VAGAS.length };
  for (const [k] of STATUS_CHIP_VAGA) if (k !== 'TODOS') contagens[k] = VAGAS.filter((v) => (v.status || 'novo') === k).length;
  cont.innerHTML = '<span class="chips-label">Status:</span>';
  for (const [key, label, cor] of STATUS_CHIP_VAGA) {
    if (key !== 'TODOS' && !contagens[key]) continue;
    const b = document.createElement('button');
    b.className = 'chip chip-st' + (FILTRO_VAGA_STATUS === key ? ' active' : '');
    const dot = key === 'TODOS' ? '' : `<span class="dot" style="background:${cor}"></span>`;
    b.innerHTML = `${dot}${label} <span class="chip-count">${contagens[key]}</span>`;
    b.onclick = () => { FILTRO_VAGA_STATUS = key; renderVagas(); };
    cont.appendChild(b);
  }
}

function vagasVisiveis() {
  let arr = VAGAS.slice();
  if (FILTRO_VAGA_SIT !== 'TODOS') arr = arr.filter((v) => v.situacao === FILTRO_VAGA_SIT);
  if (FILTRO_VAGA_STATUS !== 'TODOS') arr = arr.filter((v) => (v.status || 'novo') === FILTRO_VAGA_STATUS);
  if (BUSCA_VAGA_TXT) {
    const q = BUSCA_VAGA_TXT.toLowerCase();
    arr = arr.filter((v) => (v.titulo || '').toLowerCase().includes(q) || (v.empresa || '').toLowerCase().includes(q));
  }
  arr.sort((a, b) =>
    (SITUACAO_VAGA[b.situacao]?.prioridade || 0) - (SITUACAO_VAGA[a.situacao]?.prioridade || 0) ||
    new Date(b.postada_em || b.criado_em) - new Date(a.postada_em || a.criado_em),
  );
  return arr;
}

function renderVagas() {
  montarChipsVagas();
  montarChipsStatusVagas();
  const cont = $('#resultados-vagas');
  const vazio = $('#vazio-vagas');
  const toolbar = $('#toolbar-vagas');
  cont.innerHTML = '';
  if (!VAGAS.length) { vazio.hidden = false; toolbar.hidden = true; return; }
  vazio.hidden = true;
  toolbar.hidden = false;
  const visiveis = vagasVisiveis();
  visiveis.forEach((vaga, i) => cont.appendChild(cardVaga(vaga, i)));
  if (!visiveis.length) {
    cont.innerHTML = `<p style="color:var(--muted);grid-column:1/-1;padding:30px 4px">Nenhuma vaga neste filtro.</p>`;
  }
}

function cardVaga(vaga, i) {
  const el = $('#tpl-vaga').content.firstElementChild.cloneNode(true);
  el.dataset.id = vaga.id;
  el.style.animationDelay = `${Math.min(i * 35, 400)}ms`;

  $('.lead-rank', el).textContent = String(i + 1).padStart(2, '0');
  $('.lead-name', el).textContent = vaga.titulo || '(sem título)';
  $('.lead-cat', el).textContent = [vaga.empresa, vaga.local].filter(Boolean).join(' · ');
  $('.lead-stars', el).textContent = fmtData(vaga.postada_em) || '';

  $('.lead-badge', el).innerHTML =
    `<span class="badge badge-${vaga.situacao}"><span class="b-dot"></span>${SITUACAO_VAGA[vaga.situacao]?.label || vaga.situacao}</span>`;

  const sig = $('.lead-signals', el);
  const sinais = [
    vaga.nivel ? `Nível: ${vaga.nivel}` : null,
    vaga.tipo_contrato ? `Contrato: ${vaga.tipo_contrato}` : null,
    vaga.salario ? `Salário: ${vaga.salario}` : null,
    vaga.candidatos != null ? `${vaga.candidatos} candidatos até agora` : null,
  ].filter(Boolean);
  sinais.forEach((s) => { const li = document.createElement('li'); li.textContent = s; sig.appendChild(li); });

  const site = $('.pill-site', el);
  if (vaga.link) { site.href = vaga.link; site.hidden = false; }

  const mail = $('.pill-mail', el);
  const { assunto, corpo } = montarEmailVaga(vaga);
  const destino = vaga.email_contato || '';
  mail.href = `mailto:${destino}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`;
  mail.title = vaga.email_contato ? `Rascunho para ${vaga.email_contato}` : 'Rascunho sem destinatário — a vaga não trouxe e-mail de contato, preencha na hora de enviar';
  mail.hidden = false;

  const sel = $('.lead-status', el);
  sel.innerHTML = STATUS_OPTS_VAGA.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  sel.value = vaga.status || 'novo';
  sel.addEventListener('change', () => {
    vaga.status = sel.value;
    api('vagas-update', { id: vaga.id, status: sel.value }).catch(() => toast('Não consegui salvar.', true));
    montarChipsStatusVagas();
  });

  const noteBtn = $('.lead-note-btn', el);
  const note = $('.lead-note', el);
  note.value = vaga.notas || '';
  if (vaga.notas) noteBtn.style.color = 'var(--amber)';
  noteBtn.addEventListener('click', () => { note.hidden = !note.hidden; if (!note.hidden) note.focus(); });
  note.addEventListener('blur', () => {
    if (note.value !== (vaga.notas || '')) {
      vaga.notas = note.value;
      api('vagas-update', { id: vaga.id, notas: note.value }).catch(() => toast('Não consegui salvar.', true));
      noteBtn.style.color = note.value ? 'var(--amber)' : '';
    }
  });

  $('.lead-del', el).addEventListener('click', async () => {
    if (!confirm(`Remover "${vaga.titulo}" da lista?`)) return;
    try {
      await api('vagas-delete', { id: vaga.id });
      VAGAS = VAGAS.filter((v) => v.id !== vaga.id);
      renderVagas();
      toast('Vaga removida.');
    } catch (e) { toast(e.message, true); }
  });

  return el;
}

async function carregarVagas() {
  try {
    VAGAS = await api('vagas');
    renderVagas();
  } catch { /* falha silenciosa — usuário ainda nem trocou de aba talvez */ }
}

async function buscarVagas(e) {
  e.preventDefault();
  const btn = $('#btn-buscar-vagas');
  const niveis = [];
  if ($('#v-nivel-pleno').checked) niveis.push('pleno');
  if ($('#v-nivel-senior').checked) niveis.push('senior');

  const corpo = {
    cargo: $('#v-cargo').value.trim(),
    localizacao: $('#v-local').value.trim() || 'Brasil',
    horas: parseFloat($('#v-horas').value) || 8,
    modalidade: $('#v-modalidade').value,
    niveis,
    rows: parseInt($('#v-rows').value) || 30,
    checarAberta: $('#v-checar-aberta').checked,
  };
  if (!corpo.cargo) { toast('Preencha o cargo.', true); return; }

  btn.classList.add('loading'); btn.disabled = true;
  $('#console-hint-vagas').textContent = 'Buscando no LinkedIn via Apify… isso pode levar um minuto.';

  try {
    const dados = await api('vagas-search', corpo);
    VAGAS = dados.vagas || [];
    FILTRO_VAGA_SIT = 'TODOS';
    FILTRO_VAGA_STATUS = 'TODOS';
    renderVagas();
    toast(dados.novasVagas > 0 ? `🎯 ${dados.novasVagas} vagas no radar!` : 'Busca concluída, nenhuma vaga encontrada.');
    $('#console-hint-vagas').textContent = `${dados.encontradas} vagas encontradas no LinkedIn · ${dados.novasVagas} novas.`;
  } catch (err) {
    toast(err.message, true);
    $('#console-hint-vagas').textContent = err.message;
  } finally {
    btn.classList.remove('loading'); btn.disabled = false;
  }
}

function trocarAba(view) {
  $('#tab-clientes').classList.toggle('active', view === 'clientes');
  $('#tab-vagas').classList.toggle('active', view === 'vagas');
  $('#view-clientes').hidden = view !== 'clientes';
  $('#view-vagas').hidden = view !== 'vagas';
  if (view === 'vagas' && !VAGAS.length) carregarVagas();
}

$('#tab-clientes').addEventListener('click', () => trocarAba('clientes'));
$('#tab-vagas').addEventListener('click', () => trocarAba('vagas'));
$('#form-vagas').addEventListener('submit', buscarVagas);
$('#adv-toggle-vagas').addEventListener('click', () => {
  const adv = $('#adv-vagas');
  const t = $('#adv-toggle-vagas');
  const aberto = adv.hidden;
  adv.hidden = !aberto;
  t.setAttribute('aria-expanded', String(aberto));
});
$('#search-vagas').addEventListener('input', (e) => { BUSCA_VAGA_TXT = e.target.value; renderVagas(); });

// ── modal de config ───────────────────────────────────────────────
function abrirConfig() { $('#modal-config').hidden = false; }
function fecharConfig() { $('#modal-config').hidden = true; }
async function salvarConfig() {
  const dados = {};
  const chave = $('#cfg-key').value.trim();
  const apifyKey = $('#cfg-apify-key').value.trim();
  const template = $('#cfg-template').value;
  const vagaTemplateAssunto = $('#cfg-vaga-assunto').value;
  const vagaTemplateCorpo = $('#cfg-vaga-corpo').value;
  const novoPin = $('#cfg-senha').value.trim();
  if (chave) dados.serperKey = chave;
  if (apifyKey) dados.apifyKey = apifyKey;
  if (template.trim()) dados.template = template;
  if (vagaTemplateAssunto.trim()) dados.vagaTemplateAssunto = vagaTemplateAssunto;
  if (vagaTemplateCorpo.trim()) dados.vagaTemplateCorpo = vagaTemplateCorpo;
  if (novoPin) {
    if (novoPin.length < 8) { toast('A senha precisa ter pelo menos 8 caracteres.', true); return; }
    dados.novoPin = novoPin;
  }
  try {
    await api('config-set', dados);
    if (novoPin) localStorage.setItem(PIN_KEY, novoPin);
    if (dados.template) TEMPLATE = dados.template;
    if (dados.vagaTemplateAssunto) VAGA_ASSUNTO = dados.vagaTemplateAssunto;
    if (dados.vagaTemplateCorpo) VAGA_CORPO = dados.vagaTemplateCorpo;
    $('#cfg-key').value = ''; $('#cfg-apify-key').value = ''; $('#cfg-senha').value = '';
    const cfg = await api('config-get');
    $('#cfg-key-status').innerHTML = cfg.temChave
      ? `<span class="cfg-ok">✓ chave salva (${cfg.chaveMascarada})</span>` : '';
    $('#cfg-apify-key-status').innerHTML = cfg.temChaveApify
      ? `<span class="cfg-ok">✓ token salvo (${cfg.chaveApifyMascarada})</span>` : '';
    fecharConfig();
    toast('Configurações salvas.');
    render(); // reflete template novo nos links de WhatsApp
    if (VAGAS.length) renderVagas();
  } catch (e) { toast(e.message, true); }
}

// ── eventos ───────────────────────────────────────────────────────
$('#form-busca').addEventListener('submit', buscar);
$('#adv-toggle').addEventListener('click', () => {
  const adv = $('#adv');
  const t = $('#adv-toggle');
  const aberto = adv.hidden;
  adv.hidden = !aberto;
  t.setAttribute('aria-expanded', String(aberto));
});
$('#search').addEventListener('input', (e) => { BUSCA_TXT = e.target.value; render(); });
$('#sort').addEventListener('change', (e) => { ORDEM = e.target.value; render(); });
$('#btn-export').addEventListener('click', exportarCsv);
$('#btn-config').addEventListener('click', abrirConfig);
$('#cfg-close').addEventListener('click', fecharConfig);
$('#cfg-cancel').addEventListener('click', fecharConfig);
$('#cfg-save').addEventListener('click', salvarConfig);
$('#modal-config').addEventListener('click', (e) => { if (e.target.id === 'modal-config') fecharConfig(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharConfig(); });

// ── início ────────────────────────────────────────────────────────
iniciar();
