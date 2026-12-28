// =====================================================
// ARF – Mapa das Lojas  |  mapa.js  |  v1.10.3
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

  // ── Animações e efeitos (só CSS; respeita "reduzir movimento" do sistema) ──
  function injectStyle() {
    document.getElementById('mapa-style')?.remove();
    if (document.getElementById('mapa-style-2')) return;
    const st = document.createElement('style'); st.id = 'mapa-style-2';
    st.textContent = `
@keyframes mpUp{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes mpDrop{0%{opacity:0;transform:translateY(-46px)}55%{opacity:1;transform:translateY(3px)}75%{transform:translateY(-4px)}100%{opacity:1;transform:none}}
@keyframes mpPulse{0%{transform:scale(.35);opacity:.55}100%{transform:scale(2.6);opacity:0}}
@keyframes mpDraw{from{stroke-dashoffset:var(--len)}to{stroke-dashoffset:0}}
@keyframes mpFill{from{fill-opacity:0}to{fill-opacity:1}}
@keyframes mpFade{from{opacity:0}to{opacity:1}}
.mp-in{animation:mpUp .55s cubic-bezier(.2,.8,.2,1) both;animation-delay:var(--d,0ms)}
#mapa-box{position:relative}
#mapa-box svg path{vector-effect:non-scaling-stroke}
#mapa-box #camada-municipios{animation:mpFade .6s ease-out both}
#mapa-box #camada-municipios path{transition:fill .2s}
#mapa-box #camada-municipios path:hover{fill:#eef2f7}
#mapa-box #contorno-estado{stroke-dasharray:var(--len,0);animation:mpDraw 1.8s cubic-bezier(.4,0,.2,1) both}
#mapa-box #camada-cidades-lojas path{animation:mpFill .9s ease-out .5s both;transition:fill .25s}
#mapa-box #camada-cidades-lojas path.mun-hot{fill:#93c5fd}
#mapa-box #camada-cidades-lojas path.mun-sel{fill:#60a5fa}
#mapa-box #camada-referencias,#mapa-box #legenda{animation:mpFade 1s ease-out .9s both}
#mapa-box #camada-detalhe,#mapa-box #area-detalhe,#mapa-box svg>line{transition:opacity .45s;animation:mpFade .8s ease-out .4s both}
#mapa-box #camada-referencias,#mapa-box #legenda{transition:opacity .4s}
#mapa-box.mp-zoomed #camada-detalhe,#mapa-box.mp-zoomed #area-detalhe,#mapa-box.mp-zoomed svg>line,#mapa-box.mp-zoomed #legenda,#mapa-box.mp-zoomed #camada-referencias{opacity:0!important;pointer-events:none}
#mapa-box .pin-label-z{opacity:0;transition:opacity .35s}
#mapa-box.mp-zoomed .pin-label-z{opacity:1}
#mapa-box .loja-pin{cursor:pointer}
#mapa-box .pin-inner{transform-origin:0 0}
#mapa-box .pin-drop{animation:mpDrop .75s cubic-bezier(.2,.8,.2,1) both;animation-delay:var(--d,0ms)}
#mapa-box .pin-body{transform-origin:0 0;transition:transform .3s cubic-bezier(.34,1.56,.64,1),filter .3s}
#mapa-box .pin-body>path{transition:fill .2s}
#mapa-box .loja-pin:hover .pin-body,#mapa-box .loja-pin.hot .pin-body{transform:translateY(-5px) scale(1.28);filter:drop-shadow(0 6px 5px rgba(15,23,42,.35))}
#mapa-box .loja-pin.sel .pin-body{transform:translateY(-3px) scale(1.35);filter:drop-shadow(0 6px 5px rgba(15,23,42,.35))}
#mapa-box .loja-pin:hover .pin-body>path,#mapa-box .loja-pin.hot .pin-body>path,#mapa-box .loja-pin.sel .pin-body>path{fill:#991b1b}
#mapa-box .pin-label{transition:fill .2s}
#mapa-box .loja-pin:hover .pin-label,#mapa-box .loja-pin.hot .pin-label,#mapa-box .loja-pin.sel .pin-label{fill:#b91c1c}
#mapa-box .pin-pulse{fill:#ef4444;transform-origin:0 0;animation:mpPulse 2.2s ease-out infinite;pointer-events:none}
#mapa-box .loja-pin.sel .pin-pulse{animation-duration:1.2s;fill:#dc2626}
.mp-tip{position:absolute;left:0;top:0;z-index:5;pointer-events:none;max-width:270px;background:rgba(15,23,42,.94);color:#fff;border-radius:12px;padding:10px 12px;box-shadow:0 12px 30px rgba(15,23,42,.25);opacity:0;transform:translateY(6px) scale(.96);transition:opacity .16s,transform .16s;backdrop-filter:blur(4px)}
.mp-tip.on{opacity:1;transform:none}
.mp-tip-t{font-weight:700;font-size:13px;margin-bottom:4px}.mp-tip-t span{font-weight:600;font-size:11px;background:#dc2626;border-radius:999px;padding:1px 7px;margin-left:4px}
.mp-tip-u{font-size:12px;color:#e2e8f0;line-height:1.35;margin-top:2px}.mp-tip-h{font-size:10.5px;color:#94a3b8;margin-top:6px}
.mp-reset{position:absolute;right:12px;top:12px;z-index:4;background:#fff;border:1px solid #cbd5e1;color:#1e3a8a;font-size:12px;font-weight:600;border-radius:999px;padding:6px 12px;box-shadow:0 4px 12px rgba(15,23,42,.12);opacity:0;transform:translateY(-8px);pointer-events:none;transition:opacity .25s,transform .25s,background .2s}
.mp-reset:hover{background:#eff6ff}
#mapa-box.mp-zoomed .mp-reset{opacity:1;transform:none;pointer-events:auto}
.mapa-cidade{transition:transform .22s cubic-bezier(.2,.8,.2,1),box-shadow .22s,background-color .22s,border-color .22s}
.mapa-cidade:hover,.mapa-cidade.hot{transform:translateX(5px);box-shadow:0 6px 16px rgba(15,23,42,.08);background:#f8fafc}
.mapa-cidade.on{border-color:#1e3a8a;background:#eff6ff;box-shadow:inset 3px 0 0 #1e3a8a}
.mapa-cidade .mp-badge{transition:transform .3s cubic-bezier(.34,1.56,.64,1),box-shadow .3s}
.mapa-cidade:hover .mp-badge,.mapa-cidade.hot .mp-badge,.mapa-cidade.on .mp-badge{transform:scale(1.18) rotate(-8deg);box-shadow:0 0 0 4px rgba(220,38,38,.15)}
.mp-row{transition:transform .2s,box-shadow .2s,background-color .2s}
.mp-row:hover{transform:translateY(-2px);box-shadow:0 6px 14px rgba(15,23,42,.08)}
@media (prefers-reduced-motion:reduce){#mapa-box *,.mp-in,.mapa-cidade,.mp-row,.mp-tip,.mp-reset{animation:none!important;transition:none!important}}
`;
    document.head.appendChild(st);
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

      const cards = CIDADES.map((c, i) => `
        <button data-cidade="${c.id}" onclick="ModMapa.select('${c.id}')" style="--d:${i * 70 + 150}ms" class="mapa-cidade mp-in w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-lg border border-slate-200">
          <span class="mp-badge flex-shrink-0 w-7 h-7 rounded-full bg-red-600 text-white text-xs font-bold flex items-center justify-center">${c.lojas}</span>
          <span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-800 truncate">${esc(c.nome)}</span><span class="block text-xs text-slate-400">${esc(c.regiao)}</span></span>
          <span class="text-xs text-slate-400">${c.lojas} loja${c.lojas > 1 ? 's' : ''}</span>
        </button>`).join('');

      UI.render(`<div class="p-6 fade-in">
        <div class="flex items-center justify-between mb-5 flex-wrap gap-3">
          <div><h1 class="text-xl font-bold text-slate-800">Mapa das Lojas</h1><p class="text-sm text-slate-500 mt-0.5">${TOTAL} lojas Aporte Store nos Colégios Adventistas, em ${CIDADES.length} municípios do RJ</p></div>
          <div class="flex gap-2 flex-wrap"><a href="mapa-rj.svg" download="mapa-lojas-rj.svg" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">⬇️ Baixar SVG (Inkscape)</a><button onclick="App.navigate('projetos')" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">📁 Lojas</button></div>
        </div>
        <div class="grid grid-cols-1 xl:grid-cols-3 gap-5">
          <div class="xl:col-span-2 bg-white rounded-xl border border-slate-200 overflow-hidden mp-in" style="--d:0ms" id="mapa-box">${svg}<div class="mp-tip" id="mapa-tip"></div><button type="button" class="mp-reset" id="mapa-reset" onclick="ModMapa.select(null)">⤢ Ver o estado inteiro</button></div>
          <div class="space-y-4">
            <div class="bg-white rounded-xl border border-slate-200 p-4"><h2 class="font-bold text-slate-700 text-sm mb-3">Cidades</h2><div class="space-y-2">${cards}</div></div>
            <div class="bg-white rounded-xl border border-slate-200 p-4" id="mapa-detalhe"></div>
          </div>
        </div>
      </div>`);

      const box = document.getElementById('mapa-box');
      injectStyle();
      const svgEl = box?.querySelector('svg');
      if (svgEl) {
        this._vb0 = (svgEl.getAttribute('viewBox') || '0 0 1000 771').split(/[\s,]+/).map(Number);
        this._vb = this._vb0.slice(); this._z = 1;
        const outline = svgEl.querySelector('#contorno-estado');
        if (outline && outline.getTotalLength) outline.style.setProperty('--len', Math.ceil(outline.getTotalLength()));
        const tip = document.getElementById('mapa-tip');
        let n = 0;
        svgEl.querySelectorAll('[id^="loja-"]').forEach(g => {
          const id = g.id.replace(/^loja-/, '').replace(/-detalhe$/, '');
          const c = CIDADES.find(x => x.id === id); if (!c) return;
          g.classList.add('loja-pin'); g.dataset.cidade = id;
          // estrutura: pin-inner (contra-escala no zoom) > pulso + pin-drop (entrada) > pin-body (passagem do mouse) + rótulo
          const NS = 'http://www.w3.org/2000/svg';
          const kids = [...g.childNodes];
          const inner = document.createElementNS(NS, 'g'); inner.setAttribute('class', 'pin-inner');
          const pulse = document.createElementNS(NS, 'circle'); pulse.setAttribute('class', 'pin-pulse'); pulse.setAttribute('r', '9'); pulse.style.animationDelay = `${(n % 5) * 400}ms`;
          const drop = document.createElementNS(NS, 'g'); drop.setAttribute('class', 'pin-drop'); drop.style.setProperty('--d', `${700 + n * 110}ms`);
          const body = document.createElementNS(NS, 'g'); body.setAttribute('class', 'pin-body');
          const texts = kids.filter(k => k.nodeName === 'text');
          kids.forEach(k => {
            if (k.nodeName === 'title') k.remove();
            else if (k.nodeName === 'text' && k === texts[texts.length - 1] && texts.length > 1) {
              k.setAttribute('class', 'pin-label');
              if (!k.textContent.trim()) { k.textContent = c.nome; k.setAttribute('x', '14'); k.setAttribute('y', '-6'); k.setAttribute('text-anchor', 'start'); k.setAttribute('class', 'pin-label pin-label-z'); }
              drop.appendChild(k);
            }
            else if (k.nodeType === 1) body.appendChild(k);
          });
          drop.insertBefore(body, drop.firstChild);
          inner.appendChild(pulse); inner.appendChild(drop); g.appendChild(inner);
          n++;
          g.addEventListener('click', ev => { ev.stopPropagation(); this.select(id); });
          g.addEventListener('mouseenter', () => { this.hot(id, true); this.showTip(c, tip); });
          g.addEventListener('mousemove', ev => this.moveTip(ev, tip));
          g.addEventListener('mouseleave', () => { this.hot(id, false); tip?.classList.remove('on'); });
        });
        // passar o mouse no município com loja também acende a cidade
        svgEl.querySelectorAll('[id^="mun-"]').forEach(p => {
          const id = p.id.replace(/^mun-/, ''); const c = CIDADES.find(x => x.id === id); if (!c) return;
          p.style.cursor = 'pointer';
          p.addEventListener('click', ev => { ev.stopPropagation(); this.select(id); });
          p.addEventListener('mouseenter', () => { this.hot(id, true); this.showTip(c, tip); });
          p.addEventListener('mousemove', ev => this.moveTip(ev, tip));
          p.addEventListener('mouseleave', () => { this.hot(id, false); tip?.classList.remove('on'); });
        });
      }
      document.querySelectorAll('.mapa-cidade').forEach(b => {
        b.addEventListener('mouseenter', () => this.hot(b.dataset.cidade, true));
        b.addEventListener('mouseleave', () => this.hot(b.dataset.cidade, false));
      });
      const s0 = this.sel; this.sel = undefined; this.select(s0);
    },

    hot(id, on) {
      const box = document.getElementById('mapa-box');
      box?.querySelectorAll(`.loja-pin[data-cidade="${id}"]`).forEach(g => g.classList.toggle('hot', on));
      box?.querySelector(`#mun-${id}`)?.classList.toggle('mun-hot', on);
      document.querySelector(`.mapa-cidade[data-cidade="${id}"]`)?.classList.toggle('hot', on);
    },

    showTip(c, tip) {
      if (!tip) return;
      tip.innerHTML = `<p class="mp-tip-t">${esc(c.nome)} <span>${c.lojas} loja${c.lojas > 1 ? 's' : ''}</span></p>${c.unidades.map(u => `<p class="mp-tip-u">📍 ${esc(u.nome.replace(/^Aporte Store · /, ''))}</p>`).join('')}<p class="mp-tip-h">Clique para ver os detalhes</p>`;
      tip.classList.add('on');
    },

    moveTip(ev, tip) {
      const box = document.getElementById('mapa-box'); if (!box || !tip) return;
      const r = box.getBoundingClientRect();
      let x = ev.clientX - r.left + 16, y = ev.clientY - r.top + 16;
      if (x + tip.offsetWidth > r.width - 8) x = ev.clientX - r.left - tip.offsetWidth - 16;
      if (y + tip.offsetHeight > r.height - 8) y = ev.clientY - r.top - tip.offsetHeight - 16;
      tip.style.left = `${Math.max(8, x)}px`; tip.style.top = `${Math.max(8, y)}px`;
    },

    // aproxima o mapa na cidade escolhida (animação do viewBox)
    zoomTo(id) {
      const box = document.getElementById('mapa-box'); const svg = box?.querySelector('svg'); if (!svg || !this._vb0) return;
      const [X0, Y0, W0, H0] = this._vb0; let to = this._vb0.slice();
      const mun = id && svg.querySelector(`#mun-${id}`);
      if (mun && mun.getBBox) {
        const bb = mun.getBBox(); const ratio = W0 / H0;
        let w = Math.max(bb.width * 1.9, bb.height * 1.9 * ratio, 260); w = Math.min(w, W0); const h = w / ratio;
        let x = bb.x + bb.width / 2 - w / 2, y = bb.y + bb.height / 2 - h / 2;
        x = Math.min(Math.max(x, X0), X0 + W0 - w); y = Math.min(Math.max(y, Y0), Y0 + H0 - h);
        to = [x, y, w, h];
      }
      const from = this._vb.slice(); const t0 = performance.now();
      const dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 750;
      const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      box.classList.toggle('mp-zoomed', !!(mun));
      cancelAnimationFrame(this._raf);
      const step = now => {
        const t = dur ? Math.min(1, (now - t0) / dur) : 1; const e = ease(t);
        const vb = from.map((v, i) => v + (to[i] - v) * e); this._vb = vb;
        svg.setAttribute('viewBox', vb.map(v => v.toFixed(2)).join(' '));
        const z = W0 / vb[2]; this._z = z;
        svg.querySelectorAll('.pin-inner').forEach(g => { g.style.transform = `scale(${(1 / Math.pow(z, .85)).toFixed(4)})`; });
        if (t < 1) this._raf = requestAnimationFrame(step);
      };
      this._raf = requestAnimationFrame(step);
    },

    select(id) {
      const changed = (id || null) !== this.sel;
      this.sel = id || null;
      const box = document.getElementById('mapa-box');
      if (changed || !id) this.zoomTo(this.sel);
      box?.querySelectorAll('.loja-pin').forEach(g => g.classList.toggle('sel', !!id && g.id.replace(/^loja-/, '').replace(/-detalhe$/, '') === id));
      box?.querySelectorAll('[id^="mun-"]').forEach(p => p.classList.toggle('mun-sel', p.id === `mun-${id}`));
      document.querySelectorAll('.mapa-cidade').forEach(b => {
        const on = b.dataset.cidade === id;
        b.classList.toggle('on', on);
      });
      const det = document.getElementById('mapa-detalhe'); if (!det) return;
      const c = CIDADES.find(x => x.id === id);
      if (!c) {
        const semCidade = this._projects.filter(p => !cidadeDe(p));
        det.innerHTML = `<h2 class="mp-in font-bold text-slate-700 text-sm mb-2">Como usar</h2><p class="mp-in text-xs text-slate-500" style="--d:80ms">Passe o mouse num marcador para ver as lojas. Clique num marcador, no município ou numa cidade da lista para aproximar o mapa e ver as lojas cadastradas, com notas e gastos.</p>${semCidade.length ? `<p class="text-xs text-amber-700 mt-3">Lojas do sistema sem cidade reconhecida: ${semCidade.map(p => esc(p.name)).join(', ')}.</p>` : ''}`;
        return;
      }
      const lista = this._projects.filter(p => cidadeDe(p) === c);
      const rows = lista.map((p, i) => {
        const nc = this._notes.filter(n => n.project_id === p.id).length;
        return `<button onclick="ModProjetos.openDetail('${esc(p.id)}')" style="--d:${220 + i * 70}ms" class="mp-row mp-in w-full text-left flex items-center gap-3 px-3 py-2 rounded-lg border border-slate-200">
          <span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-800 truncate">${esc(p.name)}</span><span class="block text-xs text-slate-400">${esc(['code', 'status'].filter(k => StoreFields.on(k) && p[k]).map(k => p[k]).join(' · '))}</span></span>
          <span class="text-right text-xs text-slate-500"><span class="block">🧾 ${nc}</span>${StoreFields.on('spent') ? `<span class="block font-semibold text-slate-700">${Fmt.money(p.spent || 0)}</span>` : ''}</span></button>`;
      }).join('');
      const aviso = lista.length !== c.lojas ? `<p class="text-xs text-amber-700 mt-3">O mapa conta ${c.lojas} loja${c.lojas > 1 ? 's' : ''} aqui, e o sistema tem ${lista.length} cadastrada${lista.length === 1 ? '' : 's'} com "${esc(c.nome)}" no nome.</p>` : '';
      const unid = c.unidades.map((u, i) => `<div style="--d:${60 + i * 70}ms" class="mp-row mp-in px-3 py-2 rounded-lg bg-red-50 border border-red-100"><p class="text-sm font-semibold text-slate-800">📍 ${esc(u.nome)}</p><p class="text-xs text-slate-500">${esc(u.end)}</p></div>`).join('');
      det.innerHTML = `<div class="mp-in flex items-center justify-between mb-3"><h2 class="font-bold text-slate-700 text-sm">${esc(c.nome)}</h2><button onclick="ModMapa.select(null)" class="text-xs text-slate-400 hover:text-slate-600">limpar</button></div>
        <div class="space-y-2 mb-4">${unid}</div>
        <p class="mp-in text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2" style="--d:180ms">Cadastradas no sistema</p>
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
      if (Areas.can('mapa-lojas')) bar.insertAdjacentHTML('beforeend', `<button data-mapa-btn onclick="App.navigate('mapa-lojas')" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">🗺️ Ver no mapa</button>`);
    }
  };

  window.ARF_MAPA = { version: '1.10.3' };
})();
