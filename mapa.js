// =====================================================
// ARF – Mapa das Lojas  |  mapa.js  |  v1.7.4
// Tela "Mapa das Lojas": mapa do estado do RJ (mapa-rj.svg, editável no Inkscape)
// com as 6 lojas. Carregado depois do extras.js; não altera app.js.
// Para mudar o visual, edite mapa-rj.svg no Inkscape mantendo os ids "loja-<cidade>".
// =====================================================
(function () {
  'use strict';
  if (typeof App === 'undefined' || !App.MODULE_MAP) return;

  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // Cidades com loja. "match" liga as lojas cadastradas no sistema à cidade pelo nome ou código.
  const CIDADES = [
    { id: 'campos', nome: 'Campos dos Goytacazes', regiao: 'Norte Fluminense', match: ['campos'], unidades: [
      { nome: 'Aporte Store · Colégio Adventista Prof. Enoch Cardinot', end: 'Rua Dr. Beda, 112 · Parque Rosário' },
      { nome: 'Aporte Store · perto da Igreja Adventista Central de Campos', end: 'Centro (região da Rua Conselheiro Otaviano)' } ] },
    { id: 'macae', nome: 'Macaé', regiao: 'Norte Fluminense', match: ['macae'], unidades: [
      { nome: 'Aporte Store · Colégio Adventista de Macaé', end: 'Rua do Ipê, 200 · Granja dos Cavaleiros' } ] },
    { id: 'itaborai', nome: 'Itaboraí', regiao: 'Leste Metropolitano', match: ['itaborai'], unidades: [
      { nome: 'Aporte Store · Colégio Adventista de Itaboraí', end: 'Rua Desembargador Ferreira Pinto, 721 · Centro' } ] },
    { id: 'sao-goncalo', nome: 'São Gonçalo', regiao: 'Leste Metropolitano', match: ['sao goncalo'], unidades: [
      { nome: 'Aporte Store · Colégio Adventista de São Gonçalo', end: 'Rua Jornalista Roberto Marinho, 232 · Colubandê' } ] },
    { id: 'niteroi', nome: 'Niterói', regiao: 'Leste Metropolitano', match: ['niteroi'], unidades: [
      { nome: 'Aporte Store · Colégio Adventista de Niterói', end: 'Rua Desembargador Lima Castro, 36 · Fonseca' } ] },
  ];
  CIDADES.forEach(c => { c.lojas = c.unidades.length; });
  const TOTAL = CIDADES.reduce((a, c) => a + c.lojas, 0);

  const cidadeDe = p => {
    const t = norm(`${p.name || ''} ${p.code || ''} ${p.notes || ''}`);
    return CIDADES.find(c => c.match.some(m => norm(p.name).includes(m))) || CIDADES.find(c => c.match.some(m => t.includes(m))) || null;
  };

  let svgCache = null;
  async function loadSvg() {
    if (svgCache) return svgCache;
    const r = await fetch('mapa-rj.svg', { cache: 'no-cache' });
    if (!r.ok) throw new Error('mapa-rj.svg não encontrado (envie o arquivo para a mesma pasta do app.js).');
    const txt = await r.text();
    // só aceita SVG, sem scripts
    const doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg') throw new Error('mapa-rj.svg inválido.');
    svg.querySelectorAll('script,foreignObject').forEach(n => n.remove());
    svg.querySelectorAll('*').forEach(n => [...n.attributes].forEach(a => { if (/^on/i.test(a.name)) n.removeAttribute(a.name); }));
    svg.removeAttribute('width'); svg.removeAttribute('height');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('style', 'width:100%;height:auto;display:block');
    svgCache = new XMLSerializer().serializeToString(svg);
    return svgCache;
  }

  window.ModMapa = {
    sel: null,
    _projects: [], _notes: [],

    async render() {
      const [{ data: projects }, { data: notes }] = await Promise.all([DB.get('projects'), DB.get('notes_fiscal')]);
      this._projects = projects || []; this._notes = notes || [];
      let svg = '';
      try { svg = await loadSvg(); }
      catch (e) { svg = `<div class="p-6 text-sm text-red-600">⚠️ ${esc(e.message)}</div>`; }

      const cards = CIDADES.map(c => `
        <button data-cidade="${c.id}" onclick="ModMapa.select('${c.id}')" class="mapa-cidade w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors">
          <span class="flex-shrink-0 w-7 h-7 rounded-full bg-red-600 text-white text-xs font-bold flex items-center justify-center">${c.lojas}</span>
          <span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-800 truncate">${esc(c.nome)}</span><span class="block text-xs text-slate-400">${esc(c.regiao)}</span></span>
          <span class="text-xs text-slate-400">${c.lojas} loja${c.lojas > 1 ? 's' : ''}</span>
        </button>`).join('');

      UI.render(`<div class="p-6 fade-in">
        <div class="flex items-center justify-between mb-5 flex-wrap gap-3">
          <div><h1 class="text-xl font-bold text-slate-800">Mapa das Lojas</h1><p class="text-sm text-slate-500 mt-0.5">${TOTAL} lojas Aporte Store nos Colégios Adventistas, em ${CIDADES.length} municípios do RJ</p></div>
          <div class="flex gap-2 flex-wrap"><a href="mapa-rj.svg" download="mapa-lojas-rj.svg" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">⬇️ Baixar SVG (Inkscape)</a><button onclick="App.navigate('projetos')" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">📁 Lojas</button></div>
        </div>
        <div class="grid grid-cols-1 xl:grid-cols-3 gap-5">
          <div class="xl:col-span-2 bg-white rounded-xl border border-slate-200 overflow-hidden" id="mapa-box">${svg}</div>
          <div class="space-y-4">
            <div class="bg-white rounded-xl border border-slate-200 p-4"><h2 class="font-bold text-slate-700 text-sm mb-3">Cidades</h2><div class="space-y-2">${cards}</div></div>
            <div class="bg-white rounded-xl border border-slate-200 p-4" id="mapa-detalhe"></div>
          </div>
        </div>
      </div>`);

      const box = document.getElementById('mapa-box');
      if (!document.getElementById('mapa-style')) {
        const st = document.createElement('style'); st.id = 'mapa-style';
        st.textContent = '#mapa-box .loja-pin{cursor:pointer}#mapa-box .loja-pin>path{transition:transform .15s}#mapa-box .loja-pin:hover>path,#mapa-box .loja-pin.sel>path{transform:scale(1.25);fill:#991b1b}#mapa-box .mun-sel{fill:#93c5fd!important}';
        document.head.appendChild(st);
      }
      box?.querySelectorAll('[id^="loja-"]').forEach(g => {
        const id = g.id.replace(/^loja-/, '').replace(/-detalhe$/, '');
        if (!CIDADES.some(c => c.id === id)) return;
        g.classList.add('loja-pin');
        g.addEventListener('click', () => this.select(id));
      });
      this.select(this.sel);
    },

    select(id) {
      this.sel = id || null;
      const box = document.getElementById('mapa-box');
      box?.querySelectorAll('.loja-pin').forEach(g => g.classList.toggle('sel', !!id && g.id.replace(/^loja-/, '').replace(/-detalhe$/, '') === id));
      box?.querySelectorAll('[id^="mun-"]').forEach(p => p.classList.toggle('mun-sel', p.id === `mun-${id}`));
      document.querySelectorAll('.mapa-cidade').forEach(b => {
        const on = b.dataset.cidade === id;
        b.classList.toggle('border-brand-800', on); b.classList.toggle('bg-blue-50', on);
      });
      const det = document.getElementById('mapa-detalhe'); if (!det) return;
      const c = CIDADES.find(x => x.id === id);
      if (!c) {
        const semCidade = this._projects.filter(p => !cidadeDe(p));
        det.innerHTML = `<h2 class="font-bold text-slate-700 text-sm mb-2">Como usar</h2><p class="text-xs text-slate-500">Clique num marcador do mapa ou numa cidade para ver as lojas cadastradas nela, com notas e gastos.</p>${semCidade.length ? `<p class="text-xs text-amber-700 mt-3">Lojas do sistema sem cidade reconhecida: ${semCidade.map(p => esc(p.name)).join(', ')}.</p>` : ''}`;
        return;
      }
      const lista = this._projects.filter(p => cidadeDe(p) === c);
      const rows = lista.map(p => {
        const nc = this._notes.filter(n => n.project_id === p.id).length;
        return `<button onclick="ModProjetos.openDetail('${esc(p.id)}')" class="w-full text-left flex items-center gap-3 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50">
          <span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-800 truncate">${esc(p.name)}</span><span class="block text-xs text-slate-400">${esc(['code', 'status'].filter(k => StoreFields.on(k) && p[k]).map(k => p[k]).join(' · '))}</span></span>
          <span class="text-right text-xs text-slate-500"><span class="block">🧾 ${nc}</span><span class="block font-semibold text-slate-700">${Fmt.money(p.spent || 0)}</span></span></button>`;
      }).join('');
      const aviso = lista.length !== c.lojas ? `<p class="text-xs text-amber-700 mt-3">O mapa conta ${c.lojas} loja${c.lojas > 1 ? 's' : ''} aqui, e o sistema tem ${lista.length} cadastrada${lista.length === 1 ? '' : 's'} com "${esc(c.nome)}" no nome.</p>` : '';
      const unid = c.unidades.map(u => `<div class="px-3 py-2 rounded-lg bg-red-50 border border-red-100"><p class="text-sm font-semibold text-slate-800">📍 ${esc(u.nome)}</p><p class="text-xs text-slate-500">${esc(u.end)}</p></div>`).join('');
      det.innerHTML = `<div class="flex items-center justify-between mb-3"><h2 class="font-bold text-slate-700 text-sm">${esc(c.nome)}</h2><button onclick="ModMapa.select(null)" class="text-xs text-slate-400 hover:text-slate-600">limpar</button></div>
        <div class="space-y-2 mb-4">${unid}</div>
        <p class="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Cadastradas no sistema</p>
        <div class="space-y-2">${rows || '<p class="text-xs text-slate-400">Nenhuma loja do sistema com esta cidade no nome.</p>'}</div>${aviso}`;
    },
  };

  App.MODULE_MAP['mapa-lojas'] = { label: 'Mapa das Lojas', mod: () => ModMapa.render() };

  // Item no menu, logo abaixo de "Lojas"
  const lojasNav = document.querySelector('#sidebar .nav-item[data-module="projetos"]');
  if (lojasNav && !document.querySelector('#sidebar .nav-item[data-module="mapa-lojas"]')) {
    lojasNav.insertAdjacentHTML('afterend', `<a href="#" class="nav-item flex items-center gap-2 px-3 py-2 text-sm text-brand-100 rounded-lg" data-module="mapa-lojas" onclick="App.navigate('mapa-lojas');return false;"><span>🗺️</span><span>Mapa das Lojas</span></a>`);
  }

  // Botão "Ver no mapa" na tela Lojas
  const _prjRender = ModProjetos.render.bind(ModProjetos);
  ModProjetos.render = async function () {
    await _prjRender();
    if (S.module !== 'projetos') return;
    const h = document.querySelector('#main-content h1');
    const bar = h?.parentElement?.parentElement;
    if (bar && !bar.querySelector('[data-mapa-btn]')) {
      bar.insertAdjacentHTML('beforeend', `<button data-mapa-btn onclick="App.navigate('mapa-lojas')" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">🗺️ Ver no mapa</button>`);
    }
  };

  window.ARF_MAPA = { version: '1.7.4' };
})();
