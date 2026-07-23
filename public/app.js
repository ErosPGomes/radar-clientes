// Radar de Clientes — lógica do painel
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const SITUACOES = {
  SEM_SITE:      { label: 'Sem site',        prioridade: 5 },
  SOCIAL:        { label: 'Só rede social',  prioridade: 4 },
  FORA_DO_AR:    { label: 'Site fora do ar', prioridade: 3 },
  DESATUALIZADO: { label: 'Site desatualizado', prioridade: 2 },
  OK:            { label: 'Site ok',         prioridade: 1 },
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

// ── utilidades ────────────────────────────────────────────────────
function estrelas(nota) {
  if (nota == null) return '—';
  return `★ ${nota.toFixed(1)}`;
}
function fmtTel(tel) {
  return tel || '';
}
function fmtData(iso) {
  if (!iso) return '';
  try { return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
  catch { return ''; }
}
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
    .replaceAll('{nota}', lead.nota != null ? lead.nota.toFixed(1) : '')
    .replaceAll('{avaliacoes}', lead.avaliacoes ?? '')
    .replaceAll('{cidade}', lead.cidade || '');
}

// ── render ────────────────────────────────────────────────────────
function atualizarStats() {
  $('#stat-total').textContent = LEADS.length;
  $('#stat-semsite').textContent = LEADS.filter((l) => l.situacao === 'SEM_SITE').length;
  $('#stat-contatados').textContent = LEADS.filter((l) => ['contatado', 'respondeu', 'fechado'].includes(l.status)).length;
}

function montarChips() {
  const cont = $('#chips');
  const contagens = { TODOS: LEADS.length };
  for (const k of Object.keys(SITUACOES)) contagens[k] = LEADS.filter((l) => l.situacao === k).length;

  const defs = [['TODOS', 'Todos', null], ...Object.entries(SITUACOES).map(([k, v]) => [k, v.label, k])];
  cont.innerHTML = '';
  for (const [key, label] of defs) {
    if (key !== 'TODOS' && !contagens[key]) continue;
    const b = document.createElement('button');
    b.className = 'chip' + (FILTRO_SIT === key ? ' active' : '');
    b.dataset.sit = key;
    const dot = key === 'TODOS' ? '' : `<span class="dot" style="background:${corSit(key)}"></span>`;
    b.innerHTML = `${dot}${label} <span class="chip-count">${contagens[key]}</span>`;
    b.onclick = () => { FILTRO_SIT = key; render(); };
    cont.appendChild(b);
  }
}
function corSit(k) {
  return { SEM_SITE: '#ff5b38', SOCIAL: '#f5b13d', DESATUALIZADO: '#f5b13d', FORA_DO_AR: '#b58bff', OK: '#948a78' }[k] || '#948a78';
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

  if (!LEADS.length) {
    vazio.hidden = false;
    toolbar.hidden = true;
    return;
  }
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

  const badge = $('.lead-badge', el);
  badge.innerHTML = `<span class="badge badge-${lead.situacao}"><span class="b-dot"></span>${SITUACOES[lead.situacao]?.label || lead.situacao}</span>`;

  const contatadoEl = $('.lead-contatado', el);
  if (lead.contatadoEm || lead.contatado_em) {
    contatadoEl.textContent = `📞 Contatado em ${fmtData(lead.contatadoEm || lead.contatado_em)}`;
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

  // WhatsApp
  const wpp = $('.pill-wpp', el);
  if (lead.whatsapp) {
    wpp.href = `https://wa.me/${lead.whatsapp}?text=${encodeURIComponent(montarMensagem(lead))}`;
    wpp.hidden = false;
    wpp.addEventListener('click', () => marcarContatado(lead));
  }
  // Telefone
  const tel = $('.pill-tel', el);
  if (lead.telefone) {
    tel.href = `tel:${lead.telefone.replace(/\s/g, '')}`;
    $('.pill-tel-num', el).textContent = fmtTel(lead.telefone);
    tel.hidden = false;
  }
  // E-mail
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
  // Site
  const site = $('.pill-site', el);
  if (lead.site) { site.href = lead.site; site.hidden = false; }

  // Status
  const sel = $('.lead-status', el);
  sel.innerHTML = STATUS_OPTS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  sel.value = lead.status || 'novo';
  sel.dataset.status = sel.value;
  sel.addEventListener('change', () => {
    sel.dataset.status = sel.value;
    salvarLead(lead.id, { status: sel.value });
    lead.status = sel.value;
    atualizarStats();
  });

  // Nota
  const noteBtn = $('.lead-note-btn', el);
  const note = $('.lead-note', el);
  note.value = lead.notas || '';
  if (lead.notas) noteBtn.style.color = 'var(--amber)';
  noteBtn.addEventListener('click', () => {
    note.hidden = !note.hidden;
    if (!note.hidden) note.focus();
  });
  note.addEventListener('blur', () => {
    if (note.value !== (lead.notas || '')) {
      salvarLead(lead.id, { notas: note.value });
      lead.notas = note.value;
      noteBtn.style.color = note.value ? 'var(--amber)' : '';
    }
  });

  // Remover
  $('.lead-del', el).addEventListener('click', async () => {
    if (!confirm(`Remover "${lead.empresa}" da lista?`)) return;
    await fetch(`/api/leads/${lead.id}`, { method: 'DELETE' });
    LEADS = LEADS.filter((l) => l.id !== lead.id);
    render();
    toast('Lead removido.');
  });

  return el;
}

function marcarContatado(lead) {
  if (lead.status === 'novo') {
    lead.status = 'contatado';
    salvarLead(lead.id, { status: 'contatado' });
    setTimeout(() => render(), 400);
  }
}

// ── API ───────────────────────────────────────────────────────────
async function salvarLead(id, dados) {
  try {
    await fetch(`/api/leads/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    });
  } catch { toast('Não consegui salvar a alteração.', true); }
}

async function carregarLeads() {
  // Tenta algumas vezes — o servidor pode estar subindo. Se falhar de vez,
  // AVISA em vez de mostrar um radar vazio (que parece perda de dados).
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    try {
      const resp = await fetch('/api/leads');
      if (!resp.ok) throw new Error('status ' + resp.status);
      LEADS = await resp.json();
      render();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  const nota = $('#empty-note');
  if (nota) {
    nota.innerHTML = '⚠ Não consegui carregar seus leads — o servidor pode estar parado. ' +
      'Confira se o <code>npm start</code> está rodando e <a href="#" id="lnk-reload">recarregue</a>. ' +
      'Seus leads continuam salvos no arquivo <code>data/leads.json</code>.';
    const l = $('#lnk-reload');
    if (l) l.onclick = (e) => { e.preventDefault(); location.reload(); };
  }
  toast('Não consegui carregar os leads. Recarregue a página.', true);
}

async function carregarConfig() {
  try {
    const cfg = await (await fetch('/api/config')).json();
    TEMPLATE = cfg.template || '';
    $('#cfg-template').value = TEMPLATE;
    $('#cfg-key-status').innerHTML = cfg.temChave
      ? `<span class="cfg-ok">✓ chave salva (${cfg.chaveMascarada})</span>`
      : '';
    $('#cfg-apify-key-status').innerHTML = cfg.temChaveApify
      ? `<span class="cfg-ok">✓ token salvo (${cfg.chaveApifyMascarada})</span>`
      : '';
    VAGA_ASSUNTO = cfg.vagaTemplateAssunto || '';
    VAGA_CORPO = cfg.vagaTemplateCorpo || '';
    $('#cfg-vaga-assunto').value = VAGA_ASSUNTO;
    $('#cfg-vaga-corpo').value = VAGA_CORPO;
    $('#empty-note').innerHTML = cfg.temChave
      ? ''
      : '⚠ Antes de buscar, adicione sua chave da Serper API em <a id="lnk-cfg" href="#">Configurações</a>.';
    const notaVagas = $('#empty-note-vagas');
    if (notaVagas) {
      notaVagas.innerHTML = cfg.temChaveApify
        ? ''
        : '⚠ Antes de buscar, adicione seu token da Apify em <a id="lnk-cfg-vagas" href="#">Configurações</a>.';
      const lnkV = $('#lnk-cfg-vagas');
      if (lnkV) lnkV.onclick = (e) => { e.preventDefault(); abrirConfig(); };
    }
    const lnk = $('#lnk-cfg');
    if (lnk) lnk.onclick = (e) => { e.preventDefault(); abrirConfig(); };
    return cfg.temChave;
  } catch { return false; }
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

let VAGAS = [];
let FILTRO_VAGA_SIT = 'TODOS';
let FILTRO_VAGA_STATUS = 'TODOS';
let BUSCA_VAGA_TXT = '';
let VAGA_ASSUNTO = '';
let VAGA_CORPO = '';

function montarEmailVaga(vaga) {
  const troca = (txt) => (txt || '')
    .replaceAll('{titulo}', vaga.titulo || '')
    .replaceAll('{empresa}', vaga.empresa || '')
    .replaceAll('{cargo}', vaga.cargoBusca || '')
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
  const defs = [['TODOS', 'Todas', null], ...Object.entries(SITUACAO_VAGA).map(([k, v]) => [k, v.label, k])];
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
    new Date(b.postadaEm || b.criadoEm) - new Date(a.postadaEm || a.criadoEm),
  );
  return arr;
}

function renderVagas() {
  $('#stat-total') && null; // stats do topo continuam sendo dos clientes
  montarChipsVagas();
  montarChipsStatusVagas();

  const cont = $('#resultados-vagas');
  const vazio = $('#vazio-vagas');
  const toolbar = $('#toolbar-vagas');
  cont.innerHTML = '';

  if (!VAGAS.length) {
    vazio.hidden = false;
    toolbar.hidden = true;
    return;
  }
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
  $('.lead-stars', el).textContent = fmtData(vaga.postadaEm) || '';

  const badge = $('.lead-badge', el);
  badge.innerHTML = `<span class="badge badge-${vaga.situacao}"><span class="b-dot"></span>${SITUACAO_VAGA[vaga.situacao]?.label || vaga.situacao}</span>`;

  const sig = $('.lead-signals', el);
  const sinais = [
    vaga.nivel ? `Nível: ${vaga.nivel}` : null,
    vaga.tipoContrato ? `Contrato: ${vaga.tipoContrato}` : null,
    vaga.salario ? `Salário: ${vaga.salario}` : null,
    vaga.candidatos != null ? `${vaga.candidatos} candidatos até agora` : null,
  ].filter(Boolean);
  sinais.forEach((s) => {
    const li = document.createElement('li');
    li.textContent = s;
    sig.appendChild(li);
  });

  const site = $('.pill-site', el);
  if (vaga.link) { site.href = vaga.link; site.hidden = false; }

  const mail = $('.pill-mail', el);
  const { assunto, corpo } = montarEmailVaga(vaga);
  const destino = vaga.emailContato ? vaga.emailContato : '';
  mail.href = `mailto:${destino}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`;
  mail.title = vaga.emailContato ? `Rascunho para ${vaga.emailContato}` : 'Rascunho sem destinatário — a vaga não trouxe e-mail de contato, preencha na hora de enviar';
  mail.hidden = false;

  const sel = $('.lead-status', el);
  sel.innerHTML = STATUS_OPTS_VAGA.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  sel.value = vaga.status || 'novo';
  sel.addEventListener('change', () => {
    salvarVaga(vaga.id, { status: sel.value });
    vaga.status = sel.value;
    montarChipsStatusVagas();
  });

  const noteBtn = $('.lead-note-btn', el);
  const note = $('.lead-note', el);
  note.value = vaga.notas || '';
  if (vaga.notas) noteBtn.style.color = 'var(--amber)';
  noteBtn.addEventListener('click', () => {
    note.hidden = !note.hidden;
    if (!note.hidden) note.focus();
  });
  note.addEventListener('blur', () => {
    if (note.value !== (vaga.notas || '')) {
      salvarVaga(vaga.id, { notas: note.value });
      vaga.notas = note.value;
      noteBtn.style.color = note.value ? 'var(--amber)' : '';
    }
  });

  $('.lead-del', el).addEventListener('click', async () => {
    if (!confirm(`Remover "${vaga.titulo}" da lista?`)) return;
    await fetch(`/api/vagas/${vaga.id}`, { method: 'DELETE' });
    VAGAS = VAGAS.filter((v) => v.id !== vaga.id);
    renderVagas();
    toast('Vaga removida.');
  });

  return el;
}

async function salvarVaga(id, dados) {
  try {
    await fetch(`/api/vagas/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    });
  } catch { toast('Não consegui salvar a alteração.', true); }
}

async function carregarVagas() {
  try {
    const resp = await fetch('/api/vagas');
    if (!resp.ok) throw new Error('status ' + resp.status);
    VAGAS = await resp.json();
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
    const resp = await fetch('/api/vagas/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
    });
    const dados = await resp.json();
    if (!resp.ok) throw new Error(dados.erro || 'Erro na busca.');

    VAGAS = dados.vagas || [];
    FILTRO_VAGA_SIT = 'TODOS';
    FILTRO_VAGA_STATUS = 'TODOS';
    renderVagas();
    toast(dados.novasVagas > 0 ? `🎯 ${dados.novasVagas} vagas no radar!` : 'Busca concluída, nenhuma vaga encontrada.');
    $('#console-hint-vagas').textContent = `${dados.encontradas} vagas encontradas no LinkedIn · ${dados.novasVagas} novas.`;
  } catch (err) {
    toast(err.message, true);
    $('#console-hint-vagas').innerHTML = err.message.includes('Apify')
      ? `${err.message} <a href="#" id="lnk-cfg3">Abrir Configurações</a>`
      : err.message;
    const l = $('#lnk-cfg3');
    if (l) l.onclick = (ev) => { ev.preventDefault(); abrirConfig(); };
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
    const resp = await fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
    });
    const dados = await resp.json();
    if (!resp.ok) throw new Error(dados.erro || 'Erro na busca.');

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
    $('#console-hint').innerHTML = err.message.includes('Serper')
      ? `${err.message} <a href="#" id="lnk-cfg2">Abrir Configurações</a>`
      : err.message;
    const l = $('#lnk-cfg2');
    if (l) l.onclick = (ev) => { ev.preventDefault(); abrirConfig(); };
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
  mostrarScan._t = setInterval(() => {
    i = (i + 1) % FRASES.length;
    $('#scan-text').textContent = FRASES[i];
  }, 1900);
}
function esconderScan() {
  clearInterval(mostrarScan._t);
  $('#scan-overlay').hidden = true;
}

