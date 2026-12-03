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

  function normalizar(db) {
    const listas = (db.listas && db.listas[0]) || {};
    return { ...db, listas, _listasRec: db.listas };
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

  const local = {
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
    aoMudar(fn) {
      if (canalRT) sb.removeChannel(canalRT);
      canalRT = sb.channel('esmero').on('postgres_changes', { event: '*', schema: 'public', table: 'esmero_registos' }, () => fn()).subscribe();
    },
  };

  window.EsmeroStore = { ...(remoto ? supa : local), remoto, novoId, TIPOS, temSeed };
})();
