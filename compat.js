'use strict';
// ================================================================
// ARF - compat.js  |  v1.7.2  (carregar DEPOIS de app.js/info.js e ANTES de extras.js)
// Camada que dá ao app.js 1.2.4 o que o extras.js 1.7.x espera:
//   PERMS · DEFAULT_ROLES · RBAC.roles/_apply/load (papéis no banco, tabela roles)
//   ModPapeis (tela Papéis e Permissões) · Custom + ModPersonalizar (nome, logo, menus)
// Não altera app.js: estende os objetos globais em tempo de carga.
// SQL necessário (modo real): supabase/arf-1.7.sql
// ================================================================

// ── Catálogo de permissões: [chave, rótulo, ajuda] ─────────────────
// (o extras.js acrescenta canCheckNotes, canManageSectors e canCrudUsers antes de canManageUsers)
const PERMS = [
  ['canCreateNote', 'Lançar notas fiscais', 'Cria notas fiscais e RPAs'],
  ['canApprove', 'Aprovar / gerar Pix', 'Aprova notas, gera Pix e concilia pagamentos'],
  ['canViewAllNotes', 'Ver todas as notas', 'Acompanha todas as notas e a conferência (somente leitura)'],
  ['canManageBanks', 'Contas bancárias', 'Cadastra e edita contas bancárias e chaves Pix'],
  ['canManageStores', 'Gerir lojas', 'Cria e edita lojas'],
  ['canViewReports', 'Relatórios', 'Balancete, relatório de lojas e imobilizado'],
  ['canSendPend', 'Enviar pendências', 'Abre e responde pendências internas'],
  ['canManageAssets', 'Gerir imobilizado', 'Cadastra, deprecia e baixa bens'],
  ['canUseCnpj', 'Ferramenta CNPJ', 'Cadastro rápido de CNPJs'],
  ['canDelete', 'Excluir lojas e bens', 'Exclusões definitivas'],
  ['canManageUsers', 'Usuários, papéis e personalização', 'Somente Administrador e Desenvolvedor'],
];

// Papéis padrão (o primeiro TEM que ser o admin: o extras.js usa DEFAULT_ROLES[0])
const DEFAULT_ROLES = (() => {
  const P = (...keys) => Object.fromEntries(keys.map(k => [k, true]));
  return [
    { id: 'admin', key: 'admin', label: 'Administrador', description: 'Acesso total.', is_system: true, permissions: Object.fromEntries(PERMS.map(p => [p[0], true])) },
    { id: 'tesoureiro', key: 'tesoureiro', label: 'Tesoureiro', description: 'Aprova notas, gera Pix e cuida das contas.', is_system: true,
      permissions: P('canApprove', 'canCreateNote', 'canViewAllNotes', 'canViewReports', 'canManageBanks', 'canManageStores', 'canSendPend', 'canManageAssets') },
    { id: 'contador', key: 'contador', label: 'Contador', description: 'Lança e confere notas, relatórios e imobilizado.', is_system: true,
      permissions: P('canCreateNote', 'canViewAllNotes', 'canViewReports', 'canManageStores', 'canSendPend', 'canManageAssets', 'canUseCnpj') },
    { id: 'dp', key: 'dp', label: 'Depto. Pessoal', description: 'Relatórios e pendências.', is_system: true, permissions: P('canViewReports', 'canSendPend') },
    { id: 'caixa', key: 'caixa', label: 'Caixa', description: 'Lança notas.', is_system: true, permissions: P('canCreateNote') },
  ];
})();

