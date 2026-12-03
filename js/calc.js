// Motor de cálculo — replica as fórmulas do Excel Gestao_Impressao3D_BambuA1.xlsx
(function () {
  const N = (v) => {
    if (v === '' || v === null || v === undefined) return 0;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    return isFinite(n) ? n : 0;
  };
  const vazio = (v) => v === '' || v === null || v === undefined;
  // Estados que contam como venda (do "Encomenda recebida" até "Recebido")
  const ESTADOS_VENDA = ['Encomenda recebida', 'Em fase de modelagem', 'Em produção', 'Acabamentos', 'Enviado', 'Recebido', 'Aceite', 'Entregue'];
  const ESTADOS_ABERTOS = ['Orçamento', 'Encomenda recebida', 'Em fase de modelagem', 'Em produção', 'Acabamentos', 'Enviado', 'Aceite'];

  function ceilingTo(x, step) {
    if (!(step > 0)) return x;
    return Math.round(Math.ceil(x / step - 1e-9) * step * 1e6) / 1e6 + 0; // + 0 evita "-0"
  }

  // Linha de parâmetros válida numa data (a mais recente com "desde" <= data). Sem data = a mais recente.
  function paramsNaData(parametros, data) {
    const ord = [...parametros].sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
    if (!ord.length) return null;
    if (!data) return ord[ord.length - 1];
    let p = ord[0];
    for (const x of ord) if (String(x.desde) <= data) p = x;
    return p;
  }

  function depreciacaoH(p) {
    return N(p.vidaUtil) > 0 ? N(p.precoImpressora) / N(p.vidaUtil) : 0;
  }

  // €/kg do filamento: média das compras desse material até à data; senão preço de referência.
  function eurKg(db, material, data) {
    const ate = data || '2100-01-01';
    let euros = 0, gramas = 0;
    for (const c of db.compra) {
      if (c.material !== material || String(c.data) > ate) continue;
      euros += N(c.precoTotal);
      gramas += N(c.pesoBobine) * N(c.bobines);
    }
    if (gramas > 0) return euros / (gramas / 1000);
    const m = db.material.find((x) => x.nome === material);
    return m ? N(m.precoRef) : 0;
  }

  const canalDe = (db, nome) => db.canal.find((c) => c.nome === nome) || { comissao: 0, taxaFixa: 0, margem: 0 };

  // Calcula todas as colunas derivadas de cada linha de pedido.
  function calcularPedidos(db) {
    const linhas = [...db.pedido].sort((a, b) => N(a.ordem) - N(b.ordem));
    const vistos = new Set();
    return linhas.map((l) => {
      const p = paramsNaData(db.parametro, l.data) || {};
      const canal = canalDe(db, l.canal);
      const primeira = !vistos.has(l.pedido);
      vistos.add(l.pedido);
      const qtd = N(l.qtd);
      const eurkg = eurKg(db, l.material, l.data);
      const placas = qtd <= 0 ? 0 : Math.ceil(qtd / Math.max(1, N(l.pecasPlaca)));
      const horas = placas * N(l.tempoPlaca);
      const filG = placas * (N(l.pesoPlaca) + N(l.purgaPlaca));
      const kwh = (horas * N(p.potencia)) / 1000;
      const cFil = (filG / 1000) * eurkg;
      const cEn = kwh * N(p.tarifa);
      const dep = depreciacaoH(p);
      const cDesg = horas * (dep + N(p.manutencaoH));
      const cFalhas = (cFil + cEn + cDesg) * N(p.taxaFalhas);
      const moH = (placas * N(l.moPlacaMin) + qtd * N(l.posPecaMin)) / 60;
      const cMO = moH * N(p.valorHora);
      const cEmb = N(l.embalagens) * N(p.custoEmbalagem);
      const extras = N(l.extras);
      const custo = cFil + cEn + cDesg + cFalhas + cMO + cEmb + extras;
      const margem = vazio(l.margemAlvo) ? N(canal.margem) : N(l.margemAlvo);
      const taxaFixa = primeira ? N(canal.taxaFixa) : 0;
      const propostoSem = Math.max(N(p.precoMinimo), (custo + taxaFixa) / Math.max(0.05, 1 - margem - N(canal.comissao)));
      const iva = N(p.iva);
      const propostoCom = N(p.arredondar) > 0 ? ceilingTo(propostoSem * (1 + iva), N(p.arredondar)) : propostoSem * (1 + iva);
      const final = vazio(l.precoFinal) ? propostoCom : N(l.precoFinal);
      const receita = final / (1 + iva);
      const comissoes = receita * N(canal.comissao) + (receita > 0 && primeira ? N(canal.taxaFixa) : 0);
      const lucro = receita - comissoes - custo;
      const venda = ESTADOS_VENDA.includes(l.estado);
      const recebido = l.pago === 'Sim' ? final : l.pago === 'Parcial' ? Math.min(final, N(l.valorPago)) : 0;
      const pctPago = final ? recebido / final : 0;
      const falta = venda ? final - recebido : 0;
      let situacao = '—';
      if (venda) situacao = pctPago >= 0.9999 ? 'Pago' : pctPago > 0 ? 'Parcial ' + Math.round(pctPago * 100) + '%' : 'Por pagar';
      return {
        ...l,
        c: {
          eurkg, placas, horas, filG, kwh, cFil, cEn, cDesg, cFalhas, moH, cMO, cEmb, extras, custo,
          custoPeca: qtd ? custo / qtd : 0, margem, propostoSem, propostoCom,
          propostoPeca: qtd ? propostoCom / qtd : 0, final, receita, iva: final - receita, comissoes, lucro,
          margemReal: receita ? lucro / receita : 0, lucroHora: horas ? lucro / horas : 0,
          recebido, pctPago, falta, situacao, venda, primeira,
          mes: l.data ? String(l.data).slice(0, 7) : '',
          horasFalhas: horas + N(l.placasFalhadas) * N(l.tempoPlaca),
          filConsumido: filG + N(l.placasFalhadas) * (N(l.pesoPlaca) + N(l.purgaPlaca)),
          depreciacao: horas * dep,
        },
      };
    });
  }

  const soma = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const noPeriodo = (data, de, ate) => !!data && data >= de && data <= ate;

  function mesesPeriodo(de, ate, hoje) {
    const fim = [ate, de > hoje ? de : hoje].sort()[0]; // MIN(ate, MAX(de, hoje))
    const [y1, m1, d1] = de.split('-').map(Number);
    const [y2, m2, d2] = fim.split('-').map(Number);
    let meses = (y2 - y1) * 12 + (m2 - m1);
    if (d2 < d1) meses -= 1;
    return Math.max(1, meses + 1);
  }

  function dashboard(db, calc, de, ate, hoje) {
    const per = calc.filter((l) => noPeriodo(l.data, de, ate));
    const vendas = per.filter((l) => l.c.venda);
    const S = (f) => soma(vendas, f);
    const ganhos = S((l) => (l.c.primeira ? 1 : 0));
    const recusados = soma(per.filter((l) => l.estado === 'Recusado'), (l) => (l.c.primeira ? 1 : 0));
    const receitaCom = S((l) => l.c.final);
    const receita = S((l) => l.c.receita);
    const lucro = S((l) => l.c.lucro);
    const horas = S((l) => l.c.horas);
    const filG = S((l) => l.c.filG);
    const despOp = soma(db.despesa.filter((d) => d.tipo === 'Despesa operacional' && noPeriodo(d.data, de, ate)), (d) => N(d.valor));
    const investimento = soma(db.despesa.filter((d) => d.tipo === 'Investimento'), (d) => N(d.valor));
    const todasVendas = calc.filter((l) => l.c.venda);
    const recuperadoPct = investimento ? (soma(todasVendas, (l) => l.c.lucro) + soma(todasVendas, (l) => l.c.depreciacao)) / investimento : 0;
    const meses = mesesPeriodo(de, ate, hoje);
    const lucroMensal = lucro / meses;
    const depMensal = S((l) => l.c.depreciacao) / meses;
    let payback = null;
    if (recuperadoPct >= 1) payback = 0;
    else if (lucroMensal + depMensal > 0) payback = (investimento * (1 - recuperadoPct)) / (lucroMensal + depMensal);
    const recebido = S((l) => l.c.recebido);
    const clientesAtivos = new Set(calc.filter((l) => l.c.venda).map((l) => l.cliente)).size;
    const emAberto = soma(calc.filter((l) => ESTADOS_ABERTOS.includes(l.estado)), (l) => (l.c.primeira ? 1 : 0));

    const agrupar = (chave, nomes) => {
      const lista = nomes.map((n) => {
        const g = vendas.filter((l) => l[chave] === n);
        const r = soma(g, (l) => l.c.receita), lu = soma(g, (l) => l.c.lucro);
        return { nome: n, pedidos: soma(g, (l) => (l.c.primeira ? 1 : 0)), receita: r, lucro: lu, margem: r ? lu / r : 0, pct: receita ? r / receita : 0 };
      });
      return lista;
    };

    const custos = {
      Filamento: S((l) => l.c.cFil), Energia: S((l) => l.c.cEn), 'Desgaste máquina': S((l) => l.c.cDesg),
      'Provisão falhas': S((l) => l.c.cFalhas), 'Mão-de-obra': S((l) => l.c.cMO), Embalagem: S((l) => l.c.cEmb),
      Extras: S((l) => l.c.extras), Comissões: S((l) => l.c.comissoes),
    };

    return {
      receitaCom, receita, ganhos, pecas: S((l) => N(l.qtd)),
      conversao: ganhos + recusados ? ganhos / (ganhos + recusados) : 0,
      recusadoValor: soma(per.filter((l) => l.estado === 'Recusado'), (l) => l.c.propostoCom),
      custo: S((l) => l.c.custo), custos,
      lucro, margem: receita ? lucro / receita : 0, lucroPedido: ganhos ? lucro / ganhos : 0, lucroHora: horas ? lucro / horas : 0,
      lucroKg: filG ? lucro / (filG / 1000) : 0, despOp, lucroLiquido: lucro - despOp,
      recebido, faltaReceber: S((l) => l.c.falta), pctRecebido: receitaCom ? recebido / receitaCom : 0, ivaEntregar: S((l) => l.c.iva),
      investimento, recuperadoPct, lucroMensal, payback, clientesAtivos, emAberto,
      porCanal: agrupar('canal', db.canal.map((c) => c.nome)),
      porCategoria: agrupar('categoria', db.listas.categorias || []),
      porMaterial: agrupar('material', db.material.map((m) => m.nome)),
    };
  }

  function mensal(calc, ano) {
    let acum = 0;
    return Array.from({ length: 12 }, (_, i) => {
      const mes = `${ano}-${String(i + 1).padStart(2, '0')}`;
      const g = calc.filter((l) => l.c.venda && l.c.mes === mes);
      const receita = soma(g, (l) => l.c.receita), lucro = soma(g, (l) => l.c.lucro);
      acum += lucro;
      return {
        mes, receita, custo: soma(g, (l) => l.c.custo), lucro, margem: receita ? lucro / receita : 0,
        pedidos: soma(g, (l) => (l.c.primeira ? 1 : 0)), horas: soma(g, (l) => l.c.horas), placas: soma(g, (l) => l.c.placas),
        filKg: soma(g, (l) => l.c.filConsumido) / 1000, kwh: soma(g, (l) => l.c.kwh), acum,
      };
    });
  }

  function horasAte(calc, data) {
    return soma(calc.filter((l) => l.c.venda && (!data || (l.data && l.data <= data))), (l) => l.c.horasFalhas);
  }

  function manutencao(db, calc) {
    const total = horasAte(calc, null);
    return {
      total,
      tarefas: db.tarefa.map((t) => {
        const datas = db.manutencao.filter((m) => m.tarefa === t.nome && m.data).map((m) => m.data).sort();
        const ultima = datas.length ? datas[datas.length - 1] : null;
        const horasNessa = ultima ? horasAte(calc, ultima) : 0;
        const desde = total - horasNessa;
        const faltam = N(t.intervalo) - desde;
        const estado = desde >= N(t.intervalo) ? 'Fazer agora' : desde >= 0.8 * N(t.intervalo) ? 'Em breve' : 'OK';
        return { ...t, ultima, horasNessa, desde, faltam, estado };
      }),
    };
  }

  function materiais(db, calc, hoje) {
    return db.material.map((m) => {
      const compras = db.compra.filter((c) => c.material === m.nome);
      const comprado = soma(compras, (c) => N(c.pesoBobine) * N(c.bobines));
      const gasto = soma(compras, (c) => N(c.precoTotal));
      const usadas = calc.filter((l) => l.c.venda && l.material === m.nome);
      const consumido = soma(usadas, (l) => l.c.filConsumido);
      const stock = comprado - consumido;
      let alerta = 'OK';
      if (!comprado) alerta = 'Registar compras';
      else if (stock < N(m.stockMin)) alerta = 'Stock baixo';
      return { ...m, comprado, gasto, medio: comprado ? gasto / (comprado / 1000) : null, emUso: eurKg(db, m.nome, hoje), consumido, stock, alerta, linhas: usadas.length };
    });
  }

  function clientes(db, calc) {
    return db.cliente.map((c) => {
      const nome = (x) => String(x || '').trim().replace(/\s+/g, ' ').toLowerCase();
      const g = calc.filter((l) => nome(l.cliente) === nome(c.nome));
      const v = g.filter((l) => l.c.venda);
      const propostas = soma(g, (l) => (l.c.primeira ? 1 : 0));
      const ganhos = soma(v, (l) => (l.c.primeira ? 1 : 0));
      const receita = soma(v, (l) => l.c.receita), lucro = soma(v, (l) => l.c.lucro);
      const datas = v.map((l) => l.data).filter(Boolean).sort();
      return {
        ...c, propostas, ganhos, conversao: propostas ? ganhos / propostas : 0, pecas: soma(v, (l) => N(l.qtd)),
        receita, lucro, margem: receita ? lucro / receita : 0, ultima: datas[datas.length - 1] || '',
        recebido: soma(v, (l) => l.c.recebido), falta: soma(v, (l) => l.c.falta),
      };
    });
  }

  // Orçamento rápido (usa os parâmetros mais recentes)
  function orcamento(db, o) {
    const p = paramsNaData(db.parametro, null) || {};
    const canal = canalDe(db, o.canal);
    const eurkg = eurKg(db, o.material, null);
    const qtd = N(o.qtd);
    const placas = qtd <= 0 ? 0 : Math.ceil(qtd / Math.max(1, N(o.pecasPlaca)));
    const horas = placas * N(o.tempoPlaca);
    const filG = placas * (N(o.pesoPlaca) + N(o.purgaPlaca));
    const cFil = (filG / 1000) * eurkg;
    const cEn = ((horas * N(p.potencia)) / 1000) * N(p.tarifa);
    const cDesg = horas * (depreciacaoH(p) + N(p.manutencaoH));
    const cFalhas = (cFil + cEn + cDesg) * N(p.taxaFalhas);
    const cMO = ((placas * N(o.moPlacaMin) + qtd * N(o.posPecaMin)) / 60) * N(p.valorHora);
    const cEmb = N(o.embalagens) * N(p.custoEmbalagem) + N(o.extras);
    const custo = cFil + cEn + cDesg + cFalhas + cMO + cEmb;
    const margem = vazio(o.margemAlvo) ? N(canal.margem) : N(o.margemAlvo);
    const iva = N(p.iva), com = N(canal.comissao), fixa = N(canal.taxaFixa);
    const precoSem = (c, m) => Math.max(N(p.precoMinimo), (c + fixa) / Math.max(0.05, 1 - m - com));
    const s = precoSem(custo, margem);
    const precoCom = N(p.arredondar) > 0 ? ceilingTo(s * (1 + iva), N(p.arredondar)) : s * (1 + iva);
    const lucroDe = (pc, c) => (pc / (1 + iva)) * (1 - com) - fixa - c;
    const lucro = lucroDe(precoCom, custo);
    // custo variável por placa inclui provisão de falhas e mão-de-obra por placa (como no Excel)
    const cvp = ((N(o.pesoPlaca) + N(o.purgaPlaca)) / 1000 * eurkg + N(o.tempoPlaca) * ((N(p.potencia) / 1000) * N(p.tarifa) + depreciacaoH(p) + N(p.manutencaoH))) * (1 + N(p.taxaFalhas)) + (N(o.moPlacaMin) / 60) * N(p.valorHora);
    const sensibilidade = [0, 0.1, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6].map((m) => {
      const pc = precoSem(custo, m) * (1 + iva);
      const lu = lucroDe(pc, custo);
      return { margem: m, preco: pc, peca: qtd ? pc / qtd : 0, lucro: lu, lucroHora: horas ? lu / horas : 0 };
    });
    const quantidades = [1, 5, 10, 25, 50, 100, 250, 500].map((q) => {
      const pl = Math.ceil(q / Math.max(1, N(o.pecasPlaca)));
      const c = pl * cvp + ((q * N(o.posPecaMin)) / 60) * N(p.valorHora) + N(o.embalagens) * N(p.custoEmbalagem) + N(o.extras);
      const pc = precoSem(c, margem) * (1 + iva);
      return { qtd: q, placas: pl, custo: c, custoPeca: c / q, precoPeca: pc / q, preco: pc, lucro: lucroDe(pc, c) };
    });
    return { eurkg, placas, horas, filG, cFil, cEn, cDesg, cFalhas, cMO, cEmb, custo, custoPeca: qtd ? custo / qtd : 0, margem, comissao: com, taxaFixa: fixa, precoSem: s, precoCom, precoPeca: qtd ? precoCom / qtd : 0, lucro, lucroHora: horas ? lucro / horas : 0, custoVarPlaca: cvp, sensibilidade, quantidades };
  }

  function impressora(db, calc, de, ate, hoje, manut) {
    const v = calc.filter((l) => l.c.venda && noPeriodo(l.data, de, ate));
    const horas = soma(v, (l) => l.c.horas);
    const horasF = soma(v, (l) => l.c.horasFalhas);
    const placas = soma(v, (l) => l.c.placas);
    const falhadas = soma(v, (l) => N(l.placasFalhadas));
    const pecas = soma(v, (l) => N(l.qtd));
    const filCons = soma(v, (l) => l.c.filConsumido);
    const filG = soma(v, (l) => l.c.filG);
    const kwh = soma(v, (l) => l.c.kwh);
    const cEn = soma(v, (l) => l.c.cEn);
    const p = paramsNaData(db.parametro, null) || {};
    const fim = ate < hoje ? ate : hoje;
    const dias = Math.max(1, (new Date(fim) - new Date(de)) / 864e5 + 1);
    const custoManut = soma(db.manutencao, (m) => N(m.custo));
    const depAcum = soma(calc.filter((l) => l.c.venda), (l) => l.c.depreciacao);
    const porMaterial = db.material.map((m) => {
      const g = v.filter((l) => l.material === m.nome);
      return { nome: m.nome, kg: soma(g, (l) => l.c.filConsumido) / 1000, horas: soma(g, (l) => l.c.horas), placas: soma(g, (l) => l.c.placas), custo: soma(g, (l) => l.c.cFil), linhas: g.length };
    });
    return {
      horas, horasF, placas, falhadas, taxaFalhasReal: placas + falhadas ? falhadas / (placas + falhadas) : 0, taxaFalhasParam: N(p.taxaFalhas),
      pecas, mediaPlaca: placas ? horas / placas : 0, mediaPecaMin: pecas ? (horas * 60) / pecas : 0, utilizacao: horasF / (dias * 24),
      filKg: filCons / 1000, filVendidoKg: filG / 1000, throughput: horas ? filG / horas : 0, pesoPeca: pecas ? filG / pecas : 0,
      kwh, cEn, cEnHora: horas ? cEn / horas : 0,
      horasTotal: manut.total, vidaUtil: N(p.vidaUtil), vidaPct: N(p.vidaUtil) ? manut.total / N(p.vidaUtil) : 0,
      depAcum, valorContab: N(p.precoImpressora) - depAcum, custoManut, manutHoraReal: manut.total ? custoManut / manut.total : 0,
      manutHoraParam: N(p.manutencaoH), atraso: manut.tarefas.filter((t) => t.estado === 'Fazer agora').length, porMaterial,
    };
  }

  window.EsmeroCalc = { N, calcularPedidos, dashboard, mensal, manutencao, materiais, clientes, orcamento, impressora, paramsNaData, eurKg, ESTADOS_VENDA };
})();
