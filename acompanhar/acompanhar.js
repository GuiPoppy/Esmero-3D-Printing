// Página pública: o cliente introduz o código e vê o estado da encomenda.
// Só usa a função consultar_tracking (devolve UMA encomenda para um código exato).
(function () {
  const store = window.EsmeroStore;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ALFABETO = /[^A-HJ-NP-Z2-9]/g;
  const FORMATO = /^ESM-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
  const fData = new Intl.DateTimeFormat('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const fDataHora = new Intl.DateTimeFormat('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fNum = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 2 });
  const ETAPAS = ['Encomenda recebida', 'Em fase de modelagem', 'Em produção', 'Acabamentos', 'Enviado', 'Recebido'];
  const DESCRICOES = {
    'Orçamento': 'Preparámos o seu orçamento. Assim que o confirmar, a encomenda entra na fila de produção.',
    'Encomenda recebida': 'Recebemos a sua encomenda. Em breve começamos a trabalhar nela.',
    'Em fase de modelagem': 'Estamos a preparar o modelo 3D e os ficheiros para impressão.',
    'Em produção': 'As suas peças estão a ser impressas.',
    'Acabamentos': 'Estamos a tratar dos acabamentos e do controlo de qualidade.',
    'Enviado': 'A sua encomenda está a caminho!',
    'Recebido': 'A encomenda foi entregue. Obrigado por escolher a Esmero!',
    'Cancelada': 'Esta encomenda foi cancelada. Se tiver dúvidas, fale connosco.',
  };
  // Nomes antigos dos estados → nomes atuais
  const ANTIGOS = { 'Acabamento': 'Acabamentos', 'Pronta para entrega': 'Acabamentos', 'Enviada': 'Enviado', 'Entregue': 'Recebido', 'Aceite': 'Encomenda recebida' };
  const atual = (e) => ANTIGOS[e] || e;
  const VISTO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  // Normaliza o que o cliente escreve: "esm 7kq2xh9m" → "ESM-7KQ2-XH9M"
  function normalizar(txt) {
    let s = String(txt || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s.length > 8 && s.startsWith('ESM')) s = s.slice(3);
    s = s.replace(ALFABETO, '').slice(0, 8);
    if (!s) return '';
    return 'ESM-' + s.slice(0, 4) + (s.length > 4 ? '-' + s.slice(4) : '');
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'visivel';
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = ''), 2600);
  }
  function esconderSplash() {
    const s = $('#splash');
    if (!s) return;
    s.classList.add('fora'); setTimeout(() => s.remove(), 400);
  }

  // ---------- Tema ----------
  const LUA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  const SOL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  function desenharTema() {
    const escuro = document.documentElement.dataset.tema === 'escuro';
    const rot = escuro ? 'Mudar para tema claro' : 'Mudar para tema escuro';
    $('#tema-slot').innerHTML = `<button class="tema-btn" type="button" aria-label="${rot}" title="${rot}">${escuro ? SOL : LUA}</button>`;
    $('#tema-slot button').onclick = () => {
      const t = escuro ? 'claro' : 'escuro';
      document.documentElement.dataset.tema = t;
      try { localStorage.setItem('esmero-tema', t); } catch (e) {}
      $('meta[name=theme-color]').content = t === 'escuro' ? '#16120E' : '#F7F4EC';
      desenharTema();
      $('#tema-slot button').focus();
    };
  }

  // ---------- Resultado ----------
  function dataUltima(historico, estado) {
    const h = (historico || []).filter((x) => x.estado === estado);
    return h.length ? h[h.length - 1].data : null;
  }

  function desenhar(t0) {
    const t = { ...t0, estado: atual(t0.estado), historico: (t0.historico || []).map((h) => ({ ...h, estado: atual(h.estado) })) };
    const el = $('#resultado');
    const cancelada = t.estado === 'Cancelada';
    // "Enviado" só aparece se a encomenda foi mesmo enviada (pode ser entregue em mão)
    const usaEnviado = t.estado === 'Enviado' || t.historico.some((h) => h.estado === 'Enviado');
    const etapas = ETAPAS.filter((e) => e !== 'Enviado' || usaEnviado);
    const pos = etapas.indexOf(t.estado);
    const classe = cancelada ? 'cancelada' : t.estado === 'Recebido' ? 'entregue' : '';
    const itens = (t.itens || []).filter((i) => i.descricao);
    const msgs = Array.isArray(t.mensagens) ? t.mensagens : [];
    codigoAtual = t.codigo;
    el.innerHTML = `
      <div class="pub-cab"><span>Encomenda <b>${esc(t.pedido)}</b></span><span class="num">${esc(t.codigo)}</span></div>
      ${t.cliente ? `<div class="pub-ola">Olá, ${esc(t.cliente)}!</div>` : '<div class="pub-ola">A sua encomenda</div>'}
      <div class="pub-estado ${classe}">
        <span class="rot">Estado da encomenda</span>
        <div class="val">${esc(t.estado)}</div>
        <div class="sub">${esc(DESCRICOES[t.estado] || '')}</div>
      </div>
      ${t.previsao && !cancelada && t.estado !== 'Recebido' ? `<div class="pub-previsao"><span>Previsão de entrega</span><span>${fData.format(new Date(t.previsao + 'T12:00:00'))}</span></div>` : ''}
      ${t.nota ? `<div class="pub-nota"><span class="rot">Mensagem da Esmero</span><p>${esc(t.nota)}</p></div>` : ''}
      ${cancelada ? '' : `<section class="pub-bloco"><h2>Progresso</h2><ol class="etapas">
        ${etapas.map((e, i) => {
          const estadoEtapa = i < pos ? 'feita' : i === pos ? 'atual' : '';
          const d = i <= pos ? dataUltima(t.historico, e) : null;
          const dv = d ? new Date(d) : null;
          return `<li class="etapa ${estadoEtapa}" ${i === pos ? 'aria-current="step"' : ''}>
            <span class="ponto">${i <= pos ? VISTO : ''}</span>
            <div><div class="nome">${esc(e)}</div>${dv && !isNaN(dv) ? `<div class="data">${fDataHora.format(dv)}</div>` : ''}</div></li>`;
        }).join('')}</ol></section>`}
      ${itens.length ? `<section class="pub-bloco"><h2>As suas peças</h2><ul class="pub-itens">
        ${itens.map((i) => `<li><span>${esc(i.descricao)}</span><span>× ${fNum.format(Number(i.qtd) || 0)}</span></li>`).join('')}</ul></section>` : ''}
      <section class="pub-bloco pub-falar"><h2>Falar connosco</h2>
        ${msgs.length ? `<div class="pub-msgs">${msgs.map((m) => `<div class="pub-msg ${m.autor === 'esmero' ? 'esmero' : ''}"><span class="quando">${m.autor === 'esmero' ? 'Esmero · ' : ''}${m.data ? esc(fDataHora.format(new Date(m.data))) : ''}</span><p>${esc(m.texto)}</p></div>`).join('')}</div>` : ''}
        <form id="form-msg" novalidate>
          <div class="campo">
            <label for="msg">${msgs.length ? 'Enviar outra mensagem' : 'Tem alguma dúvida ou pedido? Escreva-nos'}</label>
            <textarea id="msg" maxlength="500" rows="4" placeholder="Ex.: Posso levantar a encomenda no sábado?" aria-describedby="msg-ajuda msg-erro"></textarea>
            <span class="ajuda" id="msg-ajuda"><span id="msg-cont">0</span>/500 · A nossa resposta aparece nesta página.</span>
          </div>
          <button class="btn" type="submit" id="btn-msg">Enviar mensagem</button>
          <p class="erro" id="msg-erro" role="alert"></p>
        </form>
      </section>
      <p class="pub-atualizado">Atualizado em ${t.atualizado_em ? fDataHora.format(new Date(t.atualizado_em)) : '—'}</p>`;
    el.hidden = false;
    const ta = $('#msg');
    ta.addEventListener('input', () => { $('#msg-cont').textContent = ta.value.length; $('#msg-erro').textContent = ''; });
    $('#form-msg').addEventListener('submit', (e) => { e.preventDefault(); enviar(t.codigo); });
  }

  const ERROS_MSG = {
    vazia: 'Escreva a sua mensagem antes de enviar.',
    longa: 'A mensagem é demasiado longa (máximo 500 caracteres).',
    codigo: 'Esta encomenda já não está disponível.',
    limite: 'Já enviou várias mensagens há pouco. Aguarde a nossa resposta ou tente mais tarde.',
  };
  let aEnviar = false;
  async function enviar(codigo) {
    const ta = $('#msg'), erro = $('#msg-erro'), btn = $('#btn-msg');
    const texto = ta.value.trim();
    if (!texto) { erro.textContent = ERROS_MSG.vazia; ta.focus(); return; }
    if (aEnviar) return;
    aEnviar = true;
    btn.disabled = true; btn.textContent = 'A enviar…';
    try {
      const r = await store.enviarMensagem(codigo, texto);
      if (!r || !r.ok) { erro.textContent = ERROS_MSG[r && r.erro] || 'Não foi possível enviar. Tente novamente.'; return; }
      ta.value = '';
      toast('Mensagem enviada. Obrigado!');
      await atualizarSilencioso(codigo);
    } catch (e) {
      console.error(e);
      erro.textContent = /enviar_mensagem|PGRST202|42883|Could not find/i.test((e && (e.code + ' ' + e.message)) || '')
        ? 'As mensagens ainda não estão disponíveis. Contacte-nos pelo canal habitual.'
        : 'Não foi possível enviar agora. Verifique a ligação à internet e tente novamente.';
    } finally {
      aEnviar = false;
      if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Enviar mensagem'; }
    }
  }

  // Atualiza sem mexer no scroll nem no formulário de pesquisa (ex.: ao voltar à página)
  let codigoAtual = null;
  async function atualizarSilencioso(codigo) {
    try {
      const t = await store.consultarTracking(codigo);
      if (t) desenhar(t);
    } catch (e) { /* mantém o que está no ecrã */ }
  }
  function talvezAtualizar() {
    const ta = $('#msg');
    if (document.visibilityState !== 'visible' || !codigoAtual || $('#resultado').hidden) return;
    if (ta && (ta.value.trim() || document.activeElement === ta)) return; // não apaga o que o cliente está a escrever
    atualizarSilencioso(codigoAtual);
  }
  document.addEventListener('visibilitychange', talvezAtualizar);
  setInterval(talvezAtualizar, 60000); // as respostas aparecem sem recarregar

  let aProcurar = false;
  async function procurar(codigo) {
    const erro = $('#codigo-erro');
    erro.textContent = '';
    if (!FORMATO.test(codigo)) {
      $('#resultado').hidden = true;
      erro.textContent = 'O código tem o formato ESM-XXXX-XXXX. Confirme o que recebeu.';
      $('#codigo').setAttribute('aria-invalid', 'true');
      return;
    }
    if (aProcurar) return;
    aProcurar = true;
    const btn = $('#btn-ver');
    btn.disabled = true; btn.textContent = 'A procurar…';
    try {
      const t = await store.consultarTracking(codigo);
      if (!t) {
        $('#resultado').hidden = true;
        erro.textContent = 'Não encontrámos nenhuma encomenda com esse código. Confirme as letras e os números.';
        $('#codigo').setAttribute('aria-invalid', 'true');
        return;
      }
      $('#codigo').removeAttribute('aria-invalid');
      history.replaceState(null, '', `?c=${encodeURIComponent(t.codigo)}`);
      $('#procura').classList.add('compacta');
      desenhar(t);
      $('#resultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      console.error(e);
      erro.textContent = 'Não foi possível consultar agora. Verifique a ligação à internet e tente novamente.';
    } finally {
      aProcurar = false;
      btn.disabled = false; btn.textContent = 'Ver estado';
    }
  }

  async function arrancar() {
    desenharTema();
    const input = $('#codigo');
    input.addEventListener('input', () => {
      const p = input.selectionStart;
      input.value = input.value.toUpperCase();
      input.setSelectionRange(p, p);
      input.removeAttribute('aria-invalid');
    });
    input.addEventListener('paste', () => setTimeout(() => { input.value = normalizar(input.value); }, 0));
    input.addEventListener('blur', () => { if (input.value) input.value = normalizar(input.value); });
    $('#form-codigo').addEventListener('submit', (e) => {
      e.preventDefault();
      const n = normalizar(input.value);
      if (n) input.value = n;
      procurar(n);
    });
    try {
      await store.iniciar();
    } catch (e) {
      $('#codigo-erro').textContent = 'Serviço indisponível de momento. Tente mais tarde.';
      esconderSplash();
      return;
    }
    const c = normalizar(new URLSearchParams(location.search).get('c') || '');
    if (c) { input.value = c; await procurar(c); }
    esconderSplash();
    if (!c && window.innerWidth > 760) input.focus();
  }

  arrancar();
})();