(function () {
  const PRIV = ['admin', 'desenvolvedor'];
  const clone = o => JSON.parse(JSON.stringify(o));
  const isPriv = () => PRIV.includes(S.user?.role) || S.user?.role === 'demo';
  const SQL_HINT = 'Execute supabase/arf-1.7.sql no Supabase (SQL Editor).';
  const missingTable = e => /roles|app_settings|schema cache|does not exist|Could not find|relation/i.test(String(e?.message || e?.cause?.message || e || ''));

  // ═══════════ RBAC: papéis vindos do banco ═══════════
  RBAC.roles = [];
  RBAC._missing = false;
  // Recebe a lista de papéis e reconstrói regras e rótulos (o extras.js embrulha este método)
  RBAC._apply = function (list) {
    const roles = (list || []).filter(r => r && r.key).map(r => ({ ...r, id: r.id || r.key, permissions: { ...(r.permissions || {}) } }));
    this.roles = roles;
    const rules = {};
    roles.forEach(r => { rules[r.key] = { ...r.permissions }; ROLE_LABELS[r.key] = r.label || r.key; });
    rules.demo = Object.fromEntries(PERMS.map(p => [p[0], true]));
    this.rules = rules;
  };
  // Papéis padrão sempre presentes (o banco pode ainda não ter algum deles)
  const mergeDefaults = list => {
    const out = (list || []).map(r => ({ ...r, permissions: { ...(r.permissions || {}) } }));
    DEFAULT_ROLES.forEach(d => { if (!out.some(r => r.key === d.key)) out.push(clone(d)); });
    const order = DEFAULT_ROLES.map(r => r.key);
    return out.sort((a, b) => {
      const ia = order.indexOf(a.key), ib = order.indexOf(b.key);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || String(a.label).localeCompare(String(b.label), 'pt-BR');
    });
  };
  const Roles = {
    async list(real = !S.demoMode) {
      if (!real || !sbClient) {
        const d = DB._data() || DB.init();
        if (!Array.isArray(d.roles) || !d.roles.length) { d.roles = clone(DEFAULT_ROLES); DB._save(d); }
        return d.roles;
      }
      const { data, error } = await sbClient.from('roles').select('*').order('key');
      if (error) throw error;
      return data || [];
    },
    async save(role) {
      if (S.demoMode) {
        const d = DB._data() || DB.init(); d.roles = d.roles || clone(DEFAULT_ROLES);
        const i = d.roles.findIndex(r => r.key === role.key);
        if (i >= 0) d.roles[i] = { ...d.roles[i], ...role }; else d.roles.push({ ...role, id: role.key });
        DB._save(d); return;
      }
      const row = { key: role.key, label: role.label, description: role.description || null, permissions: role.permissions || {} };
      const { error } = await S.sbClient.from('roles').upsert(row, { onConflict: 'key' });
      if (error) throw DB._err(error, 'Salvar papel');
    },
    async remove(key) {
      if (S.demoMode) { const d = DB._data() || DB.init(); d.roles = (d.roles || []).filter(r => r.key !== key); DB._save(d); return; }
      const { error } = await S.sbClient.from('roles').delete().eq('key', key);
      if (error) throw DB._err(error, 'Excluir papel');
    },
  };
  RBAC.load = async function (real) {
    let list = null;
    try { list = await Roles.list(real === undefined ? !S.demoMode : real); this._missing = false; this._error = null; }
    catch (e) { this._error = e; console.warn('[ARF] papéis do banco indisponíveis, usando padrão:', e?.message || e); this._missing = missingTable(e); }
    this._apply(mergeDefaults(list));
  };
  RBAC.can = function (p) {
    const r = S.user?.role; if (PRIV.includes(r) || r === 'demo') return true;
    return !!this.rules[r]?.[p];
  };
  RBAC._apply(DEFAULT_ROLES);

  // O login só aceita papéis conhecidos (ROLE_LABELS): os papéis do banco chegam junto com o perfil.
  // Se a conexão falhar aqui não dá para saber o papel certo: melhor avisar do que abrir o painel errado.
  Auth.preload.push(async () => { await RBAC.load(true); if (isConnError(RBAC._error)) throw RBAC._error; });
  Auth.preload.push(() => { const p = Custom._first || Custom.load(true); Custom._first = null; return p; });

  // ═══════════ PAPÉIS E PERMISSÕES ═══════════
  const ModPapeis = {
    _isAdmin: () => isPriv(),   // o extras.js redefine (admin ou desenvolvedor)
    matrixHtml() {
      const roles = RBAC.roles;
      return `<div class="bg-white rounded-xl border border-slate-200 p-5"><div class="flex items-center justify-between mb-4 flex-wrap gap-2"><h3 class="font-bold text-slate-700 text-sm">Matriz de permissões</h3>
        <button onclick="App.navigate('papeis')" class="text-xs text-brand-700 hover:underline">Editar em Papéis e Permissões →</button></div>
        <div class="overflow-x-auto"><table class="w-full text-xs"><thead><tr><th class="text-left py-2 pr-4 text-slate-500 font-semibold">Permissão</th>${roles.map(r => `<th class="py-2 px-2 text-center text-slate-500 font-semibold">${esc(r.label)}</th>`).join('')}</tr></thead><tbody>
        ${PERMS.map(([k, l]) => `<tr class="border-t border-slate-100"><td class="py-2 pr-4 text-slate-600">${esc(l)}</td>${roles.map(r => `<td class="py-2 px-2 text-center">${(PRIV.includes(r.key) || RBAC.rules[r.key]?.[k]) ? '<span class="text-emerald-600">✔</span>' : '<span class="text-slate-300">–</span>'}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div></div>`;
    },
    async render() {
      if (!RBAC.can('canManageUsers')) return UI.render('<div class="p-6"><div class="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm text-amber-800">Somente Administrador e Desenvolvedor acessam Papéis e Permissões.</div></div>');
      await RBAC.load();
      const edit = this._isAdmin();
      const { data: profiles } = await DB.get('profiles');
      const uses = {}; profiles.forEach(p => { uses[p.role] = (uses[p.role] || 0) + 1; });
      this._uses = uses;
      const roles = RBAC.roles;
      UI.render(`<div class="p-6 fade-in"><div class="flex items-center justify-between mb-5 flex-wrap gap-3"><div><h1 class="text-xl font-bold text-slate-800">Papéis e Permissões</h1>
        <p class="text-sm text-slate-500 mt-0.5">Marque o que cada papel pode fazer. Administrador e Desenvolvedor sempre têm tudo.</p></div>
        ${edit ? '<button onclick="ModPapeis.openForm()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700 shadow-sm">+ Novo papel</button>' : ''}</div>
        ${RBAC._missing && !S.demoMode ? `<div class="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-5 text-sm text-amber-800">⚠️ Tabela de papéis ausente no banco. ${SQL_HINT} Até lá, valem os papéis padrão e as alterações não são salvas.</div>` : ''}
        <div class="bg-white rounded-xl border border-slate-200 overflow-hidden"><div class="overflow-x-auto"><table class="brand-table"><thead><tr><th>Permissão</th>
        ${roles.map(r => `<th class="text-center" style="min-width:7rem"><div class="font-semibold text-slate-700 normal-case">${esc(r.label)}</div><div class="text-[10px] text-slate-400 normal-case font-normal">${uses[r.key] || 0} usuário(s)</div>
          ${edit && !PRIV.includes(r.key) ? `<div class="mt-1 flex justify-center gap-1"><button onclick="ModPapeis.openForm('${esc(r.key)}')" class="text-xs px-1 rounded hover:bg-slate-200" title="Renomear">✏️</button>${!r.is_system ? `<button onclick="ModPapeis.remove('${esc(r.key)}')" class="text-xs px-1 rounded hover:bg-red-100" title="Excluir">🗑️</button>` : ''}</div>` : ''}</th>`).join('')}</tr></thead><tbody>
        ${PERMS.map(([k, l, h]) => `<tr><td><p class="text-sm text-slate-700 font-medium">${esc(l)}</p><p class="text-xs text-slate-400">${esc(h || '')}</p></td>
          ${roles.map(r => {
            const priv = PRIV.includes(r.key), on = priv || !!RBAC.rules[r.key]?.[k], lock = !edit || priv || k === 'canManageUsers';
            return `<td class="text-center"><input type="checkbox" class="w-4 h-4" ${on ? 'checked' : ''} ${lock ? 'disabled' : ''} onchange="ModPapeis.toggle('${esc(r.key)}','${k}',this.checked)" title="${priv ? 'Sempre ativo' : k === 'canManageUsers' ? 'Não pode ser concedida' : ''}"/></td>`;
          }).join('')}</tr>`).join('')}
        </tbody></table></div></div>
        ${edit ? '' : '<p class="text-xs text-slate-400 mt-3">Somente leitura: apenas Administrador e Desenvolvedor alteram papéis.</p>'}</div>`);
    },
    async toggle(key, perm, on) {
      if (!this._isAdmin()) { UI.toast('Sem permissão', 'error'); return; }
      if (PRIV.includes(key) || perm === 'canManageUsers') return;
      const r = RBAC.roles.find(x => x.key === key); if (!r) return;
      const permissions = { ...r.permissions }; if (on) permissions[perm] = true; else delete permissions[perm];
      try { await Roles.save({ ...r, permissions }); }
      catch (e) { UI.toast(missingTable(e) ? SQL_HINT : e.message, 'error', 7000); await this.render(); return; }
      await RBAC.load(); App.refreshNav(); UI.toast('✅ Permissão atualizada', 'success', 1500);
    },
    openForm(key = '') {
      if (!this._isAdmin()) { UI.toast('Sem permissão', 'error'); return; }
      const r = RBAC.roles.find(x => x.key === key) || {};
      UI.openModal({ title: key ? '✏️ Editar papel' : '+ Novo papel', size: 'max-w-md', body: `<div class="space-y-4">
        <div><label class="brand-label" for="rl-label">Nome *</label><input id="rl-label" class="brand-input" maxlength="40" value="${esc(r.label || '')}" placeholder="Ex: Compras" /></div>
        <div><label class="brand-label" for="rl-desc">Descrição</label><input id="rl-desc" class="brand-input" maxlength="200" value="${esc(r.description || '')}" /></div>
        ${key ? `<p class="text-xs text-slate-400">Código interno: <code>${esc(key)}</code></p>` : '<p class="text-xs text-slate-400">Depois de criar, marque as permissões na tabela.</p>'}</div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="ModPapeis.save('${esc(key)}')" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Salvar</button>` });
    },
    async save(key) {
      if (!this._isAdmin()) { UI.toast('Sem permissão', 'error'); return; }
      const label = (document.getElementById('rl-label')?.value || '').trim(), description = (document.getElementById('rl-desc')?.value || '').trim();
      if (label.length < 2) { UI.toast('Informe o nome do papel', 'warning'); return; }
      let role;
      if (key) role = { ...RBAC.roles.find(x => x.key === key), label, description };
      else {
        const slug = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 26) || 'papel';
        let k = slug, i = 2; while (RBAC.roles.some(x => x.key === k) || ['demo'].includes(k)) k = slug + '_' + i++;
        role = { key: k, label, description, is_system: false, permissions: {} };
      }
      if (RBAC.roles.some(x => x.key !== role.key && (x.label || '').toLowerCase() === label.toLowerCase())) { UI.toast('Já existe um papel com esse nome', 'warning'); return; }
      try { await Roles.save(role); } catch (e) { UI.toast(missingTable(e) ? SQL_HINT : e.message, 'error', 7000); return; }
      UI.closeModal(); UI.toast('✅ Papel salvo', 'success'); await this.render();
    },
    remove(key) {
      if (!this._isAdmin()) { UI.toast('Sem permissão', 'error'); return; }
      const r = RBAC.roles.find(x => x.key === key); if (!r || r.is_system) return;
      const n = this._uses?.[key] || 0;
      if (n) { UI.toast(`“${r.label}” tem ${n} usuário(s). Mude o papel deles antes de excluir.`, 'warning', 7000); return; }
      UI.confirm(`Excluir o papel “${r.label}”?`, async () => {
        try { await Roles.remove(key); } catch (e) { UI.toast(e.message, 'error', 7000); return; }
        UI.toast('Papel excluído', 'info'); await this.render();
      }, { danger: true });
    },
  };
  window.ModPapeis = ModPapeis;

  // ═══════════ PERSONALIZAÇÃO (nome, logo, cores e menus) ═══════════
  const CACHE_KEY = 'arf_custom_cache', DEMO_KEY = 'arf_custom_demo';
  const LOCKED = ['personalizacao', 'configuracoes', 'dashboard'];   // nunca ocultáveis
  const Custom = {
    cfg: {},
    _read(k = CACHE_KEY) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch { return {}; } },
    _cache(c, k = CACHE_KEY) { try { localStorage.setItem(k, JSON.stringify(c || {})); } catch { } },
    // real=true: lê do banco (app_settings) mesmo antes do login; senão segue o modo atual
    async load(real = !S.demoMode) {
      if (!real) { this.cfg = this._read(DEMO_KEY); return this.cfg; }
      if (!sbClient) { this.cfg = this._read(); return this.cfg; }
      try {
        const { data, error } = await sbClient.from('app_settings').select('value').eq('key', 'ui').maybeSingle();
        if (error) throw error;
        this.cfg = data?.value || {}; this._missing = false; this._cache(this.cfg);
      } catch (e) { this._missing = missingTable(e); this.cfg = this._read(); }
      return this.cfg;
    },
    async save(cfg) {
      if (S.demoMode) { this.cfg = cfg; this._cache(cfg, DEMO_KEY); return; }
      const { error } = await S.sbClient.from('app_settings').upsert({ key: 'ui', value: cfg }, { onConflict: 'key' });
      if (error) throw DB._err(error, 'Personalização');
      this.cfg = cfg; this._cache(cfg);
    },
    applyBrand() {
      const c = this.cfg || {}, set = (id, v) => { const el = document.getElementById(id); if (el && v) el.textContent = v; };
      if (c.name) { set('brand-login-name', c.name); set('brand-side-name', c.short || c.name); set('brand-top-name', c.short || c.name); try { document.title = c.name; } catch { } }
      if (c.sub) { set('brand-login-sub', c.sub); set('brand-side-sub', c.sub); }
      if (c.logo) { set('brand-login-logo', c.logo); set('brand-side-logo', c.logo); }
      const demo = document.getElementById('demo-wrap'); if (demo) demo.style.display = c.hideDemo ? 'none' : '';
      const sb = document.getElementById('sidebar'); if (sb) sb.style.background = /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '';
      const lg = document.getElementById('brand-login-logo'); if (lg && /^#[0-9a-f]{6}$/i.test(c.color || '')) lg.style.background = c.color;
    },
    applyNav() {
      const nav = (this.cfg || {}).nav || {};
      document.querySelectorAll('#sidebar .nav-item[data-module]').forEach(el => {
        const m = el.dataset.module, span = el.children[1]; if (!span) return;
        if (el.dataset.origLabel === undefined) el.dataset.origLabel = span.textContent;
        const label = nav[m]?.label || el.dataset.origLabel;
        span.textContent = label;
        if (App.MODULE_MAP[m]) App.MODULE_MAP[m].label = label;
        el.style.display = (nav[m]?.hidden && !LOCKED.includes(m)) ? 'none' : '';
      });
      this.applyBrand();
    },
  };
  window.Custom = Custom;

  const ModPersonalizar = {
    _isAdmin: () => isPriv(),   // o extras.js redefine (admin ou desenvolvedor)
    async render() {
      if (!RBAC.can('canManageUsers')) return UI.render('<div class="p-6"><div class="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm text-amber-800">Somente Administrador e Desenvolvedor acessam a Personalização.</div></div>');
      await Custom.load();
      const c = Custom.cfg || {}, nav = c.nav || {}, dis = this._isAdmin() ? '' : 'disabled';
      const items = [...document.querySelectorAll('#sidebar .nav-item[data-module]')].map(el => ({ m: el.dataset.module, orig: el.dataset.origLabel || el.children[1]?.textContent || el.dataset.module, icon: el.children[0]?.textContent || '' }));
      UI.render(`<div class="p-6 fade-in max-w-3xl"><h1 class="text-xl font-bold text-slate-800 mb-1">Personalização</h1><p class="text-sm text-slate-500 mb-5">Nome do sistema, logo, cor do menu e nomes dos itens do menu. Vale para todos os usuários${S.demoMode ? ' (no demo, só neste navegador)' : ''}.</p>
        ${Custom._missing && !S.demoMode ? `<div class="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-5 text-sm text-amber-800">⚠️ Tabela app_settings ausente. ${SQL_HINT}</div>` : ''}
        <div class="space-y-5">
        <div class="bg-white rounded-xl border border-slate-200 p-5"><h3 class="font-bold text-slate-700 text-sm mb-4">🏷️ Identidade</h3><div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div><label class="brand-label" for="cu-name">Nome do sistema</label><input id="cu-name" ${dis} class="brand-input" maxlength="60" value="${esc(c.name || '')}" placeholder="ARF Gestão Contábil" /></div>
          <div><label class="brand-label" for="cu-short">Nome curto (menu)</label><input id="cu-short" ${dis} class="brand-input" maxlength="20" value="${esc(c.short || '')}" placeholder="ARF" /></div>
          <div><label class="brand-label" for="cu-sub">Subtítulo</label><input id="cu-sub" ${dis} class="brand-input" maxlength="80" value="${esc(c.sub || '')}" placeholder="Gestão Contábil" /></div>
          <div><label class="brand-label" for="cu-logo">Logo (até 4 letras ou um emoji)</label><input id="cu-logo" ${dis} class="brand-input" maxlength="4" value="${esc(c.logo || '')}" placeholder="ARF" /></div>
          <div><label class="brand-label" for="cu-color">Cor do menu</label><input id="cu-color" ${dis} type="color" class="brand-input" style="height:2.4rem;padding:.2rem" value="${/^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#0F2D4E'}" /></div>
          <label class="flex items-center gap-2 text-sm text-slate-600 mt-5"><input id="cu-hidedemo" ${dis} type="checkbox" ${c.hideDemo ? 'checked' : ''}/> Esconder o botão “Modo demonstração” no login</label>
        </div></div>
        <div class="bg-white rounded-xl border border-slate-200 p-5"><h3 class="font-bold text-slate-700 text-sm mb-1">📋 Itens do menu</h3><p class="text-xs text-slate-400 mb-4">Renomeie ou oculte itens. Ocultar só tira do menu; as permissões continuam valendo.</p>
          <div class="space-y-2">${items.map(it => `<div class="flex items-center gap-3"><span class="w-6 text-center">${esc(it.icon)}</span>
            <input class="brand-input cu-nav" data-m="${esc(it.m)}" ${dis} maxlength="40" value="${esc(nav[it.m]?.label || '')}" placeholder="${esc(it.orig)}" />
            <label class="flex items-center gap-1 text-xs text-slate-500 whitespace-nowrap"><input type="checkbox" class="cu-hide" data-m="${esc(it.m)}" ${dis} ${LOCKED.includes(it.m) ? 'disabled' : ''} ${nav[it.m]?.hidden ? 'checked' : ''}/> ocultar</label></div>`).join('')}</div></div>
        ${StoreFields.canEdit() ? `<div class="bg-white rounded-xl border border-slate-200 p-5 flex items-center justify-between gap-3 flex-wrap"><div><h3 class="font-bold text-slate-700 text-sm mb-1">🏬 Cadastro de loja</h3><p class="text-xs text-slate-400">Escolha os campos que aparecem, os obrigatórios e o nome de cada um.</p></div><button onclick="StoreFields.open(null)" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">⚙️ Campos</button></div>` : ''}
        ${this._isAdmin() ? `<div class="flex gap-3 flex-wrap"><button onclick="ModPersonalizar.save()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Salvar</button><button onclick="ModPersonalizar.reset()" class="brand-btn border border-red-300 text-red-600 hover:bg-red-50">Restaurar padrão</button></div>` : '<p class="text-xs text-slate-400">Somente leitura.</p>'}
        </div></div>`);
    },
    async save() {
      if (!this._isAdmin()) { UI.toast('Sem permissão', 'error'); return; }
      const g = id => (document.getElementById(id)?.value || '').trim();
      const nav = {};
      document.querySelectorAll('.cu-nav').forEach(i => { const v = i.value.trim(); if (v) (nav[i.dataset.m] = nav[i.dataset.m] || {}).label = v; });
      document.querySelectorAll('.cu-hide').forEach(i => { if (i.checked && !i.disabled) (nav[i.dataset.m] = nav[i.dataset.m] || {}).hidden = true; });
      const color = g('cu-color');
      const cfg = { name: g('cu-name'), short: g('cu-short'), sub: g('cu-sub'), logo: g('cu-logo'), color: color.toLowerCase() === '#0f2d4e' ? '' : color, hideDemo: !!document.getElementById('cu-hidedemo')?.checked, nav };
      Object.keys(cfg).forEach(k => { if (cfg[k] === '') delete cfg[k]; });
      if (Custom.cfg?.storeFields) cfg.storeFields = Custom.cfg.storeFields;   // campos do cadastro de loja são salvos em StoreFields (app.js)
      if (Custom.cfg?.screens) cfg.screens = Custom.cfg.screens;               // telas por cargo são salvas em Areas (areas.js)
      try { await Custom.save(cfg); } catch (e) { UI.toast(missingTable(e) ? SQL_HINT : e.message, 'error', 7000); return; }
      Custom.applyNav(); UI.toast('✅ Personalização salva', 'success'); await this.render();
    },
    reset() {
      if (!this._isAdmin()) { UI.toast('Sem permissão', 'error'); return; }
      UI.confirm('Voltar nome, logo, cor e menus ao padrão?', async () => {
        try { const keep = {}; ['storeFields', 'screens'].forEach(k => { if (Custom.cfg?.[k]) keep[k] = Custom.cfg[k]; }); await Custom.save(keep); } catch (e) { UI.toast(e.message, 'error'); return; }
        location.reload();
      });
    },
  };
  window.ModPersonalizar = ModPersonalizar;

  // ═══════════ Registro no App ═══════════
  App.MODULE_MAP.papeis = { label: 'Papéis e Permissões', perm: 'canManageUsers', mod: () => ModPapeis.render() };
  App.MODULE_MAP.personalizacao = { label: 'Personalização', perm: 'canManageUsers', mod: () => ModPersonalizar.render() };
  // Reaplica visibilidade do menu (permissões + personalização)
  App.refreshNav = function () {
    document.querySelectorAll('[data-perm]').forEach(el => el.classList.toggle('hidden', !RBAC.can(el.dataset.perm)));
    document.querySelectorAll('[data-perm-any]').forEach(el => el.classList.toggle('hidden', !el.dataset.permAny.split(',').some(p => RBAC.can(p.trim()))));
    Custom.applyNav();
  };
  const _boot = App.boot.bind(App);
  App.boot = async function () {
    if (S.demoMode) { await RBAC.load(); await Custom.load(); }   // no modo real já vieram com o login (Auth.preload)
    // papel do usuário pode ter vindo do banco depois do login (ex.: papel personalizado)
    await _boot();
    App.refreshNav();
  };
  // Marca de versão em "Sobre"
  const _about = App.showAbout.bind(App);
  App.showAbout = function () { _about(); const p = [...document.querySelectorAll('#modal-body p')].find(x => /v1\.2\.4/.test(x.textContent)); if (p) p.textContent = 'v1.7.2 · ITG 2002 Compatível'; };

  // Marca/nome na tela de login antes de entrar (usa o último salvo e depois o do banco)
  Custom.cfg = Custom._read();
  const early = () => { try { Custom.applyBrand(); } catch { } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', early); else early();
  Custom._first = Custom.load(true);   // reaproveitada pela abertura quando já há sessão
  Custom._first.then(early).catch(() => { });

  window.ARF_COMPAT = { version: '1.7.2' };
})();