// ── modal de config ───────────────────────────────────────────────
function abrirConfig() { $('#modal-config').hidden = false; $('#cfg-key').focus(); }
function fecharConfig() { $('#modal-config').hidden = true; }
async function salvarConfig() {
  const key = $('#cfg-key').value.trim();
  const apifyKey = $('#cfg-apify-key').value.trim();
  const template = $('#cfg-template').value;
  const vagaTemplateAssunto = $('#cfg-vaga-assunto').value;
  const vagaTemplateCorpo = $('#cfg-vaga-corpo').value;
  await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serperApiKey: key, apifyApiKey: apifyKey, template, vagaTemplateAssunto, vagaTemplateCorpo }),
  });
  $('#cfg-key').value = '';
  $('#cfg-apify-key').value = '';
  TEMPLATE = template;
  VAGA_ASSUNTO = vagaTemplateAssunto;
  VAGA_CORPO = vagaTemplateCorpo;
  await carregarConfig();
  fecharConfig();
  toast('Configurações salvas.');
  if (VAGAS.length) renderVagas();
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
$('#btn-export').addEventListener('click', () => {
  if (!LEADS.length) { toast('Nada para exportar ainda.', true); return; }
  window.location.href = '/api/export.csv';
});
$('#btn-config').addEventListener('click', abrirConfig);
$('#cfg-close').addEventListener('click', fecharConfig);
$('#cfg-cancel').addEventListener('click', fecharConfig);
$('#cfg-save').addEventListener('click', salvarConfig);
$('#modal-config').addEventListener('click', (e) => { if (e.target.id === 'modal-config') fecharConfig(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharConfig(); });

// ── início ────────────────────────────────────────────────────────
carregarConfig();
carregarLeads();
