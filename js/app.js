// Esmero 3D Printing — aplicação de gestão (sem build, JavaScript simples)
(function () {
  const C = window.EsmeroCalc;
  const store = window.EsmeroStore;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  const hojeISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const anoAtual = () => hojeISO().slice(0, 4);

  const S = {
    db: null, calc: [], sessao: null, modo: 'local',
    periodo: { de: `${anoAtual()}-01-01`, ate: `${anoAtual()}-12-31`, preset: 'ano' },
    filtroPedidos: { texto: '', estado: 'todos', pagamento: 'todos' },
    verTabelaMensal: false, modalAberto: false, recarregarPendente: false,
    orc: null,
  };

  // ---------- Formatação ----------
  const fEur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });
  const fNum = (d = 0) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: d, maximumFractionDigits: d });
  const eur = (v) => fEur.format(v || 0);
  const pct = (v, d = 0) => fNum(d).format((v || 0) * 100) + '%';
  const num = (v, d = 0) => fNum(d).format(v || 0);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dataPT = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
  const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  function toast(msg, erro) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'visivel' + (erro ? ' erro' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = ''), erro ? 7000 : 2600);
  }

  // ---------- Tema claro / escuro ----------
  const ICONE_LUA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  const ICONE_SOL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const temaAtual = () => (document.documentElement.dataset.tema === 'escuro' ? 'escuro' : 'claro');
  function botaoTema() {
    const escuro = temaAtual() === 'escuro';
    const rot = escuro ? 'Mudar para tema claro' : 'Mudar para tema escuro';
    return `<button class="tema-btn" id="tema" type="button" aria-label="${rot}" title="${rot}">${escuro ? ICONE_SOL : ICONE_LUA}</button>`;
  }
  function definirTema(t) {
    document.documentElement.dataset.tema = t;
    try { localStorage.setItem('esmero-tema', t); } catch (e) {}
    const m = document.querySelector('meta[name=theme-color]');
    if (m) m.content = t === 'escuro' ? '#1C1712' : '#FAF8F3';
  }
  function ligarTema() {
    const b = $('#tema');
    if (!b) return;
    b.onclick = () => {
      definirTema(temaAtual() === 'escuro' ? 'claro' : 'escuro');
      b.outerHTML = botaoTema();
      ligarTema();
      $('#tema').focus();
    };
  }
  // Enquanto não escolheres um tema, a app acompanha o tema do sistema
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    let guardado = null;
    try { guardado = localStorage.getItem('esmero-tema'); } catch (err) {}
    if (guardado) return;
    document.documentElement.dataset.tema = e.matches ? 'escuro' : 'claro';
    const b = $('#tema');
    if (b) { b.outerHTML = botaoTema(); ligarTema(); }
  });

  function esconderSplash() {
    const s = $('#splash');
    if (!s) return;
    s.classList.add('fora');
    setTimeout(() => s.remove(), 400);
  }

  // Traduz erros do Supabase para algo acionável
  function erroAmigavel(e) {
    const m = (e && e.message) || String(e);
    if (/row-level security|permission denied/i.test(m)) {
      return `O teu email (${S.sessao?.email || '?'}) não está autorizado. Adiciona-o à tabela "membros" no Supabase (ver LEIA-ME).`;
    }
    return m;
  }

  // ---------- Dados ----------
  function recalcular() { S.calc = C.calcularPedidos(S.db); }

  async function carregar() {
    S.db = await store.carregar();
    recalcular();
    try {
      S.tracking = new Map((await store.carregarTracking()).map((t) => [t.pedido, normTracking(t)]));
      S.trackingOk = true; S.trackingErro = '';
    } catch (e) {
      console.warn('Tracking indisponível', e);
      S.tracking = new Map(); S.trackingOk = false;
      S.trackingErro = e.semTabela ? 'sem-tabela' : (e.message || String(e));
    }
  }

  // ---------- Tracking (acompanhamento pelos clientes) ----------
  // Um só estado: o do pedido é o que o cliente vê na página de acompanhamento
  const ETAPAS_CLIENTE = ['Encomenda recebida', 'Em fase de modelagem', 'Em produção', 'Acabamentos', 'Enviado', 'Recebido'];
  const ESTADOS_PEDIDO = ['Orçamento', ...ETAPAS_CLIENTE, 'Recusado', 'Cancelado'];
  const ESTADOS_ABERTOS = ['Orçamento', ...ETAPAS_CLIENTE.slice(0, -1)];
  // Nomes antigos do tracking → nomes atuais
  const ESTADOS_ANTIGOS = { 'Acabamento': 'Acabamentos', 'Pronta para entrega': 'Acabamentos', 'Enviada': 'Enviado', 'Entregue': 'Recebido', 'Aceite': 'Encomenda recebida' };
  const estadoAtual = (e) => ESTADOS_ANTIGOS[e] || e;
  const normTracking = (t) => t && { ...t, estado: estadoAtual(t.estado) };
  // Estado que o cliente vê, a partir das linhas do pedido (se diferirem, conta a menos avançada)
  function estadoCliente(linhas) {
    const ordem = ['Orçamento', ...ETAPAS_CLIENTE];
    const est = linhas.map((l) => estadoAtual(l.estado));
    const confirmadas = est.filter((e) => ETAPAS_CLIENTE.includes(e));
    if (confirmadas.length) return ETAPAS_CLIENTE[Math.min(...confirmadas.map((e) => ETAPAS_CLIENTE.indexOf(e)))];
    if (est.some((e) => e === 'Orçamento')) return 'Orçamento';
    if (est.length && est.every((e) => e === 'Recusado' || e === 'Cancelado')) return 'Cancelada';
    return 'Encomenda recebida';
  }
  const nomeCliente = (n) => String(n || '').trim().replace(/\s+/g, ' ');
  const itensDe = (linhas) => [...linhas].sort((a, b) => C.N(a.ordem) - C.N(b.ordem)).map((l) => ({ descricao: l.descricao || '', qtd: C.N(l.qtd) }));
  const assinaturaItens = (itens) => (itens || []).map((i) => `${i.descricao}|${C.N(i.qtd)}`).join('\n');
  const urlPublica = (codigo) => new URL(`acompanhar/?c=${encodeURIComponent(codigo)}`, location.href.replace(/#.*$/, '')).href;

  // Garante que cada pedido tem código e que as peças/cliente do tracking estão atualizados.
  async function sincronizarTracking() {
    if (!S.trackingOk) return 0;
    let mudancas = 0;
    // Se já está a correr, espera e volta a correr com os dados atuais (pode haver um pedido novo)
    while (S._sincronizando) { try { await S._sincronizando; } catch (e) {} }
    S._sincronizando = (async () => {
      const grupos = new Map();
      for (const l of S.db.pedido) {
        if (!l.pedido) continue;
        if (!grupos.has(l.pedido)) grupos.set(l.pedido, []);
        grupos.get(l.pedido).push(l);
      }
      for (const [pedido, linhas] of grupos) {
        const itens = itensDe(linhas);
        const cliente = nomeCliente(linhas[0].cliente);
        const t = S.tracking.get(pedido);
        const estado = estadoCliente(linhas);
        try {
          if (!t) {
            const novo = await store.criarTracking({ pedido, estado, cliente, itens, historico: [{ estado, data: new Date().toISOString() }] });
            S.tracking.set(pedido, normTracking(novo));
            mudancas++;
          } else if (assinaturaItens(t.itens) !== assinaturaItens(itens) || t.cliente !== cliente || t.estado !== estado) {
            const campos = { itens, cliente };
            if (t.estado !== estado) { campos.estado = estado; campos.historico = [...(t.historico || []), { estado, data: new Date().toISOString() }]; }
            const at = await store.atualizarTracking(pedido, campos);
            if (at) S.tracking.set(pedido, normTracking(at));
            mudancas++;
          }
        } catch (e) {
          console.error('Tracking', pedido, e);
        }
      }
    })();
    try { await S._sincronizando; } finally { S._sincronizando = null; }
    return mudancas;
  }

  // Grava uma vez as linhas que ainda tinham estados antigos (Aceite → Encomenda recebida, Entregue → Recebido)
  async function migrarEstadosAntigos() {
    try {
      const fresco = await store.carregar();
      let escreveu = 0;
      for (const l of fresco._migrarEstados || []) { await store.guardar('pedido', l); escreveu++; }
      // Uma única vez (marcado nas listas): antes, o estado do cliente era escolhido à parte.
      // Se estava mais avançado do que o das peças, as peças passam a ter esse estado.
      const listas = (fresco._listasRec && fresco._listasRec[0]) || { id: 'listas' };
      if (S.trackingOk && !listas.estadosUnificados) {
        const grupos = new Map();
        for (const l of fresco.pedido) { if (!l.pedido) continue; if (!grupos.has(l.pedido)) grupos.set(l.pedido, []); grupos.get(l.pedido).push(l); }
        for (const [pedido, linhas] of grupos) {
          const t = S.tracking.get(pedido);
          if (!t || !ETAPAS_CLIENTE.includes(t.estado)) continue;
          const atual = estadoCliente(linhas);
          const iT = ETAPAS_CLIENTE.indexOf(t.estado), iL = ETAPAS_CLIENTE.indexOf(atual);
          if (atual !== 'Orçamento' && iT <= iL) continue;
          for (const l of linhas) {
            if (l.estado === 'Recusado' || l.estado === 'Cancelado' || l.estado === t.estado) continue;
            await store.guardar('pedido', { ...l, estado: t.estado });
            escreveu++;
          }
        }
        await store.guardar('listas', { ...listas, estadosUnificados: true });
        escreveu++;
      }
      if (escreveu) await carregar();
      return escreveu;
    } catch (e) { console.error('Migrar estados', e); return 0; }
  }

  async function copiarTexto(texto) {
    try { await navigator.clipboard.writeText(texto); toast('Link copiado'); }
    catch (e) { window.prompt('Copia o link:', texto); }
  }

  async function guardar(tipo, rec) {
    try {
      await store.guardar(tipo, rec);
      await carregar();
      render();
      toast('Guardado');
      return true;
    } catch (e) {
      console.error(e);
      toast('Erro ao guardar: ' + erroAmigavel(e), true);
      return false;
    }
  }

  async function apagar(tipo, id, descricao) {
    if (!confirm(`Apagar ${descricao}? Esta ação não pode ser desfeita.`)) return false;
    try {
      await store.apagar(tipo, id);
      await carregar();
      render();
      toast('Apagado');
      return true;
    } catch (e) {
      toast('Erro ao apagar: ' + erroAmigavel(e), true);
      return false;
    }
  }

  // ---------- Campos de formulário ----------
  // tipos: text, number, date, select, datalist, pct, textarea
  function campoHTML(f, rec) {
    const v = rec[f.k];
    const id = 'f-' + f.k;
    const ajuda = f.ajuda ? `<span class="ajuda">${esc(f.ajuda)}</span>` : '';
    let input;
    if (f.tipo === 'select') {
      const ops = (typeof f.ops === 'function' ? f.ops() : f.ops) || [];
      let lista = f.vazio ? ['', ...ops] : ops;
      if (v != null && v !== '' && !lista.some((o) => String(o) === String(v))) lista = [v, ...lista];
      input = `<select id="${id}" name="${f.k}">${lista.map((o) => `<option value="${esc(o)}" ${String(o) === String(v ?? '') ? 'selected' : ''}>${esc(o || f.vazio || '—')}</option>`).join('')}</select>`;
    } else if (f.tipo === 'datalist') {
      const ops = (typeof f.ops === 'function' ? f.ops() : f.ops) || [];
      input = `<input id="${id}" name="${f.k}" list="${id}-l" value="${esc(v)}" autocomplete="off"><datalist id="${id}-l">${ops.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>`;
    } else if (f.tipo === 'textarea') {
      input = `<textarea id="${id}" name="${f.k}">${esc(v)}</textarea>`;
    } else if (f.tipo === 'pct') {
      const show = v === '' || v === null || v === undefined ? '' : String(Math.round(C.N(v) * 10000) / 100).replace('.', ',');
      input = `<input id="${id}" name="${f.k}" inputmode="decimal" value="${esc(show)}" placeholder="${esc(f.placeholder || '')}">`;
    } else if (f.tipo === 'number') {
      const show = v === '' || v === null || v === undefined ? '' : String(v).replace('.', ',');
      input = `<input id="${id}" name="${f.k}" inputmode="decimal" value="${esc(show)}" placeholder="${esc(f.placeholder || '')}">`;
    } else {
      input = `<input id="${id}" name="${f.k}" type="${f.tipo === 'date' ? 'date' : 'text'}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}" ${f.obrigatorio ? 'required' : ''}>`;
    }
    return `<div class="campo" ${f.largo ? 'style="grid-column: 1 / -1"' : ''}><label for="${id}">${esc(f.label)}</label>${input}${ajuda}</div>`;
  }

  function grupoHTML(titulo, campos, rec) {
    return `<div class="grupo-form">${titulo ? `<h3>${esc(titulo)}</h3>` : ''}<div class="grelha">${campos.map((f) => campoHTML(f, rec)).join('')}</div></div>`;
  }

  function lerCampos(campos, raiz, base = {}) {
    const out = { ...base };
    for (const f of campos) {
      const el = raiz.querySelector(`[name="${f.k}"]`);
      if (!el) continue;
      const raw = el.value.trim();
      if (f.tipo === 'number' || f.tipo === 'pct') {
        if (raw === '') out[f.k] = '';
        else {
          const n = parseFloat(raw.replace(/\s/g, '').replace(',', '.'));
          out[f.k] = isFinite(n) ? (f.tipo === 'pct' ? n / 100 : n) : '';
        }
      } else out[f.k] = raw;
    }
    return out;
  }

  // ---------- Modal ----------
  function abrirModal({ titulo, subtitulo = '', corpo, rodape, aoAbrir }) {
    fecharMais();
    S.modalAberto = true;
    document.body.classList.add('modal-aberto');
    const raiz = $('#modal-raiz');
    raiz.innerHTML = `<div class="modal-fundo"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-titulo">
      <div class="modal-cab"><div><h2 id="modal-titulo">${esc(titulo)}</h2>${subtitulo ? `<p class="muted">${subtitulo}</p>` : ''}</div>
      <button class="fechar" aria-label="Fechar" data-fechar>×</button></div>
      <form id="modal-form" novalidate>${corpo}<div class="modal-rodape">${rodape}</div></form></div></div>`;
    const fundo = $('.modal-fundo', raiz);
    fundo.addEventListener('mousedown', (e) => { if (e.target === fundo) fecharModal(); });
    $('[data-fechar]', raiz).onclick = fecharModal;
    document.addEventListener('keydown', escModal);
    const form = $('#modal-form', raiz);
    form.addEventListener('submit', (e) => e.preventDefault());
    if (aoAbrir) aoAbrir(form);
    const primeiro = $('input, select, textarea', form);
    if (primeiro && window.innerWidth > 860) primeiro.focus();
    return form;
  }
  function escModal(e) { if (e.key === 'Escape') fecharModal(); }
  function fecharModal() {
    $('#modal-raiz').innerHTML = '';
    S.modalAberto = false;
    document.removeEventListener('keydown', escModal);
    document.body.classList.remove('modal-aberto');
    if (S.recarregarPendente) { S.recarregarPendente = false; S.renderPendente = false; carregar().then(render); }
    else if (S.renderPendente) { S.renderPendente = false; render(); }
  }

  // ---------- Estrutura ----------
  const ROTAS = [
    ['dashboard', 'Dashboard'], ['pedidos', 'Pedidos'], ['clientes', 'Clientes'], ['orcamento', 'Orçamento rápido'],
    ['custos', 'Materiais e despesas'], ['definicoes', 'Definições'],
  ];
  // Endereços antigos continuam a funcionar
  const ROTAS_ANTIGAS = { materiais: 'custos', despesas: 'custos', impressora: 'dashboard' };
  // Navegação inferior (telemóvel): 4 atalhos + "Mais"
  const ICONES = {
    dashboard: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
    pedidos: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h8"/>',
    orcamento: '<rect x="5" y="2" width="14" height="20"/><path d="M8 6h8M8 11h2M12 11h2M16 11v6M8 15h2M12 15h2M8 19h6"/>',
    clientes: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-7 7-7s7 3 7 7M16 4a4 4 0 0 1 0 8M18 14c2.5 1 4 3.5 4 7"/>',
    mais: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  };
  const icone = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">${ICONES[k]}</svg>`;
  const NAV_INFERIOR = [['dashboard', 'Início'], ['pedidos', 'Pedidos'], ['orcamento', 'Orçamento'], ['clientes', 'Clientes']];
  const NAV_MAIS = ROTAS.filter(([k]) => !NAV_INFERIOR.some(([n]) => n === k));
  const ehMovel = () => window.matchMedia('(max-width: 760px)').matches;

  function abrirMais() {
    fecharMais();
    const rota = rotaAtual();
    const el = document.createElement('div');
    el.className = 'folha-fundo';
    el.id = 'folha-mais';
    el.innerHTML = `<div class="folha" role="dialog" aria-modal="true" aria-label="Mais secções">
      <div class="folha-pega"></div>
      ${NAV_MAIS.map(([k, n]) => `<a href="#${k}" class="${k === rota ? 'ativo' : ''}" ${k === rota ? 'aria-current="page"' : ''}>${n}</a>`).join('')}
      <div class="folha-conta"><span class="sync ${S.modo === 'local' ? 'local' : ''}">${S.modo === 'local' ? 'Modo local' : esc(S.sessao?.email || '')}</span>
        ${S.modo !== 'local' ? '<button class="btn ghost peq" id="sair-movel">Sair</button>' : ''}</div></div>`;
    document.body.appendChild(el);
    el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('a')) fecharMais(); });
    const sm = $('#sair-movel', el);
    if (sm) sm.onclick = async () => { await store.sair(); location.reload(); };
    document.addEventListener('keydown', escMais);
    document.body.classList.add('sem-scroll');
    const bm = $('#btn-mais');
    if (bm) bm.setAttribute('aria-expanded', 'true');
    const primeiro = $('a, button', el);
    if (primeiro) primeiro.focus();
  }
  function escMais(e) {
    if (e.key === 'Escape') { fecharMais(); const bm = $('#btn-mais'); if (bm) bm.focus(); return; }
    if (e.key === 'Tab') { // manter o foco dentro da folha
      const foco = $$('#folha-mais a, #folha-mais button');
      if (!foco.length) return;
      const [pri, ult] = [foco[0], foco[foco.length - 1]];
      if (e.shiftKey && document.activeElement === pri) { e.preventDefault(); ult.focus(); }
      else if (!e.shiftKey && document.activeElement === ult) { e.preventDefault(); pri.focus(); }
    }
  }
  function fecharMais() {
    const el = $('#folha-mais');
    if (el) el.remove();
    document.removeEventListener('keydown', escMais);
    document.body.classList.remove('sem-scroll');
    const bm = $('#btn-mais');
    if (bm) bm.setAttribute('aria-expanded', 'false');
  }

  const rotaAtual = () => {
    let r = (location.hash || '#dashboard').slice(1);
    r = ROTAS_ANTIGAS[r] || r;
    return ROTAS.some(([k]) => k === r) ? r : 'dashboard';
  };

  function render() {
    if (!S.db) return;
    const tipAntigo = $('#tooltip');
    if (tipAntigo) tipAntigo.hidden = true;
    const rota = rotaAtual();
    const app = $('#app');
    const y = window.scrollY;
    app.innerHTML = `
      ${S.modo === 'local' ? '<div class="aviso-local">Modo local — os dados ficam só neste browser. Liga o Supabase (ver LEIA-ME) para partilhar.</div>' : ''}
      <header class="topo"><div class="topo-linha">
        <a class="marca" href="#dashboard"><img src="img/icon-192.png" alt=""><span><b>ESMERO</b><small>3D Printing</small></span></a>
        <nav class="tabs" aria-label="Secções">${ROTAS.map(([k, n]) => `<a href="#${k}" class="${k === rota ? 'ativo' : ''}">${n}</a>`).join('')}</nav>
        <div class="utilizador">${botaoTema()}<span class="sync ${S.modo === 'local' ? 'local' : ''}">${S.modo === 'local' ? 'Local' : esc(S.sessao?.email || '')}</span>
          ${S.modo !== 'local' ? '<button class="btn ghost peq" id="sair">Sair</button>' : ''}</div>
      </div></header>
      <main id="vista"></main>
      <nav class="nav-inferior" aria-label="Navegação principal">
        ${NAV_INFERIOR.map(([k, n]) => `<a href="#${k}" class="${k === rota ? 'ativo' : ''}" ${k === rota ? 'aria-current="page"' : ''}>${icone(k)}<span>${n}</span></a>`).join('')}
        <button type="button" id="btn-mais" class="${NAV_MAIS.some(([k]) => k === rota) ? 'ativo' : ''}" aria-haspopup="dialog" aria-expanded="false" aria-label="${NAV_MAIS.some(([k]) => k === rota) ? `Mais, atual: ${NAV_MAIS.find(([k]) => k === rota)[1]}` : 'Mais secções'}">${icone('mais')}<span>Mais</span></button>
      </nav>`;
    $('#btn-mais').onclick = abrirMais;
    ligarTema();
    const sair = $('#sair');
    if (sair) sair.onclick = async () => { await store.sair(); location.reload(); };
    const vista = $('#vista');
    VISTAS[rota](vista);
    if (render._rota === rota) window.scrollTo(0, y); else window.scrollTo(0, 0);
    render._rota = rota;
  }

  // ---------- Peças de UI ----------
  const kpi = (rot, val, sub = '', cls = '') => `<div class="kpi ${cls}"><span class="rot">${esc(rot)}</span><span class="val">${val}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</div>`;

  function tagEstado(e) {
    const m = { 'Orçamento': 'neutro', 'Encomenda recebida': 'aviso', 'Em fase de modelagem': 'aviso', 'Em produção': 'escuro', 'Acabamentos': 'escuro',
      'Enviado': 'escuro', 'Recebido': 'ok', 'Recusado': 'mau', 'Cancelado': 'mau' };
    return `<span class="tag ${m[e] || 'neutro'}">${esc(e || '—')}</span>`;
  }
  function tagPagamento(s) {
    if (s === '—') return '<span class="muted">—</span>';
    const cls = s === 'Pago' ? 'ok' : s.startsWith('Parcial') ? 'aviso' : 'mau';
    return `<span class="tag ${cls}">${esc(s)}</span>`;
  }

  // mob: 'titulo' (cabeçalho do cartão no telemóvel) | 'ocultar' (escondida no telemóvel)
  const classeTd = (c) => [c.n ? 'n' : '', c.mob === 'titulo' ? 'titulo' : '', c.mob === 'ocultar' ? 'sem-movel' : ''].filter(Boolean).join(' ');
  function tabela(colunas, linhas, { rodape, clique, vazio = 'Sem registos.' } = {}) {
    if (!linhas.length) return `<div class="vazio">${vazio}</div>`;
    return `<div class="tabela-wrap"><table>
      <thead><tr>${colunas.map((c) => `<th class="${c.n ? 'n' : ''}">${esc(c.t)}</th>`).join('')}</tr></thead>
      <tbody>${linhas.map((l, i) => l.__grupo ? `<tr class="grupo"><td colspan="${colunas.length}">${l.__grupo}</td></tr>` :
        `<tr ${clique ? `class="clicavel" data-i="${i}" tabindex="0"` : ''}>${colunas.map((c) => `<td class="${classeTd(c)}" data-label="${esc(c.t)}">${c.f(l)}</td>`).join('')}</tr>`).join('')}</tbody>
      ${rodape ? `<tfoot><tr>${rodape.map((r, i) => `<td class="${colunas[i] ? classeTd(colunas[i]) : ''}${r === '' ? ' vazia' : ''}" data-label="${esc(colunas[i]?.t || '')}">${r}</td>`).join('')}</tr></tfoot>` : ''}
    </table></div>`;
  }
  function ligarCliques(raiz, linhas, fn) {
    $$('tr.clicavel', raiz).forEach((tr) => {
      const ir = () => fn(linhas[+tr.dataset.i]);
      tr.onclick = ir;
      tr.onkeydown = (e) => { if (e.key === 'Enter') ir(); };
    });
  }

  // Gráfico de barras agrupadas (receita vs lucro por mês) com tooltip
  function graficoMensal(dados) {
    const estreito = ehMovel();
    const W = estreito ? 400 : 960, H = estreito ? 280 : 300, mL = estreito ? 46 : 56, mR = 4, mT = 12, mB = 28;
    const vals = dados.flatMap((d) => [d.receita, d.lucro]);
    let max = Math.max(1, ...vals), min = Math.min(0, ...vals);
    const passo = escalaPasso((max - min) / 4);
    max = Math.ceil(max / passo) * passo; min = Math.floor(min / passo) * passo;
    const y = (v) => mT + (H - mT - mB) * (1 - (v - min) / (max - min));
    const banda = (W - mL - mR) / dados.length;
    const bw = Math.min(18, banda * 0.32);
    const linhasGrade = [];
    for (let v = min; v <= max + 1e-9; v += passo) linhasGrade.push(v);
    const barra = (x, v, cor) => {
      const y0 = y(0), y1 = y(v);
      return `<rect x="${x}" y="${Math.min(y0, y1)}" width="${bw}" height="${Math.max(v === 0 ? 0 : 1, Math.abs(y1 - y0))}" fill="${cor}"/>`;
    };
    return `<div class="legenda"><span><i style="background:var(--serie-1)"></i>Receita s/ IVA</span><span><i style="background:var(--serie-2)"></i>Lucro</span></div>
      <div class="grafico ${estreito ? 'estreito' : ''}" id="graf-mensal"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Receita e lucro por mês">
      <g class="grade">${linhasGrade.map((v) => `<line x1="${mL}" x2="${W - mR}" y1="${y(v)}" y2="${y(v)}" ${v === 0 ? 'style="stroke:var(--eixo-zero)"' : ''}/>`).join('')}</g>
      <g class="eixo">${linhasGrade.map((v) => `<text x="${mL - 6}" y="${y(v) + 4}" text-anchor="end">${rotuloEixo(v, estreito)}</text>`).join('')}
        ${dados.map((d, i) => `<text x="${mL + banda * i + banda / 2}" y="${H - 8}" text-anchor="middle">${MESES[i]}</text>`).join('')}</g>
      ${dados.map((d, i) => { const cx = mL + banda * i + banda / 2; return barra(cx - bw - 1, d.receita, 'var(--serie-1)') + barra(cx + 1, d.lucro, 'var(--serie-2)'); }).join('')}
      ${dados.map((d, i) => `<rect class="alvo" data-i="${i}" x="${mL + banda * i}" y="${mT}" width="${banda}" height="${H - mT - mB}" fill="transparent"/>`).join('')}
      </svg></div>`;
  }
  function rotuloEixo(v, curto) {
    if (curto && Math.abs(v) >= 1000) return num(v / 1000, Math.abs(v) % 1000 ? 1 : 0) + 'k €';
    return num(v) + ' €';
  }
  function escalaPasso(bruto) {
    const p = Math.pow(10, Math.floor(Math.log10(bruto || 1)));
    const n = bruto / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }
  function ligarTooltipMensal(dados) {
    const tip = $('#tooltip');
    const esconder = () => { tip.hidden = true; $$('#graf-mensal .alvo').forEach((x) => (x.style.fill = '')); };
    const fora = (e) => { if (!e.target.closest || !e.target.closest('#graf-mensal')) esconder(); };
    document.removeEventListener('pointerdown', ligarTooltipMensal._fora);
    ligarTooltipMensal._fora = fora;
    document.addEventListener('pointerdown', fora);
    $$('#graf-mensal .alvo').forEach((r) => {
      const mostrar = (e) => {
        $$('#graf-mensal .alvo').forEach((x) => (x.style.fill = ''));
        const d = dados[+r.dataset.i];
        tip.innerHTML = `<b>${MESES[+r.dataset.i]} ${d.mes.slice(0, 4)}</b>
          <div class="linha"><span><i style="background:var(--serie-1)"></i>Receita</span><span>${eur(d.receita)}</span></div>
          <div class="linha"><span><i style="background:var(--serie-2)"></i>Lucro</span><span>${eur(d.lucro)}</span></div>
          <div class="linha"><span>Pedidos</span><span>${d.pedidos}</span></div>`;
        tip.hidden = false;
        const largura = tip.offsetWidth || 180;
        const x = Math.max(8, Math.min(e.clientX + 14, window.innerWidth - largura - 8));
        const yTop = e.pointerType === 'touch' ? e.clientY - tip.offsetHeight - 16 : e.clientY + 14;
        tip.style.left = x + 'px'; tip.style.top = Math.max(8, yTop) + 'px';
        r.style.fill = 'var(--hover-alvo)';
      };
      r.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') mostrar(e); });
      r.addEventListener('pointerdown', mostrar);
      r.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { tip.hidden = true; r.style.fill = ''; } });
    });
  }

  function barrasH(obj) {
    const total = Object.values(obj).reduce((a, b) => a + b, 0);
    const max = Math.max(...Object.values(obj), 0.0001);
    return `<div class="barras-h">${Object.entries(obj).map(([k, v]) => `<div class="linha" title="${esc(k)}: ${eur(v)} (${pct(total ? v / total : 0, 1)})">
      <span>${esc(k)}</span><div class="pista"><div class="enc" style="width:${(v / max) * 100}%"></div></div><span class="num" style="text-align:right">${eur(v)}</span></div>`).join('')}
      <div class="linha" style="font-weight:800"><span>Total</span><span></span><span class="num" style="text-align:right">${eur(total)}</span></div></div>`;
  }

  function seletorPeriodo() {
    const p = S.periodo;
    const ano = anoAtual();
    const presets = [['ano', 'Este ano'], ['mes', 'Este mês'], ['anterior', `${+ano - 1}`], ['tudo', 'Tudo']];
    return `<div class="filtros" id="periodo">
      <div class="chips">${presets.map(([k, n]) => `<button class="chip ${p.preset === k ? 'ativo' : ''}" data-preset="${k}">${n}</button>`).join('')}</div>
      <div class="campo"><label for="p-de">De</label><input type="date" id="p-de" value="${p.de}"></div>
      <div class="campo"><label for="p-ate">Até</label><input type="date" id="p-ate" value="${p.ate}"></div>
    </div>`;
  }
  function ligarPeriodo() {
    $$('#periodo [data-preset]').forEach((b) => b.onclick = () => {
      const ano = anoAtual(), hoje = hojeISO();
      const k = b.dataset.preset;
      if (k === 'ano') S.periodo = { de: `${ano}-01-01`, ate: `${ano}-12-31`, preset: k };
      if (k === 'mes') { const m = hoje.slice(0, 7); const fim = new Date(+ano, +m.slice(5), 0).getDate(); S.periodo = { de: `${m}-01`, ate: `${m}-${fim}`, preset: k }; }
      if (k === 'anterior') S.periodo = { de: `${ano - 1}-01-01`, ate: `${ano - 1}-12-31`, preset: k };
      if (k === 'tudo') {
        const datas = S.db.pedido.map((l) => l.data).filter(Boolean).sort();
        S.periodo = { de: datas[0] || `${ano}-01-01`, ate: [datas[datas.length - 1] || hoje, `${ano}-12-31`].sort()[1], preset: k };
      }
      render();
    });
    ['p-de', 'p-ate'].forEach((id) => $('#' + id).onchange = () => {
      const de = $('#p-de').value, ate = $('#p-ate').value;
      if (de && ate) { S.periodo = { de, ate, preset: '' }; render(); }
    });
  }

  // =====================================================================
  const VISTAS = {};

  // ---------- Dashboard ----------
  VISTAS.dashboard = (v) => {
    const { de, ate } = S.periodo;
    const d = C.dashboard(S.db, S.calc, de, ate, hojeISO());
    const m = C.manutencao(S.db, S.calc);
    const i = C.impressora(S.db, S.calc, de, ate, hojeISO(), m);
    const ano = de.slice(0, 4);
    const mensal = C.mensal(S.calc, ano);
    const grupoTab = (titulo, lista) => {
      const linhas = lista.filter((x) => x.pedidos || x.receita);
      return `<div><h3 style="margin-bottom:12px">${titulo}</h3>${tabela([
        { t: titulo.replace('Por ', '').replace(/^./, (c) => c.toUpperCase()), f: (x) => esc(x.nome) }, { t: 'Pedidos', n: 1, f: (x) => x.pedidos },
        { t: 'Receita s/ IVA', n: 1, f: (x) => eur(x.receita) }, { t: 'Lucro', n: 1, f: (x) => eur(x.lucro) },
        { t: 'Margem', n: 1, f: (x) => pct(x.margem) }, { t: '% receita', n: 1, f: (x) => pct(x.pct) },
      ], linhas, { vazio: 'Sem vendas no período.' })}</div>`;
    };
    v.innerHTML = `
      <div class="cab-pagina"><div><h1>Dashboard</h1><p>Só contam como venda os pedidos de "Encomenda recebida" a "Recebido" (exceto as métricas de conversão).</p></div>
        <a class="btn" href="#pedidos" id="novo-dash">+ Novo pedido</a></div>
      ${seletorPeriodo()}
      <section class="seccao" style="margin-top:0"><h3>Resumo</h3><div class="kpis">
        ${kpi('Receita c/ IVA', eur(d.receitaCom), `${eur(d.receita)} sem IVA`, 'destaque')}
        ${kpi('Lucro líquido', eur(d.lucroLiquido), `Lucro bruto ${eur(d.lucro)} − despesas ${eur(d.despOp)}`, 'escuro')}
        ${kpi('Margem média', pct(d.margem, 1), 'Lucro bruto ÷ receita s/ IVA')}
        ${kpi('Pedidos ganhos', num(d.ganhos), `${num(d.pecas)} peças · conversão ${pct(d.conversao)}`)}
      </div></section>
      <section class="seccao"><h3>Dinheiro e investimento</h3><div class="kpis">
        ${kpi('Falta receber', eur(d.faltaReceber), `Recebido: ${eur(d.recebido)}`, d.faltaReceber > 0 ? 'destaque' : '')}
        ${kpi('Pedidos em aberto', num(d.emAberto), 'Orçamentos e encomendas por entregar')}
        ${kpi('IVA a entregar', eur(d.ivaEntregar), '0 se isento')}
        ${kpi('Payback restante', d.payback === null ? '—' : num(d.payback, 1) + ' meses', `${pct(d.recuperadoPct, 1)} do investimento recuperado`)}
      </div></section>
      <section class="seccao"><h3>Impressora</h3><div class="kpis">
        ${kpi('Horas de impressão', num(i.horas, 1) + ' h', `${num(i.placas)} placas · ${num(i.falhadas)} falhadas`)}
        ${kpi('Lucro por hora de máquina', eur(d.lucroHora), '€ ganhos por hora a imprimir')}
        ${kpi('Taxa de falhas', pct(i.taxaFalhasReal, 1), `Prevista nos custos: ${pct(i.taxaFalhasParam)}`)}
        ${kpi('Filamento consumido', num(i.filKg, 2) + ' kg', `Energia: ${num(i.kwh, 1)} kWh · ${eur(i.cEn)}`)}
        ${kpi('Vida útil consumida', pct(i.vidaPct, 1), `${num(i.horasTotal, 1)} h de ${num(i.vidaUtil)} h (desde sempre)`)}
        ${kpi('Manutenção em atraso', num(i.atraso), i.atraso ? 'Ver plano de manutenção abaixo' : 'Tudo em dia', i.atraso ? 'destaque' : '')}
      </div></section>
      <section class="seccao"><div class="cab-pagina" style="margin-bottom:8px"><h3>Evolução mensal ${ano}</h3>
        <button class="btn ghost peq" id="tog-tab">${S.verTabelaMensal ? 'Ver gráfico' : 'Ver tabela'}</button></div>
        ${S.verTabelaMensal ? tabela([
          { t: 'Mês', f: (x) => MESES[+x.mes.slice(5) - 1] }, { t: 'Receita s/ IVA', n: 1, f: (x) => eur(x.receita) },
          { t: 'Custo', n: 1, f: (x) => eur(x.custo) }, { t: 'Lucro', n: 1, f: (x) => eur(x.lucro) }, { t: 'Margem', n: 1, f: (x) => pct(x.margem) },
          { t: 'Pedidos', n: 1, f: (x) => x.pedidos }, { t: 'Horas impressão', n: 1, f: (x) => num(x.horas, 1) }, { t: 'Lucro acumulado', n: 1, f: (x) => eur(x.acum) },
        ], mensal, { rodape: ['Total', eur(mensal.reduce((a, b) => a + b.receita, 0)), eur(mensal.reduce((a, b) => a + b.custo, 0)), eur(mensal.reduce((a, b) => a + b.lucro, 0)), '', mensal.reduce((a, b) => a + b.pedidos, 0), num(mensal.reduce((a, b) => a + b.horas, 0), 1), ''] }) : graficoMensal(mensal)}
      </section>
      <section class="seccao duas">
        <div><h3 style="margin-bottom:12px">Decomposição do custo</h3>${barrasH(d.custos)}</div>
        ${grupoTab('Por canal', d.porCanal)}
      </section>
      <section class="seccao duas">${grupoTab('Por categoria', d.porCategoria)}${grupoTab('Por material', d.porMaterial)}</section>
      ${secaoManutencao(m)}`;
    ligarPeriodo();
    ligarManutencao(v, m);
    $('#tog-tab').onclick = () => { S.verTabelaMensal = !S.verTabelaMensal; render(); };
    $('#novo-dash').onclick = (e) => { e.preventDefault(); location.hash = '#pedidos'; setTimeout(() => editarPedido(null), 0); };
    if (!S.verTabelaMensal) ligarTooltipMensal(mensal);
  };

  // ---------- Pedidos ----------
  const L = () => S.db.listas || {};
  const camposPedido = () => [
    { grupo: 'Pedido', k: 'pedido', label: 'ID do pedido', tipo: 'datalist', ops: () => [...new Set(S.db.pedido.map((p) => p.pedido))], ajuda: 'Linhas com o mesmo ID formam um pedido' },
    { grupo: 'Pedido', k: 'data', label: 'Data', tipo: 'date' },
    { grupo: 'Pedido', k: 'cliente', label: 'Cliente', tipo: 'datalist', ops: () => S.db.cliente.map((c) => c.nome) },
    { grupo: 'Pedido', k: 'canal', label: 'Canal', tipo: 'select', ops: () => S.db.canal.map((c) => c.nome) },
    { grupo: 'Pedido', k: 'estado', label: 'Estado', tipo: 'select', ops: () => ESTADOS_PEDIDO, ajuda: 'Vale para o pedido inteiro e é o que o cliente vê' },
    { grupo: 'Pedido', k: 'pago', label: 'Pago?', tipo: 'select', ops: () => L().pago },
    { grupo: 'Pedido', k: 'valorPago', label: 'Valor já pago (€)', tipo: 'number', ajuda: 'Só se Parcial' },
    { grupo: 'Peça', k: 'descricao', label: 'Peça / descrição', tipo: 'text', largo: 1 },
    { grupo: 'Peça', k: 'categoria', label: 'Categoria', tipo: 'select', ops: () => L().categorias, vazio: '—' },
    { grupo: 'Peça', k: 'material', label: 'Material', tipo: 'select', ops: () => S.db.material.map((m) => m.nome) },
    { grupo: 'Peça', k: 'cor', label: 'Cor', tipo: 'text' },
    { grupo: 'Peça', k: 'qtd', label: 'Quantidade (peças)', tipo: 'number' },
    { grupo: 'Peça', k: 'pecasPlaca', label: 'Peças por placa', tipo: 'number' },
    { grupo: 'Peça', k: 'perfil', label: 'Perfil de impressão', tipo: 'text', largo: 1 },
    { grupo: 'Do Bambu Studio (por placa)', k: 'tempoPlaca', label: 'Tempo por placa (h)', tipo: 'number' },
    { grupo: 'Do Bambu Studio (por placa)', k: 'pesoPlaca', label: 'Peso por placa (g)', tipo: 'number' },
    { grupo: 'Do Bambu Studio (por placa)', k: 'purgaPlaca', label: 'Purga / flush por placa (g)', tipo: 'number' },
    { grupo: 'Do Bambu Studio (por placa)', k: 'placasFalhadas', label: 'Placas falhadas', tipo: 'number' },
    { grupo: 'Trabalho e extras', k: 'moPlacaMin', label: 'Mão-de-obra por placa (min)', tipo: 'number' },
    { grupo: 'Trabalho e extras', k: 'posPecaMin', label: 'Pós-processamento por peça (min)', tipo: 'number' },
    { grupo: 'Trabalho e extras', k: 'embalagens', label: 'Nº embalagens', tipo: 'number' },
    { grupo: 'Trabalho e extras', k: 'extras', label: 'Extras (€)', tipo: 'number' },
    { grupo: 'Preço', k: 'margemAlvo', label: 'Margem alvo (%)', tipo: 'pct', placeholder: 'vazio = do canal' },
    { grupo: 'Preço', k: 'precoFinal', label: 'Preço final acordado c/ IVA (€)', tipo: 'number', placeholder: 'vazio = proposto' },
  ];

  function formAgrupado(campos, rec) {
    const grupos = [];
    for (const f of campos) {
      let g = grupos.find((x) => x.n === f.grupo);
      if (!g) grupos.push((g = { n: f.grupo, c: [] }));
      g.c.push(f);
    }
    return grupos.map((g) => grupoHTML(g.n, g.c, rec)).join('');
  }

  function proximoIdPedido() {
    const nums = S.db.pedido.map((p) => parseInt(String(p.pedido).replace(/\D/g, ''), 10)).filter((n) => isFinite(n));
    return 'P' + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0');
  }

  function painelCalcPedido(l) {
    const tmp = { ...S.db, pedido: [...S.db.pedido.filter((x) => x.id !== l.id), l] };
    const c = C.calcularPedidos(tmp).find((x) => x.id === l.id).c;
    return `<div class="calc-ao-vivo">
      ${kpi('Custo total', eur(c.custo), `${eur(c.custoPeca)} / peça`)}
      ${kpi('Preço proposto c/ IVA', eur(c.propostoCom), `${eur(c.propostoPeca)} / peça · margem ${pct(c.margem)}`)}
      ${kpi('Preço final c/ IVA', eur(c.final), '', 'destaque')}
      ${kpi('Lucro', eur(c.lucro), `Margem real ${pct(c.margemReal, 1)}`, 'escuro')}
      ${kpi('Impressão', num(c.horas, 1) + ' h', `${c.placas} placa(s) · ${num(c.filG)} g`)}
      ${kpi('Pagamento', esc(c.situacao), c.venda ? `Falta ${eur(c.falta)}` : 'Não conta como venda')}
    </div>
    <details style="margin-top:12px"><summary class="muted" style="cursor:pointer">Ver decomposição do custo</summary>
      <div class="lista-chave" style="margin-top:8px">
        <div>Filamento (${num(c.eurkg, 2)} €/kg)</div><div>${eur(c.cFil)}</div><div>Energia (${num(c.kwh, 2)} kWh)</div><div>${eur(c.cEn)}</div>
        <div>Desgaste máquina</div><div>${eur(c.cDesg)}</div><div>Provisão falhas</div><div>${eur(c.cFalhas)}</div>
        <div>Mão-de-obra (${num(c.moH, 2)} h)</div><div>${eur(c.cMO)}</div><div>Embalagem</div><div>${eur(c.cEmb)}</div>
        <div>Extras</div><div>${eur(c.extras)}</div><div>Comissões</div><div>${eur(c.comissoes)}</div>
        <div>IVA</div><div>${eur(c.iva)}</div><div>Lucro por hora de máquina</div><div>${eur(c.lucroHora)}</div>
      </div></details>`;
  }

  function secaoTracking(t) {
    if (!S.trackingOk) {
      return `<div class="grupo-form"><h3>Acompanhamento do cliente</h3><p class="muted">${S.trackingErro === 'sem-tabela'
        ? 'Ainda não ativado: corre o ficheiro supabase/tracking.sql no Supabase (ver LEIA-ME).' : 'Indisponível de momento.'}</p></div>`;
    }
    return `<div class="grupo-form tracking-form"><h3>Acompanhamento do cliente</h3>
      <p class="muted" style="margin-bottom:12px">O cliente vê o <b>Estado</b> do pedido (acima), a previsão, a nota e as peças — nunca os preços. Vale para o pedido inteiro.</p>
      ${t ? `<div class="codigo-tracking"><div><span class="rot">Código</span><b class="num">${esc(t.codigo)}</b></div>
        <div class="acoes"><button type="button" class="btn ghost peq" data-a="copiar">Copiar link</button>
        ${navigator.share ? '<button type="button" class="btn ghost peq" data-a="partilhar">Enviar ao cliente</button>' : ''}
        <a class="btn ghost peq" href="${esc(urlPublica(t.codigo))}" target="_blank" rel="noopener">Ver página</a></div></div>`
        : '<p class="muted" style="margin-bottom:12px">O código é criado automaticamente quando guardares.</p>'}
      <div class="grelha">
        <div class="campo"><label for="t-previsao">Previsão de entrega</label><input id="t-previsao" name="t_previsao" type="date" value="${esc(t?.previsao || '')}"></div>
        <div class="campo" style="grid-column: 1 / -1"><label for="t-nota">Nota para o cliente</label><textarea id="t-nota" name="t_nota" placeholder="Ex.: Já está a imprimir a segunda placa!">${esc(t?.nota || '')}</textarea></div>
      </div></div>`;
  }

  async function aplicarTracking(pedido, form) {
    if (!S.trackingOk) return;
    const t = S.tracking.get(pedido);
    if (!t) return;
    const previsao = $('[name="t_previsao"]', form)?.value || null;
    const nota = ($('[name="t_nota"]', form)?.value || '').trim();
    if ((previsao || null) === (t.previsao || null) && nota === (t.nota || '')) return;
    const at = await store.atualizarTracking(pedido, { previsao, nota });
    if (at) S.tracking.set(pedido, normTracking(at));
  }

  function editarPedido(linha, base) {
    const novo = !linha;
    const campos = camposPedido();
    const ultimo = [...S.db.pedido].sort((a, b) => C.N(b.ordem) - C.N(a.ordem))[0] || {};
    const rec = linha ? { ...linha } : {
      id: store.novoId('L'), ordem: Math.max(0, ...S.db.pedido.map((p) => C.N(p.ordem))) + 1,
      pedido: proximoIdPedido(), data: hojeISO(), cliente: '', canal: (S.db.canal[0] || {}).nome || '', estado: 'Orçamento', pago: 'Não', valorPago: '',
      descricao: '', categoria: '', material: ultimo.material || (S.db.material[0] || {}).nome || '', cor: '', qtd: 1, pecasPlaca: 1, perfil: ultimo.perfil || '',
      tempoPlaca: '', pesoPlaca: '', purgaPlaca: 0, moPlacaMin: 0, posPecaMin: 0, embalagens: 0, extras: 0, margemAlvo: '', precoFinal: '', placasFalhadas: '',
      ...(base || {}),
    };
    const form = abrirModal({
      titulo: novo ? 'Novo pedido' : `Pedido ${rec.pedido}`,
      subtitulo: novo ? 'Preenche os dados; o custo e o preço calculam-se automaticamente.' : esc(rec.descricao),
      corpo: `${formAgrupado(campos, rec)}${secaoTracking(S.tracking.get(rec.pedido) || null)}<div class="grupo-form"><h3>Cálculo</h3><div id="calc-pedido">${painelCalcPedido(rec)}</div></div>`,
      rodape: `<div class="acoes"><button class="btn" data-a="guardar">Guardar</button>
        ${!novo ? '<button class="btn ghost" data-a="peca">+ Outra peça neste pedido</button><button class="btn ghost" data-a="dup">Duplicar</button>' : ''}</div>
        ${!novo ? '<button class="btn perigo" data-a="apagar">Apagar linha</button>' : ''}`,
    });
    const atualizar = () => { $('#calc-pedido').innerHTML = painelCalcPedido(lerCampos(campos, form, rec)); };
    form.addEventListener('input', atualizar);
    form.addEventListener('change', atualizar);
    $('[data-a="guardar"]', form).onclick = async () => {
      const r = lerCampos(campos, form, rec);
      if (!r.pedido) return toast('Indica o ID do pedido', true);
      if (r.cliente && !S.db.cliente.some((c) => c.nome === r.cliente)) {
        await store.guardar('cliente', { id: store.novoId('C'), nome: r.cliente, tipo: 'Particular', localidade: '', canal: r.canal, contacto: '', origem: 'Real', notas: '' });
      }
      // A secção de acompanhamento mostrava o pedido original; se o ID mudou para outro pedido que
      // já tinha código, não se aplica (evita copiar o estado de um pedido para outro).
      const aplicarSecao = r.pedido === rec.pedido || !S.tracking.has(r.pedido);
      try {
        await store.guardar('pedido', r);
        // Estado e cliente são do pedido inteiro: se foram mudados, aplicam-se às outras peças com o mesmo ID
        const mesmoPedido = r.pedido === rec.pedido;
        const mudouEstado = mesmoPedido && r.estado !== rec.estado, mudouCliente = mesmoPedido && nomeCliente(r.cliente) !== nomeCliente(rec.cliente);
        if (mudouEstado || mudouCliente) {
          const perdido = (e) => e === 'Recusado' || e === 'Cancelado';
          const fresco = await store.carregar();
          for (const l of fresco.pedido) {
            if (l.pedido !== r.pedido || l.id === r.id) continue;
            const alt = {};
            if (mudouEstado && l.estado !== r.estado && !(perdido(l.estado) && !perdido(r.estado))) alt.estado = r.estado;
            if (mudouCliente && l.cliente !== r.cliente) alt.cliente = r.cliente;
            if (Object.keys(alt).length) await store.guardar('pedido', { ...l, ...alt });
          }
        }
      } catch (e) {
        console.error(e);
        return toast('Erro ao guardar: ' + erroAmigavel(e), true);
      }
      let avisoTracking = '';
      try {
        S.db = await store.carregar(); recalcular();
        await sincronizarTracking();
        if (aplicarSecao) await aplicarTracking(r.pedido, form);
      } catch (e) {
        console.error('Tracking', e);
        avisoTracking = ' (mas o acompanhamento do cliente não foi atualizado — tenta de novo)';
      }
      await carregar();
      fecharModal();
      render();
      toast('Guardado' + avisoTracking, !!avisoTracking);
    };
    const cp = $('[data-a="copiar"]', form);
    if (cp) cp.onclick = () => copiarTexto(urlPublica(S.tracking.get(rec.pedido).codigo));
    const sh = $('[data-a="partilhar"]', form);
    if (sh) sh.onclick = () => {
      const t = S.tracking.get(rec.pedido);
      navigator.share({ title: 'Esmero 3D Printing', text: `Acompanhe a sua encomenda Esmero. Código: ${t.codigo}`, url: urlPublica(t.codigo) }).catch(() => {});
    };
    const p = $('[data-a="peca"]', form);
    if (p) p.onclick = () => {
      const r = lerCampos(campos, form, rec);
      fecharModal();
      editarPedido(null, { pedido: r.pedido, data: r.data, cliente: r.cliente, canal: r.canal, estado: r.estado, pago: r.pago, material: r.material, perfil: r.perfil });
    };
    const d = $('[data-a="dup"]', form);
    if (d) d.onclick = () => {
      const r = lerCampos(campos, form, rec);
      fecharModal();
      const { id, ordem, ...resto } = r;
      editarPedido(null, { ...resto, pedido: proximoIdPedido(), data: hojeISO(), estado: 'Orçamento', pago: 'Não', valorPago: '', precoFinal: '' });
    };
    const a = $('[data-a="apagar"]', form);
    if (a) a.onclick = async () => {
      const ultima = !S.db.pedido.some((l) => l.pedido === rec.pedido && l.id !== rec.id);
      const aviso = ultima && S.tracking.has(rec.pedido) ? ' É a última peça deste pedido: o código de acompanhamento do cliente deixa de funcionar.' : '';
      if (!confirm(`Apagar a linha "${rec.descricao || rec.pedido}"?${aviso} Esta ação não pode ser desfeita.`)) return;
      try {
        await store.apagar('pedido', rec.id);
      } catch (e) { return toast('Erro ao apagar: ' + erroAmigavel(e), true); }
      let aviso2 = '';
      try {
        if (ultima && S.tracking.has(rec.pedido)) await store.apagarTracking(rec.pedido);
        S.db = await store.carregar(); recalcular();
        await sincronizarTracking();
      } catch (e) { console.error('Tracking', e); aviso2 = ' (mas o código de acompanhamento não foi removido)'; }
      await carregar();
      fecharModal(); render(); toast('Apagado' + aviso2, !!aviso2);
    };
  }

  VISTAS.pedidos = (v) => {
    const f = S.filtroPedidos;
    const t = f.texto.toLowerCase();
    let linhas = S.calc.filter((l) => {
      if (t && ![l.pedido, l.cliente, l.descricao, l.categoria, l.material, l.cor, S.tracking?.get(l.pedido)?.codigo].some((x) => String(x || '').toLowerCase().includes(t))) return false;
      if (f.estado === 'aberto' && !ESTADOS_ABERTOS.includes(l.estado)) return false;
      if (f.estado === 'vendas' && !l.c.venda) return false;
      if (f.estado === 'orcamento' && l.estado !== 'Orçamento') return false;
      if (f.estado === 'perdidos' && !['Recusado', 'Cancelado'].includes(l.estado)) return false;
      if (f.pagamento === 'receber' && !(l.c.falta > 0.005)) return false;
      return true;
    });
    // agrupar por pedido, mais recentes primeiro
    const grupos = new Map();
    for (const l of linhas) { if (!grupos.has(l.pedido)) grupos.set(l.pedido, []); grupos.get(l.pedido).push(l); }
    const ordenados = [...grupos.entries()].sort((a, b) => {
      const da = a[1].map((x) => x.data).sort()[0] || '', db = b[1].map((x) => x.data).sort()[0] || '';
      return db.localeCompare(da) || String(b[0]).localeCompare(String(a[0]));
    });
    const rows = [];
    for (const [id, ls] of ordenados) {
      const tot = ls.reduce((s, l) => s + l.c.final, 0), lu = ls.reduce((s, l) => s + l.c.lucro, 0);
      const tr = S.tracking?.get(id);
      rows.push({ __grupo: `${esc(id)} · ${esc(ls[0].cliente || 'sem cliente')} <span class="muted">· ${ls.length} linha(s) · ${eur(tot)} · lucro ${eur(lu)}</span>${tr ? ` <span class="tag neutro num" title="Código de acompanhamento · ${esc(tr.estado)}">${esc(tr.codigo)} · ${esc(tr.estado)}</span>` : ''}` });
      rows.push(...ls.sort((a, b) => String(a.data).localeCompare(String(b.data))));
    }
    const vendas = linhas.filter((l) => l.c.venda);
    const chips = (nome, ops, atual) => `<div class="chips" data-filtro="${nome}">${ops.map(([k, n]) => `<button class="chip ${atual === k ? 'ativo' : ''}" data-k="${k}">${n}</button>`).join('')}</div>`;
    v.innerHTML = `
      <div class="cab-pagina"><div><h1>Pedidos</h1><p>Registo de vendas e cálculo de preço. Clica numa linha para editar.</p></div>
        <div class="acoes"><button class="btn ghost" id="csv">Exportar CSV</button><button class="btn" id="novo">+ Novo pedido</button></div></div>
      <div class="filtros">
        <div class="campo" style="min-width:240px;flex:1"><label for="busca">Procurar</label><input id="busca" type="search" placeholder="Cliente, peça, ID, cor…" value="${esc(f.texto)}"></div>
        ${chips('estado', [['todos', 'Todos'], ['aberto', 'Em aberto'], ['vendas', 'Vendas'], ['orcamento', 'Orçamentos'], ['perdidos', 'Recusados / cancelados']], f.estado)}
        ${chips('pagamento', [['todos', 'Qualquer pagamento'], ['receber', 'Por receber']], f.pagamento)}
      </div>
      ${tabela([
        { t: 'Data', f: (l) => dataPT(l.data) }, { t: 'Peça', mob: 'titulo', f: (l) => `${esc(l.descricao)}<br><span class="muted">${esc([l.material, l.cor, l.categoria].filter(Boolean).join(' · '))}</span>` },
        { t: 'Estado', f: (l) => tagEstado(l.estado) }, { t: 'Qtd', n: 1, f: (l) => num(l.qtd) }, { t: 'Custo', n: 1, mob: 'ocultar', f: (l) => eur(l.c.custo) },
        { t: 'Proposto', n: 1, mob: 'ocultar', f: (l) => eur(l.c.propostoCom) }, { t: 'Preço final', n: 1, f: (l) => `<b>${eur(l.c.final)}</b>` },
        { t: 'Lucro', n: 1, f: (l) => eur(l.c.lucro) }, { t: 'Margem', n: 1, mob: 'ocultar', f: (l) => pct(l.c.margemReal) }, { t: 'Pagamento', f: (l) => tagPagamento(l.c.situacao) },
      ], rows, { clique: true, vazio: 'Nenhum pedido corresponde aos filtros.',
        rodape: rows.length ? ['Vendas', '', '', num(vendas.reduce((s, l) => s + C.N(l.qtd), 0)), eur(vendas.reduce((s, l) => s + l.c.custo, 0)), '', eur(vendas.reduce((s, l) => s + l.c.final, 0)), eur(vendas.reduce((s, l) => s + l.c.lucro, 0)), '', `Falta ${eur(vendas.reduce((s, l) => s + l.c.falta, 0))}`] : null })}`;
    ligarCliques(v, rows, (l) => editarPedido(S.db.pedido.find((x) => x.id === l.id)));
    $('#novo').onclick = () => editarPedido(null);
    $('#csv').onclick = exportarCSV;
    const busca = $('#busca');
    busca.oninput = () => { f.texto = busca.value; const pos = busca.selectionStart; render(); const b = $('#busca'); b.focus(); b.setSelectionRange(pos, pos); };
    $$('[data-filtro]').forEach((g) => $$('.chip', g).forEach((b) => b.onclick = () => { f[g.dataset.filtro] = b.dataset.k; render(); }));
  };

  function exportarCSV() {
    const cols = [
      ['ID', (l) => l.pedido], ['Data', (l) => l.data], ['Cliente', (l) => l.cliente], ['Canal', (l) => l.canal], ['Estado', (l) => l.estado], ['Pago', (l) => l.pago],
      ['Peça', (l) => l.descricao], ['Categoria', (l) => l.categoria], ['Material', (l) => l.material], ['Cor', (l) => l.cor], ['Qtd', (l) => l.qtd],
      ['Horas', (l) => l.c.horas], ['Filamento g', (l) => l.c.filG], ['Custo', (l) => l.c.custo], ['Proposto c/IVA', (l) => l.c.propostoCom],
      ['Preço final c/IVA', (l) => l.c.final], ['Receita s/IVA', (l) => l.c.receita], ['Lucro', (l) => l.c.lucro], ['Recebido', (l) => l.c.recebido], ['Falta pagar', (l) => l.c.falta],
    ];
    const q = (v) => { const s = typeof v === 'number' ? String(Math.round(v * 100) / 100).replace('.', ',') : String(v ?? ''); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = '﻿' + [cols.map((c) => c[0]).join(';'), ...S.calc.map((l) => cols.map((c) => q(c[1](l))).join(';'))].join('\n');
    descarregar(csv, `esmero-pedidos-${hojeISO()}.csv`, 'text/csv');
  }
  function descarregar(conteudo, nome, tipo) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([conteudo], { type: tipo + ';charset=utf-8' }));
    a.download = nome;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Edição genérica de registos simples ----------
  function editarRegisto({ tipo, titulo, campos, rec, novo, descricao, extraRodape = '', depois, validar }) {
    const form = abrirModal({
      titulo, corpo: grupoHTML('', campos, rec),
      rodape: `<div class="acoes"><button class="btn" data-a="guardar">Guardar</button>${extraRodape}</div>${!novo ? '<button class="btn perigo" data-a="apagar">Apagar</button>' : ''}`,
    });
    $('[data-a="guardar"]', form).onclick = async () => {
      const r = lerCampos(campos, form, rec);
      const obrig = campos.find((f) => f.obrigatorio && !r[f.k]);
      if (obrig) return toast(`Preenche "${obrig.label}"`, true);
      const erroValidar = validar && validar(r);
      if (erroValidar) return toast(erroValidar, true);
      if (await guardar(tipo, r)) { fecharModal(); if (depois) depois(r); }
    };
    const a = $('[data-a="apagar"]', form);
    if (a) a.onclick = async () => { if (await apagar(tipo, rec.id, descricao || 'este registo')) fecharModal(); };
    return form;
  }

  // ---------- Clientes ----------
  const camposCliente = () => [
    { k: 'nome', label: 'Nome', tipo: 'text', obrigatorio: 1 }, { k: 'tipo', label: 'Tipo', tipo: 'select', ops: () => L().tiposCliente },
    { k: 'localidade', label: 'Localidade', tipo: 'text' }, { k: 'canal', label: 'Canal habitual', tipo: 'select', ops: () => S.db.canal.map((c) => c.nome) },
    { k: 'contacto', label: 'Contacto', tipo: 'text' }, { k: 'origem', label: 'Origem', tipo: 'select', ops: () => L().origens },
    { k: 'notas', label: 'Notas', tipo: 'textarea', largo: 1 },
  ];
  // Quando o nome de um cliente muda, os pedidos dele passam a ter o nome novo (e a página de acompanhamento também)
  const nomeClienteLivre = (r) => {
    const n = nomeCliente(r.nome).toLowerCase();
    return S.db.cliente.some((x) => x.id !== r.id && nomeCliente(x.nome).toLowerCase() === n) ? `Já existe um cliente chamado "${nomeCliente(r.nome)}"` : '';
  };
  async function renomearClienteNosPedidos(antigo, novo) {
    novo = String(novo || '').trim();
    if (!novo || novo === antigo) return;
    const linhas = S.db.pedido.filter((l) => nomeCliente(l.cliente) === nomeCliente(antigo));
    if (!linhas.length) return;
    try {
      for (const l of linhas) { const { c, ...rec } = l; await store.guardar('pedido', { ...rec, cliente: novo }); }
      await carregar();
      await sincronizarTracking();
      if (!S.modalAberto) render();
      toast(`Nome atualizado em ${linhas.length} linha(s) de pedidos`);
    } catch (e) {
      console.error(e);
      toast('O cliente foi guardado, mas os pedidos não foram todos atualizados: ' + erroAmigavel(e), true);
    }
  }

  function corrigirNomeOrfao(nome) {
    const nomes = S.db.cliente.map((c) => c.nome).sort((a, b) => a.localeCompare(b, 'pt'));
    const form = abrirModal({
      titulo: `Pedidos de "${nome}"`,
      subtitulo: 'Este nome não corresponde a nenhuma ficha de cliente.',
      corpo: `<div class="grelha"><div class="campo" style="grid-column:1/-1"><label for="o-dest">Passar os pedidos para o cliente</label>
        <select id="o-dest" name="destino">${nomes.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select>
        <span class="ajuda">Os pedidos e a página de acompanhamento passam a ter este nome.</span></div></div>`,
      rodape: `<div class="acoes">${nomes.length ? '<button class="btn" data-a="mover">Passar pedidos</button>' : ''}
        <button class="btn ghost" data-a="ficha">Criar ficha com o nome "${esc(nome)}"</button></div>`,
    });
    const mv = $('[data-a="mover"]', form);
    if (mv) mv.onclick = async () => { const d = $('[name="destino"]', form).value; fecharModal(); await renomearClienteNosPedidos(nome, d); };
    $('[data-a="ficha"]', form).onclick = async () => {
      const l = S.db.pedido.find((x) => nomeCliente(x.cliente) === nome) || {};
      if (await guardar('cliente', { id: store.novoId('C'), nome, tipo: 'Particular', localidade: '', canal: l.canal || '', contacto: '', origem: 'Real', notas: '' })) fecharModal();
    };
  }

  VISTAS.clientes = (v) => {
    const lista = C.clientes(S.db, S.calc).sort((a, b) => b.lucro - a.lucro);
    v.innerHTML = `<div class="cab-pagina"><div><h1>Clientes</h1><p>Ordenados por lucro. As métricas calculam-se a partir dos pedidos.</p></div><button class="btn" id="novo">+ Novo cliente</button></div>
      ${tabela([
        { t: '#', mob: 'ocultar', f: (c) => lista.indexOf(c) + 1 }, { t: 'Cliente', mob: 'titulo', f: (c) => `<b>${esc(c.nome)}</b><br><span class="muted">${esc([c.tipo, c.localidade, c.contacto].filter(Boolean).join(' · '))}</span>` },
        { t: 'Propostas', n: 1, f: (c) => c.propostas }, { t: 'Ganhos', n: 1, f: (c) => c.ganhos }, { t: 'Conversão', n: 1, f: (c) => pct(c.conversao) },
        { t: 'Peças', n: 1, f: (c) => num(c.pecas) }, { t: 'Receita s/ IVA', n: 1, f: (c) => eur(c.receita) }, { t: 'Lucro', n: 1, f: (c) => eur(c.lucro) },
        { t: 'Margem', n: 1, f: (c) => pct(c.margem) }, { t: 'Última', f: (c) => dataPT(c.ultima) }, { t: 'Falta pagar', n: 1, f: (c) => c.falta > 0.005 ? `<span class="tag mau">${eur(c.falta)}</span>` : '<span class="muted">—</span>' },
      ], lista, { clique: true, vazio: 'Ainda sem clientes.' })}`;
    const fichas = new Set(S.db.cliente.map((c) => nomeCliente(c.nome).toLowerCase()));
    const orfaos = new Map();
    for (const l of S.db.pedido) {
      const n = nomeCliente(l.cliente);
      if (!n || fichas.has(n.toLowerCase())) continue;
      if (!orfaos.has(n)) orfaos.set(n, new Set());
      orfaos.get(n).add(l.pedido);
    }
    if (orfaos.size) {
      v.insertAdjacentHTML('beforeend', `<section class="seccao"><h3 style="margin-bottom:6px">Nomes nos pedidos sem ficha de cliente</h3>
        <p style="margin-bottom:12px">Acontece quando um cliente foi renomeado ou apagado. Escolhe a que cliente pertencem estes pedidos.</p>
        <div class="tabela-wrap" id="tab-orfaos"><table><thead><tr><th>Nome nos pedidos</th><th class="n">Pedidos</th><th></th></tr></thead><tbody>
        ${[...orfaos].map(([n, ps]) => `<tr><td data-label="Nome"><b>${esc(n)}</b></td><td class="n" data-label="Pedidos">${esc([...ps].join(', '))}</td>
          <td><button class="btn ghost peq" data-orfao="${esc(n)}">Corrigir</button></td></tr>`).join('')}</tbody></table></div></section>`);
      $$('[data-orfao]', v).forEach((b) => b.onclick = () => corrigirNomeOrfao(b.dataset.orfao));
    }
    ligarCliques($('.tabela-wrap', v) || v, lista, (c) => editarRegisto({ tipo: 'cliente', titulo: c.nome, campos: camposCliente(), rec: S.db.cliente.find((x) => x.id === c.id), descricao: `o cliente "${c.nome}"`,
      validar: nomeClienteLivre, depois: (r) => renomearClienteNosPedidos(c.nome, r.nome) }));
    $('#novo').onclick = () => editarRegisto({ tipo: 'cliente', titulo: 'Novo cliente', novo: 1, validar: nomeClienteLivre, campos: camposCliente(), rec: { id: store.novoId('C'), tipo: 'Particular', origem: 'Real', canal: 'Direto' } });
  };

  // ---------- Orçamento rápido ----------
  const camposOrc = () => [
    { k: 'material', label: 'Material', tipo: 'select', ops: () => S.db.material.map((m) => m.nome) },
    { k: 'canal', label: 'Canal', tipo: 'select', ops: () => S.db.canal.map((c) => c.nome) },
    { k: 'qtd', label: 'Quantidade total (peças)', tipo: 'number' }, { k: 'pecasPlaca', label: 'Peças por placa', tipo: 'number' },
    { k: 'tempoPlaca', label: 'Tempo por placa (h)', tipo: 'number' }, { k: 'pesoPlaca', label: 'Peso por placa (g)', tipo: 'number' },
    { k: 'purgaPlaca', label: 'Purga / flush por placa (g)', tipo: 'number' }, { k: 'moPlacaMin', label: 'Mão-de-obra por placa (min)', tipo: 'number' },
    { k: 'posPecaMin', label: 'Pós-processamento por peça (min)', tipo: 'number' }, { k: 'embalagens', label: 'Nº embalagens', tipo: 'number' },
    { k: 'extras', label: 'Extras (€)', tipo: 'number' }, { k: 'margemAlvo', label: 'Margem alvo (%)', tipo: 'pct', placeholder: 'vazio = do canal' },
  ];
  function resultadoOrc(o) {
    const r = C.orcamento(S.db, o);
    return `<div class="resultado-preco"><h3>Preço a propor c/ IVA</h3><div class="val">${eur(r.precoCom)}</div><p>${eur(r.precoPeca)} por peça · lucro esperado ${eur(r.lucro)} (${eur(r.lucroHora)}/h)</p></div>
      <div class="lista-chave" style="margin-top:16px">
        <div>€/kg filamento</div><div>${num(r.eurkg, 2)} €</div><div>Nº placas</div><div>${r.placas}</div>
        <div>Horas de impressão</div><div>${num(r.horas, 1)} h</div><div>Filamento</div><div>${num(r.filG)} g</div>
        <div>Custo filamento</div><div>${eur(r.cFil)}</div><div>Custo energia</div><div>${eur(r.cEn)}</div>
        <div>Desgaste máquina</div><div>${eur(r.cDesg)}</div><div>Provisão falhas</div><div>${eur(r.cFalhas)}</div>
        <div>Mão-de-obra</div><div>${eur(r.cMO)}</div><div>Embalagem + extras</div><div>${eur(r.cEmb)}</div>
        <div class="total">Custo total</div><div class="total">${eur(r.custo)}</div>
        <div>Custo por peça</div><div>${eur(r.custoPeca)}</div><div>Margem aplicada</div><div>${pct(r.margem)}</div>
        <div>Comissão do canal</div><div>${pct(r.comissao, 1)} + ${eur(r.taxaFixa)}</div><div>Preço s/ IVA</div><div>${eur(r.precoSem)}</div>
      </div>
      <div class="seccao"><h3 style="margin-bottom:12px">Sensibilidade à margem</h3>${tabela([
        { t: 'Margem', f: (x) => pct(x.margem) }, { t: 'Preço total c/ IVA', n: 1, f: (x) => eur(x.preco) }, { t: 'Por peça', n: 1, f: (x) => eur(x.peca) },
        { t: 'Lucro', n: 1, f: (x) => eur(x.lucro) }, { t: 'Lucro / hora', n: 1, f: (x) => eur(x.lucroHora) },
      ], r.sensibilidade)}</div>
      <div class="seccao"><h3 style="margin-bottom:12px">Desconto de quantidade</h3><p style="margin-bottom:12px">Margem aplicada e mesmo nº de embalagens. Custo variável por placa: ${eur(r.custoVarPlaca)}.</p>${tabela([
        { t: 'Quantidade', f: (x) => num(x.qtd) }, { t: 'Placas', n: 1, f: (x) => x.placas }, { t: 'Custo total', n: 1, f: (x) => eur(x.custo) },
        { t: 'Custo / peça', n: 1, f: (x) => eur(x.custoPeca) }, { t: 'Preço / peça', n: 1, f: (x) => eur(x.precoPeca) }, { t: 'Preço total', n: 1, f: (x) => eur(x.preco) }, { t: 'Lucro', n: 1, f: (x) => eur(x.lucro) },
      ], r.quantidades)}</div>`;
  }
  VISTAS.orcamento = (v) => {
    if (!S.orc) S.orc = { material: (S.db.material[0] || {}).nome, canal: 'Direto', qtd: 50, pecasPlaca: 10, tempoPlaca: 3.5, pesoPlaca: 85, purgaPlaca: 0, moPlacaMin: 10, posPecaMin: 1, embalagens: 1, extras: 0, margemAlvo: '' };
    const campos = camposOrc();
    v.innerHTML = `<div class="cab-pagina"><div><h1>Orçamento rápido</h1><p>Para responder a um cliente em 1 minuto, antes de criar o pedido. Usa os parâmetros mais recentes.</p></div>
      <button class="btn sec" id="criar">Criar pedido a partir disto</button></div>
      <div class="duas"><form class="painel" id="orc-form" onsubmit="return false"><h3>Dados da peça (do Bambu Studio)</h3>${grupoHTML('', campos, S.orc)}</form><div id="orc-res">${resultadoOrc(S.orc)}</div></div>`;
    const form = $('#orc-form');
    form.addEventListener('input', () => { S.orc = lerCampos(campos, form, S.orc); $('#orc-res').innerHTML = resultadoOrc(S.orc); });
    form.addEventListener('change', () => { S.orc = lerCampos(campos, form, S.orc); $('#orc-res').innerHTML = resultadoOrc(S.orc); });
    $('#criar').onclick = () => { const o = S.orc; editarPedido(null, { material: o.material, canal: o.canal, qtd: o.qtd, pecasPlaca: o.pecasPlaca, tempoPlaca: o.tempoPlaca, pesoPlaca: o.pesoPlaca, purgaPlaca: o.purgaPlaca, moPlacaMin: o.moPlacaMin, posPecaMin: o.posPecaMin, embalagens: o.embalagens, extras: o.extras, margemAlvo: o.margemAlvo }); };
  };

  // ---------- Impressora e manutenção ----------
  const camposTarefa = () => [{ k: 'nome', label: 'Tarefa', tipo: 'text', obrigatorio: 1, largo: 1 }, { k: 'intervalo', label: 'Intervalo (horas)', tipo: 'number' }, { k: 'notas', label: 'Notas', tipo: 'text' }];
  const camposManut = () => [
    { k: 'data', label: 'Data', tipo: 'date', obrigatorio: 1 }, { k: 'tarefa', label: 'Tarefa', tipo: 'select', ops: () => S.db.tarefa.map((t) => t.nome) },
    { k: 'custo', label: 'Custo (€)', tipo: 'number' }, { k: 'descricao', label: 'Descrição / peças trocadas', tipo: 'textarea', largo: 1 },
  ];
  // Manutenção da impressora (mostrada no fim do dashboard)
  const registosManut = () => [...S.db.manutencao].sort((a, b) => String(b.data).localeCompare(String(a.data)));
  function secaoManutencao(m) {
    const tagM = (e) => `<span class="tag ${e === 'OK' ? 'ok' : e === 'Em breve' ? 'aviso' : 'mau'}">${e}</span>`;
    return `<section class="seccao" id="manutencao"><div class="cab-pagina" style="margin-bottom:12px"><div><h3>Manutenção da impressora</h3><p style="margin-top:6px">Bambu Lab A1 Combo. Conta as horas reais de impressão desde sempre. Os intervalos são sugestões: ajusta-os ao manual da Bambu Lab.</p></div>
        <div class="acoes"><button class="btn ghost" id="nova-tarefa">+ Tarefa</button><button class="btn" id="novo-reg">+ Registar manutenção</button></div></div>
        ${tabela([
          { t: 'Tarefa', mob: 'titulo', f: (t) => `<b>${esc(t.nome)}</b>${t.notas ? `<br><span class="muted">${esc(t.notas)}</span>` : ''}` }, { t: 'Intervalo', n: 1, f: (t) => num(t.intervalo) + ' h' },
          { t: 'Última vez', f: (t) => t.ultima ? dataPT(t.ultima) : '<span class="muted">nunca</span>' }, { t: 'Horas desde', n: 1, f: (t) => num(t.desde, 1) },
          { t: 'Faltam', n: 1, f: (t) => num(t.faltam, 1) + ' h' }, { t: 'Estado', f: (t) => tagM(t.estado) },
          { t: '', f: (t) => `<button class="btn ghost peq" data-feito="${esc(t.id)}">Feito hoje</button>` },
        ], m.tarefas, { clique: true }).replace('<div class="tabela-wrap">', '<div class="tabela-wrap" id="tab-tarefas">')}
        <h3 style="margin:32px 0 12px">Registo de manutenção</h3>${tabela([
          { t: 'Data', f: (r) => dataPT(r.data) }, { t: 'Tarefa', f: (r) => esc(r.tarefa) }, { t: 'Descrição', f: (r) => esc(r.descricao) }, { t: 'Custo', n: 1, f: (r) => eur(r.custo) },
          { t: 'Horas nessa data', n: 1, f: (r) => num(S.calc.filter((l) => l.c.venda && l.data && l.data <= r.data).reduce((s, l) => s + l.c.horasFalhas, 0), 1) },
        ], registosManut(), { clique: true, vazio: 'Ainda sem manutenções registadas.' }).replace('<div class="tabela-wrap">', '<div class="tabela-wrap" id="tab-registos">')}
      </section>`;
  }
  function ligarManutencao(v, m) {
    const registos = registosManut();
    const tabTarefas = $('#tab-tarefas', v), tabReg = $('#tab-registos', v);
    if (tabTarefas) ligarCliques(tabTarefas, m.tarefas, (t) => editarRegisto({ tipo: 'tarefa', titulo: t.nome, campos: camposTarefa(), rec: S.db.tarefa.find((x) => x.id === t.id), descricao: `a tarefa "${t.nome}"` }));
    if (tabReg) ligarCliques(tabReg, registos, (r) => editarRegisto({ tipo: 'manutencao', titulo: 'Manutenção', campos: camposManut(), rec: r, descricao: 'este registo de manutenção' }));
    $$('[data-feito]', v).forEach((b) => b.onclick = async (e) => {
      e.stopPropagation();
      const t = S.db.tarefa.find((x) => x.id === b.dataset.feito);
      await guardar('manutencao', { id: store.novoId('R'), data: hojeISO(), tarefa: t.nome, descricao: '', custo: 0 });
    });
    $('#nova-tarefa', v).onclick = () => editarRegisto({ tipo: 'tarefa', titulo: 'Nova tarefa', novo: 1, campos: camposTarefa(), rec: { id: store.novoId('T'), intervalo: 100 } });
    $('#novo-reg', v).onclick = () => editarRegisto({ tipo: 'manutencao', titulo: 'Registar manutenção', novo: 1, campos: camposManut(), rec: { id: store.novoId('R'), data: hojeISO(), tarefa: (S.db.tarefa[0] || {}).nome, custo: 0 } });
  }

  // ---------- Materiais e compras ----------
  const camposMaterial = () => [{ k: 'nome', label: 'Material', tipo: 'text', obrigatorio: 1 }, { k: 'precoRef', label: 'Preço referência (€/kg)', tipo: 'number', ajuda: 'Usado só sem compras registadas' }, { k: 'stockMin', label: 'Stock mínimo alerta (g)', tipo: 'number' }, { k: 'notas', label: 'Notas', tipo: 'text' }];
  const camposCompra = () => [
    { k: 'data', label: 'Data', tipo: 'date', obrigatorio: 1 }, { k: 'material', label: 'Material', tipo: 'select', ops: () => S.db.material.map((m) => m.nome) },
    { k: 'marca', label: 'Marca', tipo: 'text' }, { k: 'cor', label: 'Cor', tipo: 'text' }, { k: 'pesoBobine', label: 'Peso por bobine (g)', tipo: 'number' },
    { k: 'bobines', label: 'Nº bobines', tipo: 'number' }, { k: 'precoTotal', label: 'Preço total pago (€)', tipo: 'number', ajuda: 'Inclui portes' }, { k: 'fornecedor', label: 'Fornecedor', tipo: 'text' },
  ];
  const camposDespesa = () => [
    { k: 'data', label: 'Data', tipo: 'date', obrigatorio: 1 }, { k: 'descricao', label: 'Descrição', tipo: 'text', obrigatorio: 1 },
    { k: 'categoria', label: 'Categoria', tipo: 'select', ops: () => L().categoriasDespesa }, { k: 'tipo', label: 'Tipo', tipo: 'select', ops: () => L().tiposDespesa },
    { k: 'valor', label: 'Valor (€)', tipo: 'number' }, { k: 'notas', label: 'Notas', tipo: 'text' },
  ];
  VISTAS.custos = (v) => {
    const mats = C.materiais(S.db, S.calc, hojeISO());
    const compras = [...S.db.compra].sort((a, b) => String(b.data).localeCompare(String(a.data)));
    const despesas = [...S.db.despesa].sort((a, b) => String(b.data).localeCompare(String(a.data)));
    const inv = despesas.filter((d) => d.tipo === 'Investimento').reduce((s, d) => s + C.N(d.valor), 0);
    const op = despesas.filter((d) => d.tipo === 'Despesa operacional').reduce((s, d) => s + C.N(d.valor), 0);
    const gastoFil = compras.reduce((s, c) => s + C.N(c.precoTotal), 0);
    const stockKg = mats.reduce((s, m) => s + Math.max(0, C.N(m.stock)), 0) / 1000;
    const baixos = mats.filter((m) => m.alerta === 'Stock baixo').length;
    const tagA = (a) => `<span class="tag ${a === 'OK' ? 'ok' : a === 'Stock baixo' ? 'mau' : 'aviso'}">${a}</span>`;
    v.innerHTML = `<div class="cab-pagina"><div><h1>Materiais e despesas</h1><p>Tudo o que a Esmero gasta: filamento, equipamento e despesas do dia a dia.</p></div>
      <div class="acoes"><button class="btn ghost" id="nova-compra">+ Compra de filamento</button><button class="btn" id="nova-desp">+ Despesa</button></div></div>
      <div class="kpis">
        ${kpi('Investimento total', eur(inv), 'Equipamento (paga-se com a depreciação)', 'escuro')}
        ${kpi('Despesas operacionais', eur(op), 'Saem do lucro (todas as datas)')}
        ${kpi('Gasto em filamento', eur(gastoFil), `${num(compras.length)} compra(s) registada(s)`)}
        ${kpi('Filamento em stock', num(stockKg, 2) + ' kg', baixos ? `${baixos} material(is) com stock baixo` : 'Sem alertas de stock', baixos ? 'destaque' : '')}
      </div>
      <section class="seccao"><div class="cab-pagina" style="margin-bottom:12px"><div><h3>Materiais e stock</h3><p style="margin-top:6px">Stock = comprado − consumido em pedidos vendidos. Com compras registadas, o custo do filamento é a média do que realmente pagaste.</p></div>
        <button class="btn ghost" id="novo-mat">+ Material</button></div>
      ${tabela([
        { t: 'Material', mob: 'titulo', f: (m) => `<b>${esc(m.nome)}</b>` }, { t: 'Comprado', n: 1, f: (m) => num(m.comprado) + ' g' }, { t: 'Gasto', n: 1, f: (m) => eur(m.gasto) },
        { t: '€/kg médio', n: 1, f: (m) => m.medio === null ? '<span class="muted">sem compras</span>' : num(m.medio, 2) }, { t: '€/kg em uso', n: 1, f: (m) => num(m.emUso, 2) },
        { t: 'Consumido', n: 1, f: (m) => num(m.consumido) + ' g' }, { t: 'Stock', n: 1, f: (m) => `<b>${num(m.stock)} g</b>` }, { t: 'Alerta', f: (m) => tagA(m.alerta) }, { t: 'Linhas', n: 1, f: (m) => m.linhas },
      ], mats, { clique: true }).replace('<div class="tabela-wrap">', '<div class="tabela-wrap" id="tab-mats">')}</section>
      <section class="seccao"><h3 style="margin-bottom:12px">Compras de filamento</h3>${tabela([
        { t: 'Data', f: (c) => dataPT(c.data) }, { t: 'Material', f: (c) => esc(c.material) }, { t: 'Marca / cor', f: (c) => esc([c.marca, c.cor].filter(Boolean).join(' · ')) },
        { t: 'Bobines', n: 1, f: (c) => `${num(c.bobines)} × ${num(c.pesoBobine)} g` }, { t: 'Total', n: 1, f: (c) => num(C.N(c.bobines) * C.N(c.pesoBobine)) + ' g' },
        { t: 'Preço pago', n: 1, f: (c) => eur(c.precoTotal) }, { t: '€/kg', n: 1, f: (c) => { const g = C.N(c.bobines) * C.N(c.pesoBobine); return g ? num(C.N(c.precoTotal) / (g / 1000), 2) : '—'; } },
        { t: 'Fornecedor', f: (c) => esc(c.fornecedor) },
      ], compras, { clique: true, vazio: 'Ainda sem compras registadas.' }).replace('<div class="tabela-wrap">', '<div class="tabela-wrap" id="tab-compras">')}</section>
      <section class="seccao"><h3 style="margin-bottom:6px">Investimentos e despesas</h3>
        <p style="margin-bottom:12px">Investimento = equipamento que se paga ao longo do tempo (entra no custo via depreciação). Despesa operacional = sai do lucro do mês.</p>
        ${tabela([
        { t: 'Data', f: (d) => dataPT(d.data) }, { t: 'Descrição', mob: 'titulo', f: (d) => `<b>${esc(d.descricao)}</b>${d.notas ? `<br><span class="muted">${esc(d.notas)}</span>` : ''}` },
        { t: 'Categoria', f: (d) => esc(d.categoria) }, { t: 'Tipo', f: (d) => `<span class="tag ${d.tipo === 'Investimento' ? 'escuro' : 'neutro'}">${esc(d.tipo)}</span>` }, { t: 'Valor', n: 1, f: (d) => eur(d.valor) },
      ], despesas, { clique: true, vazio: 'Sem despesas registadas.' }).replace('<div class="tabela-wrap">', '<div class="tabela-wrap" id="tab-desp">')}</section>`;
    const t1 = $('#tab-mats'), t2 = $('#tab-compras'), t3 = $('#tab-desp');
    if (t1) ligarCliques(t1, mats, (m) => editarRegisto({ tipo: 'material', titulo: m.nome, campos: camposMaterial(), rec: S.db.material.find((x) => x.id === m.id), descricao: `o material "${m.nome}"` }));
    if (t2) ligarCliques(t2, compras, (c) => editarRegisto({ tipo: 'compra', titulo: 'Compra de filamento', campos: camposCompra(), rec: c, descricao: 'esta compra' }));
    if (t3) ligarCliques(t3, despesas, (d) => editarRegisto({ tipo: 'despesa', titulo: d.descricao, campos: camposDespesa(), rec: d, descricao: `a despesa "${d.descricao}"` }));
    $('#novo-mat').onclick = () => editarRegisto({ tipo: 'material', titulo: 'Novo material', novo: 1, campos: camposMaterial(), rec: { id: store.novoId('M'), precoRef: 18, stockMin: 350 } });
    $('#nova-compra').onclick = () => editarRegisto({ tipo: 'compra', titulo: 'Nova compra de filamento', novo: 1, campos: camposCompra(), rec: { id: store.novoId('F'), data: hojeISO(), material: (S.db.material[0] || {}).nome, pesoBobine: 1000, bobines: 1 } });
    $('#nova-desp').onclick = () => editarRegisto({ tipo: 'despesa', titulo: 'Nova despesa', novo: 1, campos: camposDespesa(), rec: { id: store.novoId('D'), data: hojeISO(), tipo: 'Despesa operacional', categoria: 'Outros' } });
  };

  // ---------- Definições ----------
  const camposParam = () => [
    { k: 'desde', label: 'Válido desde', tipo: 'date', obrigatorio: 1 }, { k: 'tarifa', label: 'Tarifa energia (€/kWh)', tipo: 'number', ajuda: 'Ver fatura (≈0,16–0,22)' },
    { k: 'potencia', label: 'Potência média A1 (W)', tipo: 'number', ajuda: 'A1 ≈ 90–120 W' }, { k: 'precoImpressora', label: 'Preço impressora (€)', tipo: 'number' },
    { k: 'vidaUtil', label: 'Vida útil (h)', tipo: 'number' }, { k: 'manutencaoH', label: 'Manutenção (€/h)', tipo: 'number', ajuda: 'Bicos, PEI, correias…' },
    { k: 'taxaFalhas', label: 'Taxa de falhas (%)', tipo: 'pct', ajuda: 'Reimpressões' }, { k: 'valorHora', label: 'Valor hora trabalho (€/h)', tipo: 'number' },
    { k: 'custoEmbalagem', label: 'Custo 1 embalagem (€)', tipo: 'number', ajuda: 'Caixa, plástico bolha, etiqueta' }, { k: 'iva', label: 'IVA (%)', tipo: 'pct', ajuda: '0% se isento (art. 53.º)' },
    { k: 'arredondar', label: 'Arredondar preço para (€)', tipo: 'number', ajuda: '0 = sem arredondar' }, { k: 'precoMinimo', label: 'Preço mínimo por linha (€ s/ IVA)', tipo: 'number' },
  ];
  const camposCanal = () => [
    { k: 'nome', label: 'Canal', tipo: 'text', obrigatorio: 1 }, { k: 'comissao', label: 'Comissão (% s/ preço s/ IVA)', tipo: 'pct' },
    { k: 'taxaFixa', label: 'Taxa fixa por pedido (€)', tipo: 'number' }, { k: 'margem', label: 'Margem alvo padrão (%)', tipo: 'pct' }, { k: 'notas', label: 'Notas', tipo: 'text', largo: 1 },
  ];
  const NOMES_LISTAS = { pago: 'Pago?', origens: 'Origem do cliente', categorias: 'Categorias de peça', tiposCliente: 'Tipos de cliente', tiposDespesa: 'Tipos de despesa', categoriasDespesa: 'Categorias de despesa' };

  VISTAS.definicoes = (v) => {
    const params = [...S.db.parametro].sort((a, b) => String(b.desde).localeCompare(String(a.desde)));
    v.innerHTML = `<div class="cab-pagina"><div><h1>Definições</h1><p>Parâmetros de custo, canais de venda, listas e cópias de segurança.</p></div></div>
      <section><div class="cab-pagina" style="margin-bottom:12px"><div><h3>Parâmetros de custo — histórico datado</h3>
        <p style="margin-top:6px">Para mudar um valor não alteres uma linha antiga: acrescenta uma nova com a data a partir da qual conta. Cada pedido usa a linha mais recente com data ≤ data do pedido.</p></div>
        <button class="btn" id="novo-param">+ Nova linha de parâmetros</button></div>
        ${tabela([
          { t: 'Desde', mob: 'titulo', f: (p) => `<b>${dataPT(p.desde)}</b>` }, { t: '€/kWh', n: 1, f: (p) => num(p.tarifa, 2) }, { t: 'W', n: 1, f: (p) => num(p.potencia) },
          { t: 'Impressora', n: 1, f: (p) => eur(p.precoImpressora) }, { t: 'Vida (h)', n: 1, f: (p) => num(p.vidaUtil) }, { t: 'Deprec. €/h', n: 1, f: (p) => num(C.N(p.vidaUtil) ? C.N(p.precoImpressora) / C.N(p.vidaUtil) : 0, 3) },
          { t: 'Manut. €/h', n: 1, f: (p) => num(p.manutencaoH, 2) }, { t: 'Falhas', n: 1, f: (p) => pct(p.taxaFalhas) }, { t: '€/h trabalho', n: 1, f: (p) => num(p.valorHora, 2) },
          { t: 'Embalagem', n: 1, f: (p) => eur(p.custoEmbalagem) }, { t: 'IVA', n: 1, f: (p) => pct(p.iva) }, { t: 'Arred.', n: 1, f: (p) => num(p.arredondar, 2) }, { t: 'Mínimo', n: 1, f: (p) => eur(p.precoMinimo) },
        ], params, { clique: true })}</section>
      <section class="seccao"><div class="cab-pagina" style="margin-bottom:12px"><div><h3>Canais de venda</h3><p style="margin-top:6px">Margem = lucro ÷ preço s/ IVA (não é markup). Margem 30% ⇒ preço = custo ÷ 0,70.</p></div>
        <button class="btn ghost" id="novo-canal">+ Canal</button></div>
        ${tabela([
          { t: 'Canal', mob: 'titulo', f: (c) => `<b>${esc(c.nome)}</b>` }, { t: 'Comissão', n: 1, f: (c) => pct(c.comissao, 1) }, { t: 'Taxa fixa', n: 1, f: (c) => eur(c.taxaFixa) },
          { t: 'Margem padrão', n: 1, f: (c) => pct(c.margem) }, { t: 'Notas', f: (c) => `<span class="muted">${esc(c.notas)}</span>` },
        ], S.db.canal, { clique: true })}</section>
      <section class="seccao"><div class="cab-pagina" style="margin-bottom:12px"><div><h3>Listas de escolha</h3><p style="margin-top:6px">Um valor por linha. Usadas nos menus dos formulários.</p></div>
        <button class="btn ghost" id="ed-listas">Editar listas</button></div>
        <div class="kpis">${Object.entries(NOMES_LISTAS).map(([k, n]) => `<div class="kpi" style="min-height:0"><span class="rot">${n}</span><span class="sub" style="margin-top:4px;color:var(--body)">${esc((L()[k] || []).join(' · '))}</span></div>`).join('')}</div></section>
      <section class="seccao"><h3 style="margin-bottom:12px">Acompanhamento de encomendas (clientes)</h3>
        <div class="painel"><p style="margin-bottom:16px">Cada pedido recebe um código <b>ESM-XXXX-XXXX</b>. O cliente abre a página pública, sem conta, e vê o estado que definires no pedido.
        ${S.trackingOk ? `Há <b>${S.tracking.size}</b> código(s) criado(s).` : S.trackingErro === 'sem-tabela' ? '<br><b>Ainda não ativado:</b> corre <code>supabase/tracking.sql</code> no SQL Editor do Supabase.' : '<br>Indisponível de momento.'}</p>
        <div class="acoes"><a class="btn sec" href="acompanhar/" target="_blank" rel="noopener">Abrir página dos clientes</a>
          <button class="btn ghost" id="copiar-pub">Copiar link da página</button></div></div></section>
      <section class="seccao"><h3 style="margin-bottom:12px">Dados e cópias de segurança</h3>
        <div class="painel"><p style="margin-bottom:16px">${S.modo === 'local'
          ? '<b>Modo local:</b> os dados estão guardados só neste browser. Para partilhar com outra pessoa, liga o Supabase (instruções no LEIA-ME.md).'
          : '<b>Ligado ao Supabase:</b> as alterações ficam guardadas online e aparecem em tempo real para quem tiver acesso.'}</p>
        <div class="acoes"><button class="btn sec" id="exp">Exportar cópia (JSON)</button><button class="btn ghost" id="imp">Importar cópia (JSON)</button>
          <button class="btn ghost" id="csv2">Exportar pedidos (CSV)</button>${store.temSeed() ? '<button class="btn perigo" id="repor">Repor dados do Excel</button>' : ''}</div>
        <input type="file" id="imp-file" accept="application/json,.json" hidden></div></section>`;
    const [tp, tc] = $$('table', v);
    ligarCliques(tp, params, (p) => editarRegisto({ tipo: 'parametro', titulo: 'Parâmetros desde ' + dataPT(p.desde), campos: camposParam(), rec: p, descricao: 'esta linha de parâmetros' }));
    ligarCliques(tc, S.db.canal, (c) => editarRegisto({ tipo: 'canal', titulo: c.nome, campos: camposCanal(), rec: c, descricao: `o canal "${c.nome}"` }));
    $('#novo-param').onclick = () => { const ult = params[0] || {}; editarRegisto({ tipo: 'parametro', titulo: 'Nova linha de parâmetros', novo: 1, campos: camposParam(), rec: { ...ult, id: store.novoId('A'), desde: hojeISO() } }); };
    $('#novo-canal').onclick = () => editarRegisto({ tipo: 'canal', titulo: 'Novo canal', novo: 1, campos: camposCanal(), rec: { id: store.novoId('K'), comissao: 0, taxaFixa: 0, margem: 0.3 } });
    $('#ed-listas').onclick = () => {
      const rec = { ...(S.db._listasRec?.[0] || { id: 'listas' }) };
      const form = abrirModal({
        titulo: 'Listas de escolha', subtitulo: 'Um valor por linha.',
        corpo: `<div class="grelha">${Object.entries(NOMES_LISTAS).map(([k, n]) => `<div class="campo"><label>${n}</label><textarea name="${k}" rows="6" style="min-height:150px">${esc((rec[k] || []).join('\n'))}</textarea></div>`).join('')}</div>`,
        rodape: '<button class="btn" data-a="guardar">Guardar</button>',
      });
      $('[data-a="guardar"]', form).onclick = async () => {
        for (const k of Object.keys(NOMES_LISTAS)) rec[k] = $(`[name="${k}"]`, form).value.split('\n').map((s) => s.trim()).filter(Boolean);
        if (await guardar('listas', rec)) fecharModal();
      };
    };
    $('#exp').onclick = () => {
      const dados = {};
      for (const t of store.TIPOS) dados[t] = t === 'listas' ? (S.db._listasRec || []) : S.db[t];
      descarregar(JSON.stringify(dados, null, 1), `esmero-copia-${hojeISO()}.json`, 'application/json');
    };
    $('#csv2').onclick = exportarCSV;
    $('#copiar-pub').onclick = () => copiarTexto(new URL('acompanhar/', location.href.replace(/#.*$/, '')).href);
    $('#imp').onclick = () => $('#imp-file').click();
    $('#imp-file').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const dados = JSON.parse(await f.text());
        if (!dados.pedido || !dados.parametro) throw new Error('Ficheiro não reconhecido');
        if (!confirm(`Importar ${dados.pedido.length} linhas de pedido e restantes dados? Registos com o mesmo ID serão substituídos.`)) return;
        await store.importarTudo(dados);
        await carregar(); render(); toast('Cópia importada');
      } catch (err) { toast('Erro ao importar: ' + erroAmigavel(err), true); }
    };
    if ($('#repor')) $('#repor').onclick = async () => {
      if (!confirm('Repor os dados originais importados do Excel? Os registos com os mesmos IDs voltam aos valores do Excel (os novos registos mantêm-se).')) return;
      await store.repor(); await carregar(); render(); toast('Dados do Excel repostos');
    };
  };

  // ---------- Login (modo Supabase) ----------
  function renderLogin(msg) {
    $('#app').innerHTML = `<div class="login">
      ${botaoTema()}<div class="arte"><img src="img/logo.png" alt="Esmero 3D Printing"></div>
      <form class="form" id="login-form">
        <h1>Entrar</h1><p>Gestão da Esmero 3D Printing. Só contas autorizadas.</p>
        <div class="campo"><label for="email">Email</label><input id="email" type="email" autocomplete="username" required></div>
        <div class="campo"><label for="pw">Palavra-passe</label><input id="pw" type="password" autocomplete="current-password" required></div>
        <div class="erro" id="erro">${msg ? esc(msg) : ''}</div>
        <div class="acoes"><button class="btn" type="submit">Entrar</button><button class="btn ghost" type="button" id="esqueci">Esqueci-me da palavra-passe</button></div>
      </form></div>`;
    ligarTema();
    $('#login-form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', e.target);
      btn.disabled = true; btn.textContent = 'A entrar…';
      try {
        S.sessao = await store.entrar($('#email').value.trim(), $('#pw').value);
        await abrirApp();
      } catch (err) {
        $('#erro').textContent = /invalid/i.test(err.message) ? 'Email ou palavra-passe errados.' : err.message;
        btn.disabled = false; btn.textContent = 'Entrar';
      }
    };
    $('#esqueci').onclick = async () => {
      const email = $('#email').value.trim();
      if (!email) return ($('#erro').textContent = 'Escreve primeiro o teu email.');
      try { await store.recuperar(email); $('#erro').textContent = ''; toast('Enviámos um email para definires nova palavra-passe.'); }
      catch (err) { $('#erro').textContent = err.message; }
    };
  }

  function renderNovaPassword() {
    abrirModal({
      titulo: 'Definir nova palavra-passe',
      corpo: '<div class="campo"><label for="np">Nova palavra-passe (mín. 8 caracteres)</label><input id="np" type="password" autocomplete="new-password"></div>',
      rodape: '<button class="btn" data-a="guardar">Guardar palavra-passe</button>',
    });
    $('[data-a="guardar"]').onclick = async () => {
      const pw = $('#np').value;
      if (pw.length < 8) return toast('Usa pelo menos 8 caracteres', true);
      try { await store.novaPassword(pw); fecharModal(); toast('Palavra-passe atualizada'); } catch (e) { toast(e.message, true); }
    };
  }

  async function abrirApp() {
    try {
      await carregar();
    } catch (e) {
      console.error(e);
      esconderSplash();
      const permissao = /permission|row-level|JWT|401|403/i.test(e.message || '');
      $('#app').innerHTML = `<main><h1>Não foi possível carregar os dados</h1><p style="margin:12px 0 24px">${permissao
        ? 'A tua conta não tem acesso. Confirma que o teu email está na tabela <b>membros</b> do Supabase.'
        : 'Verifica a ligação à internet. Se o projeto Supabase estiver pausado, reativa-o em supabase.com (ver LEIA-ME).'}<br><span class="muted">${esc(e.message)}</span></p>
        <div class="acoes"><button class="btn" onclick="location.reload()">Tentar de novo</button>${S.modo !== 'local' ? '<button class="btn ghost" id="sair2">Sair</button>' : ''}</div></main>`;
      const s2 = $('#sair2'); if (s2) s2.onclick = async () => { await store.sair(); location.reload(); };
      return;
    }
    if (S.db.pedido.length === 0 && S.db.parametro.length === 0) {
      if (store.temSeed()) {
        if (confirm('A base de dados está vazia. Importar agora os dados do Excel (pedidos, clientes, parâmetros…)?')) { await store.repor(); await carregar(); }
      } else {
        location.hash = '#definicoes';
        setTimeout(() => toast('Base de dados vazia: usa "Importar cópia (JSON)" com o ficheiro esmero-dados-excel.json'), 300);
      }
    }
    render();
    esconderSplash();
    (async () => {
      const a = await migrarEstadosAntigos();
      const b = await sincronizarTracking();
      if ((a || b) && !S.modalAberto) render();
    })();
    let t;
    store.aoMudar(() => {
      clearTimeout(t);
      t = setTimeout(async () => { if (S.modalAberto) { S.recarregarPendente = true; return; } await carregar(); render(); }, 400);
    }, { tracking: S.trackingOk });
  }

  // ---------- Arranque ----------
  async function arrancar() {
    window.addEventListener('hashchange', () => { fecharMais(); if (S.modalAberto) fecharModal(); render(); });
    window.matchMedia('(max-width: 760px)').addEventListener('change', () => {
      fecharMais();
      if (S.modalAberto) S.renderPendente = true; else render();
    });
    window.addEventListener('scroll', () => {
      const tip = $('#tooltip');
      if (tip && !tip.hidden) { tip.hidden = true; $$('#graf-mensal .alvo').forEach((x) => (x.style.fill = '')); }
    }, { passive: true });
    try {
      const r = await store.iniciar();
      S.modo = r.modo; S.sessao = r.sessao;
    } catch (e) {
      esconderSplash();
      $('#app').innerHTML = `<main><h1>Sem ligação</h1><p style="margin-top:12px">Não foi possível ligar ao servidor. Verifica a internet e tenta de novo.</p><p class="muted">${esc(e.message)}</p><button class="btn" style="margin-top:24px" onclick="location.reload()">Tentar de novo</button></main>`;
      return;
    }
    if (S.modo === 'supabase') {
      store.aoEventoAuth((ev) => { if (ev === 'PASSWORD_RECOVERY') setTimeout(renderNovaPassword, 300); });
      if (!S.sessao) { renderLogin(); esconderSplash(); return; }
    }
    await abrirApp();
  }

  arrancar();
})();
