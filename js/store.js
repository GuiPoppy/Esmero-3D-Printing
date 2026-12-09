// Camada de dados: Supabase (partilhado) ou localStorage (modo local).
// Todos os registos vivem numa tabela "esmero_registos" (id, tipo, dados jsonb).
(function () {
  const TIPOS = ['pedido', 'cliente', 'material', 'compra', 'despesa', 'tarefa', 'manutencao', 'parametro', 'canal', 'listas'];
  const LS_KEY = 'esmero-dados-v1';
  const cfg = window.ESMERO_CONFIG || {};
  const remoto = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
  let sb = null;
  let canalRT = null;

  function vazioDB() {
    const db = {};
    for (const t of TIPOS) db[t] = [];
    return db;
  }

  // Estados antigos do pedido (Excel) → estados atuais, que são os mesmos que o cliente vê
  const ESTADOS_PEDIDO_ANTIGOS = { 'Aceite': 'Encomenda recebida', 'Entregue': 'Recebido' };
  function normalizar(db) {
    const listas = (db.listas && db.listas[0]) || {};
    const migrar = [];
    const pedido = (db.pedido || []).map((l) => {
      const novo = ESTADOS_PEDIDO_ANTIGOS[l.estado];
      if (!novo) return l;
      const n = { ...l, estado: novo };
      migrar.push(n);
      return n;
    });
    return { ...db, pedido, listas, _listasRec: db.listas, _migrarEstados: migrar };
  }

  // js/seed.js (dados do Excel) só existe no teu computador — não é publicado no site.
  const temSeed = () => !!window.ESMERO_SEED;
  function seedDB() {
    if (!temSeed()) { const v = {}; for (const t of TIPOS) v[t] = []; return v; }
    return JSON.parse(JSON.stringify(window.ESMERO_SEED));
  }

  function novoId(prefixo) {
    return prefixo + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // ---------- Tracking (acompanhamento pelos clientes) ----------
  // Código: ESM-XXXX-XXXX, 8 caracteres aleatórios sem 0/O/1/I. No Supabase é gerado pela base
  // de dados (supabase/tracking.sql); aqui só é usado no modo local.
  const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function gerarCodigoLocal(existentes) {
    for (;;) {
      const b = crypto.getRandomValues(new Uint8Array(8));
      const r = Array.from(b, (x) => ALFABETO[x % 32]).join('');
      const c = `ESM-${r.slice(0, 4)}-${r.slice(4)}`;
      if (!existentes.has(c)) return c;
    }
  }
  const LS_TRACK = 'esmero-tracking-v1';
  const lerTrack = () => JSON.parse(localStorage.getItem(LS_TRACK) || '[]');
  const gravarTrack = (l) => localStorage.setItem(LS_TRACK, JSON.stringify(l));
  // Erro "tabela não existe" → o tracking.sql ainda não foi corrido
  const LS_MSG = 'esmero-mensagens-v1';
  const lerMsg = () => JSON.parse(localStorage.getItem(LS_MSG) || '[]');
  const gravarMsg = (l) => localStorage.setItem(LS_MSG, JSON.stringify(l));
  const semTabela = (e) => /esmero_tracking|PGRST205|42P01|does not exist|schema cache/i.test((e && (e.code + ' ' + e.message)) || '');
  const semTabelaMsg = (e) => /esmero_mensagens|PGRST205|42P01/i.test((e && (e.code + ' ' + e.message)) || '');

  const local = {
    async carregarTracking() { return lerTrack(); },
    async criarTracking(rec) {
      const l = lerTrack();
      const ja = l.find((t) => t.pedido === rec.pedido);
      if (ja) return ja;
      const agora = new Date().toISOString();
      const novo = { estado: 'Encomenda recebida', nota: '', previsao: null, cliente: '', itens: [], historico: [], ...rec,
        codigo: gerarCodigoLocal(new Set(l.map((t) => t.codigo))), criado_em: agora, atualizado_em: agora };
      l.push(novo); gravarTrack(l);
      return novo;
    },
    async atualizarTracking(pedido, campos) {
      const l = lerTrack();
      const i = l.findIndex((t) => t.pedido === pedido);
      if (i < 0) return null;
      l[i] = { ...l[i], ...campos, atualizado_em: new Date().toISOString() };
      gravarTrack(l);
      return l[i];
    },
    async apagarTracking(pedido) { gravarTrack(lerTrack().filter((t) => t.pedido !== pedido)); },
    async consultarTracking(codigo) {
      const t = lerTrack().find((x) => x.codigo === codigo);
      return t ? { ...t, mensagens: lerMsg().filter((m) => m.codigo === codigo).map((m) => ({ texto: m.texto, data: m.criada_em, autor: m.autor || 'cliente' })) } : null;
    },
    async carregarMensagens() { return lerMsg(); },
    async enviarMensagem(codigo, texto) {
      texto = String(texto || '').trim();
      if (!texto) return { ok: false, erro: 'vazia' };
      if (texto.length > 500) return { ok: false, erro: 'longa' };
      if (!lerTrack().some((t) => t.codigo === codigo)) return { ok: false, erro: 'codigo' };
      const l = lerMsg();
      l.push({ id: Date.now(), codigo, texto, criada_em: new Date().toISOString(), lida: false, autor: 'cliente' });
      gravarMsg(l);
      return { ok: true };
    },
    async enviarResposta(codigo, texto) {
      const m = { id: Date.now(), codigo, texto: String(texto || '').trim().slice(0, 500), criada_em: new Date().toISOString(), lida: true, autor: 'esmero' };
      gravarMsg([...lerMsg(), m]);
      return m;
    },
    async marcarMensagensLidas(codigo) { gravarMsg(lerMsg().map((m) => (m.codigo === codigo ? { ...m, lida: true } : m))); },

    async iniciar() { return { modo: 'local', sessao: { email: 'modo local' } }; },
    async carregar() {
      let raw = localStorage.getItem(LS_KEY);
      if (!raw) { localStorage.setItem(LS_KEY, JSON.stringify(seedDB())); raw = localStorage.getItem(LS_KEY); }
      const db = vazioDB();
      Object.assign(db, JSON.parse(raw));
      return normalizar(db);
    },
    _ler() { return JSON.parse(localStorage.getItem(LS_KEY)); },
    async guardar(tipo, rec) {
      const db = this._ler();
      db[tipo] = db[tipo] || [];
      const i = db[tipo].findIndex((x) => x.id === rec.id);
      if (i >= 0) db[tipo][i] = rec; else db[tipo].push(rec);
      localStorage.setItem(LS_KEY, JSON.stringify(db));
    },
    async apagar(tipo, id) {
      const db = this._ler();
      db[tipo] = (db[tipo] || []).filter((x) => x.id !== id);
      localStorage.setItem(LS_KEY, JSON.stringify(db));
    },
    async repor() { localStorage.setItem(LS_KEY, JSON.stringify(seedDB())); },
    async importarTudo(dados) { localStorage.setItem(LS_KEY, JSON.stringify(dados)); },
    async sair() {},
    aoMudar() {},
  };

  const supa = {
    async iniciar() {
      const mod = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
      sb = mod.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: true } });
      const { data } = await sb.auth.getSession();
      return { modo: 'supabase', sessao: data.session ? { email: data.session.user.email } : null };
    },
    async entrar(email, password) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return { email: data.user.email };
    },
    async recuperar(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      if (error) throw error;
    },
    async novaPassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
    },
    aoEventoAuth(fn) { sb.auth.onAuthStateChange((ev, s) => fn(ev, s)); },
    async carregarTracking() {
      const { data, error } = await sb.from('esmero_tracking').select('*');
      if (error) { if (semTabela(error)) { const e = new Error('tracking-indisponivel'); e.semTabela = true; throw e; } throw error; }
      return data;
    },
    async criarTracking(rec) {
      // O código é gerado pela base de dados (default). Se por acaso colidir, tenta de novo.
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        const { data, error } = await sb.from('esmero_tracking').insert(rec).select().single();
        if (!error) return data;
        if (error.code !== '23505') throw error;
        // 23505 = duplicado: ou o pedido já tem código (devolve-o) ou o código colidiu (repete)
        const { data: ja } = await sb.from('esmero_tracking').select('*').eq('pedido', rec.pedido).maybeSingle();
        if (ja) return ja;
      }
      throw new Error('Não foi possível gerar um código único');
    },
    async atualizarTracking(pedido, campos) {
      const { data, error } = await sb.from('esmero_tracking').update({ ...campos, atualizado_em: new Date().toISOString() }).eq('pedido', pedido).select().maybeSingle();
      if (error) throw error;
      return data;
    },
    async apagarTracking(pedido) {
      const { error } = await sb.from('esmero_tracking').delete().eq('pedido', pedido);
      if (error) throw error;
    },
    async consultarTracking(codigo) {
      const { data, error } = await sb.rpc('consultar_tracking', { p_codigo: codigo });
      if (error) throw error;
      return data;
    },
    async carregarMensagens() {
      const { data, error } = await sb.from('esmero_mensagens').select('*').order('criada_em');
      if (error) { if (semTabelaMsg(error)) { const e = new Error('mensagens-indisponiveis'); e.semTabela = true; throw e; } throw error; }
      return data;
    },
    async enviarMensagem(codigo, texto) {
      const { data, error } = await sb.rpc('enviar_mensagem', { p_codigo: codigo, p_texto: texto });
      if (error) throw error;
      return data;
    },
    async enviarResposta(codigo, texto) {
      const { data, error } = await sb.from('esmero_mensagens')
        .insert({ codigo, texto: String(texto || '').trim().slice(0, 500), autor: 'esmero', lida: true }).select().single();
      if (error) throw error;
      return data;
    },
    async marcarMensagensLidas(codigo) {
      const { error } = await sb.from('esmero_mensagens').update({ lida: true }).eq('codigo', codigo).eq('lida', false);
      if (error) throw error;
    },
    async carregar() {
      const db = vazioDB();
      const { data, error } = await sb.from('esmero_registos').select('id,tipo,dados');
      if (error) throw error;
      for (const r of data) if (db[r.tipo]) db[r.tipo].push({ ...r.dados, id: r.id });
      return normalizar(db);
    },
    async guardar(tipo, rec) {
      const { data: u } = await sb.auth.getUser();
      const { error } = await sb.from('esmero_registos').upsert({ id: rec.id, tipo, dados: rec, atualizado_em: new Date().toISOString(), atualizado_por: u.user?.email || null });
      if (error) throw error;
    },
    async apagar(tipo, id) {
      const { error } = await sb.from('esmero_registos').delete().eq('id', id);
      if (error) throw error;
    },
    async importarTudo(dados) {
      const linhas = [];
      for (const t of TIPOS) for (const r of dados[t] || []) linhas.push({ id: r.id, tipo: t, dados: r });
      const { error } = await sb.from('esmero_registos').upsert(linhas);
      if (error) throw error;
    },
    async repor() { await this.importarTudo(seedDB()); },
    async sair() { await sb.auth.signOut(); },
    aoMudar(fn, opcoes = {}) {
      if (canalRT) sb.removeChannel(canalRT);
      canalRT = sb.channel('esmero')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'esmero_registos' }, () => fn());
      // Só subscreve o tracking se a tabela existir (senão o canal inteiro falha)
      if (opcoes.tracking) canalRT = canalRT.on('postgres_changes', { event: '*', schema: 'public', table: 'esmero_tracking' }, () => fn());
      if (opcoes.mensagens) canalRT = canalRT.on('postgres_changes', { event: '*', schema: 'public', table: 'esmero_mensagens' }, () => fn());
      canalRT = canalRT.subscribe();
    },
  };

  window.EsmeroStore = { ...(remoto ? supa : local), remoto, novoId, TIPOS, temSeed };
})();
