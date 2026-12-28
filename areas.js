'use strict';
// ================================================================
// ARF - areas.js  |  v1.13.0  (carregar por ÚLTIMO)
// Separa o sistema em duas áreas, "Notas e Pagamentos" e "Contábil das Lojas",
// e decide quais telas cada cargo vê (quadro "Telas por cargo", em Papéis e Permissões).
// Configuração em Custom.cfg.screens = { cargo: { tela: true|false } } (app_settings, chave "ui"): sem SQL.
// É organização da visualização: o que cada um pode ler ou gravar no banco continua nas permissões e no RLS.
// ================================================================
(function () {
  const PRIV = ['admin', 'desenvolvedor', 'demo'];
  const NOTAS = ['canCreateNote', 'canViewAllNotes', 'canCheckNotes', 'canApprove'];
  const LOJA = ['gerente', 'subgerente'];
  // need: sem uma destas permissões a tela não abre. def: visível por padrão? (sem def = visível)
  const GROUPS = [
    { key: 'geral', label: 'Geral', items: [
      { m: 'pendencias', l: '💬 Pendências' }] },
    { key: 'notas', label: '🧾 Notas e Pagamentos', items: [
      { m: 'notas-fiscais', l: '🧾 Notas Fiscais', need: NOTAS },
      { m: 'conferencia', l: '✔ Conferência', need: ['canCheckNotes', 'canViewAllNotes'] },
      { m: 'pix', l: '🏦 Pix e Pagamentos', need: ['canApprove', 'canViewAllNotes'] },
      { m: 'contas-bancarias', l: '🏛️ Contas Bancárias', need: ['canManageBanks'] },
      { m: 'setores', l: '🏢 Setores', need: ['canManageSectors'] }] },
    { key: 'lojas', label: '🏬 Contábil das Lojas', items: [
      { m: 'projetos', l: '📁 Lojas', def: (has, role) => LOJA.includes(role) || has('canViewReports') || has('canManageStores') },
      { m: 'mapa-lojas', l: '🗺️ Mapa das Lojas', no: LOJA, def: has => has('canViewReports') || has('canManageStores') },
      { m: 'relatorio-mensal', l: '📋 Balancete Mensal', need: ['canViewReports'] },
      { m: 'relatorio-projetos', l: '📈 Rel. de Lojas', need: ['canViewReports'] },
      { m: 'imobilizado', l: '🏭 Imobilizado', need: ['canViewReports'] },
      { m: 'imob-3d', l: '🧊 Imobilizado 3D', need: ['canViewReports'] },
      { m: 'info', l: '📚 Tabelas RPA', def: has => has('canViewReports') }] },
  ];
  const ALL = Object.fromEntries(GROUPS.flatMap(g => g.items.map(i => [i.m, i])));
  const permLabel = k => PERMS.find(p => p[0] === k)?.[1] || k;
  const hasOf = role => p => !!RBAC.rules[role]?.[p];

  const Areas = {
    GROUPS,
    locked: (i, has, role) => !!i.no?.includes(role) || !!i.need && !i.need.some(has),
    allowed(i, has, role) {
      if (this.locked(i, has, role)) return false;
      const c = Custom.cfg?.screens?.[role]?.[i.m];
      return typeof c === 'boolean' ? c : !i.def || !!i.def(has, role);
    },
    // O usuário atual vê esta tela? Telas fora do quadro seguem só as permissões.
    can(m) {
      const i = ALL[m], role = S.user?.role;
      if (!i || !role || PRIV.includes(role)) return true;
      return this.allowed(i, p => RBAC.can(p), role);
    },
    notas() { return this.can('notas-fiscais') || this.can('conferencia'); },

    // Esconde do menu as telas de outras áreas e o título da área que ficar vazia
    apply() {
      document.querySelectorAll('#sidebar .nav-item[data-module]').forEach(el => el.classList.toggle('area-off', !this.can(el.dataset.module)));
      document.querySelector('[data-area="favorites"]')?.classList.toggle('area-off', !this.can('projetos'));
      document.querySelectorAll('#sidebar-nav > [data-area]').forEach(sec => {
        const some = [...sec.querySelectorAll('.nav-item[data-module]')].some(el => !el.classList.contains('hidden') && !el.classList.contains('area-off') && el.style.display !== 'none');
        sec.classList.toggle('area-off', !some);
      });
    },

    // Bloco da área contábil no Início: atalhos para as telas que a pessoa vê
    homeLojas(title) {
      const nav = Custom.cfg?.nav || {};
      const l = GROUPS.find(g => g.key === 'lojas').items.filter(i => !['relatorio-projetos', 'info'].includes(i.m) && this.can(i.m) && !nav[i.m]?.hidden
        && !document.querySelector(`#sidebar .nav-item[data-module="${i.m}"]`)?.classList.contains('hidden'));
      if (!l.length) return '';
      return `${title('🏬 Contábil das Lojas')}<div class="grid grid-cols-2 lg:grid-cols-5 gap-3">${l.map(i => `<button onclick="App.navigate('${i.m}')" class="bg-white rounded-xl border border-slate-200 px-4 py-3 text-left text-sm font-semibold text-slate-700 hover:border-brand-400 hover:bg-slate-50">${i.l.split(' ')[0]} ${esc(nav[i.m]?.label || i.l.slice(i.l.indexOf(' ') + 1))}</button>`).join('')}</div>`;
    },

    // ── Quadro "Telas por cargo" ──
    boardHtml() {
      const roles = RBAC.roles.filter(r => !PRIV.includes(r.key)), edit = ModPapeis._isAdmin();
      const cell = (r, i) => {
        const has = hasOf(r.key), lock = this.locked(i, has, r.key), on = this.allowed(i, has, r.key);
        const tip = !lock ? `${r.label}: ${i.l}` : i.no?.includes(r.key) ? 'Mostra todas as lojas: não disponível para quem é de uma loja' : 'Antes, marque na tabela de permissões: ' + i.need.map(permLabel).join(' ou ');
        return `<td class="text-center" title="${esc(tip)}">${lock ? '<span class="text-slate-300" aria-label="Sem permissão">🔒</span>' : `<input type="checkbox" class="w-4 h-4" aria-label="${esc(tip)}" ${on ? 'checked' : ''} ${edit ? '' : 'disabled'} onchange="Areas.toggle('${esc(r.key)}','${i.m}',this.checked)" />`}</td>`;
      };
      return `<div id="areas-board" class="mt-8"><h2 class="text-lg font-bold text-slate-800">Telas por cargo</h2>
        <p class="text-sm text-slate-500 mt-0.5 mb-4">Escolha quais telas aparecem para cada cargo. O 🔒 indica que falta a permissão na tabela acima. Administrador e Desenvolvedor veem tudo.</p>
        <div class="bg-white rounded-xl border border-slate-200 overflow-hidden"><div class="overflow-x-auto"><table class="brand-table"><thead><tr><th>Tela</th>${roles.map(r => `<th class="text-center normal-case" style="min-width:7rem">${esc(r.label)}</th>`).join('')}</tr></thead><tbody>
        ${GROUPS.map(g => `<tr class="bg-slate-50"><td colspan="${roles.length + 1}" class="text-xs font-bold text-slate-600">${g.label}</td></tr>${g.items.map(i => `<tr><td class="text-sm text-slate-700 whitespace-nowrap">${i.l}</td>${roles.map(r => cell(r, i)).join('')}</tr>`).join('')}`).join('')}
        </tbody></table></div></div></div>`;
    },
    async toggle(role, m, on) {
      if (!ModPapeis._isAdmin()) { UI.toast('Sem permissão', 'error'); return; }
      // uma gravação por vez: cliques rápidos não podem apagar uns aos outros
      this._q = (this._q || Promise.resolve()).then(async () => {
        try {
          await Custom.load(); if (Custom._missing && !S.demoMode) throw new Error('Execute supabase/arf-1.7.sql no Supabase (SQL Editor).');
          const screens = { ...(Custom.cfg.screens || {}) }; screens[role] = { ...(screens[role] || {}), [m]: on };
          await Custom.save({ ...Custom.cfg, screens });
          UI.toast('✅ Tela atualizada', 'success', 1500);
        } catch (e) { UI.toast(e.message, 'error', 7000); }
        this.apply(); this.redraw();
      });
      return this._q;
    },
    redraw() {
      const b = document.getElementById('areas-board'); if (!b) return;
      const x = b.querySelector('.overflow-x-auto').scrollLeft; b.outerHTML = this.boardHtml();
      document.querySelector('#areas-board .overflow-x-auto').scrollLeft = x;
    },
  };
  window.Areas = Areas;

  const _papeis = ModPapeis.render.bind(ModPapeis);
  ModPapeis.render = async function () {
    await _papeis(); if (!RBAC.can('canManageUsers')) return;
    await Custom.load();
    document.querySelector('#main-content > div')?.insertAdjacentHTML('beforeend', Areas.boardHtml());
  };
  const _toggle = ModPapeis.toggle.bind(ModPapeis);
  ModPapeis.toggle = async function (...a) { await _toggle(...a); Areas.redraw(); };   // a permissão muda o que está com 🔒

  const _nav = App.navigate.bind(App);
  App.navigate = async function (m) {
    if (S.user && !Areas.can(m)) {
      UI.toast('Seu cargo não tem acesso a esta tela.', 'warning');
      return S.module && S.module !== m && Areas.can(S.module) && document.querySelector('.nav-item.active') ? undefined : _nav('dashboard');
    }
    return _nav(m);
  };
  const _applyNav = Custom.applyNav.bind(Custom);
  Custom.applyNav = function () { _applyNav(); Areas.apply(); };
  // Por último: pendencias.js ainda mexe no menu (mapa) depois de abrir ou trocar de perfil
  const _boot = App.boot.bind(App);
  App.boot = async function () {
    document.querySelectorAll('.nav-item.active').forEach(el => el.classList.remove('active'));
    await _boot(); Areas.apply();
  };
  const _switch = Demo.switchTo.bind(Demo);
  Demo.switchTo = async function (id) { await _switch(id); Areas.apply(); };
})();
