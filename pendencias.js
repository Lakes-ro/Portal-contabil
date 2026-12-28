'use strict';
// ================================================================
// ARF - pendencias.js  |  v1.12.0  (carregar DEPOIS de app.js e extras.js)
// Pendências completas: valor, conta/subconta, departamento, área, previsão de encerramento,
// imagens e arquivos (câmera, Ctrl+V, arrastar) com zoom, filtros por mês, acumuladas,
// relatório para imprimir/PDF, nomes de contas/departamentos, anotações do mês e
// importação do backup do antigo "Sistema de Pendências Contábeis".
// Não altera app.js: estende ModPendencias em tempo de carga.
// Destino (target): "loja" (gerentes dela), "contabilidade" ou "pessoal". Quem recebe comenta e resolve; quem abriu edita.
// Usuário de loja (gerente, ou ligado a loja em profile_stores) só enxerga a própria loja; no modo real quem garante é o RLS.
// SQL necessário (modo real): supabase/arf-1.10-pendencias.sql e supabase/arf-1.10.1-pend-lojas.sql
// ================================================================
(function () {
  const VERSION = '1.12.0';
  const SQL_FILE = 'supabase/arf-1.10-pendencias.sql';
  const AREAS = ['Ativo', 'Passivo', 'DRE', 'Fiscal', 'Societário'];
  const OPEN = ['aberta', 'em_analise'];
  const PRIO = { urgente: 0, alta: 1, normal: 2, baixa: 3 };
  const BTN2 = 'brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50';
  const BTN1 = 'brand-btn bg-brand-800 text-white hover:bg-brand-700';

  const $ = id => document.getElementById(id);
  const val = id => ($(id)?.value || '').trim();
  const ym = d => String(d || '').slice(0, 7);
  const nowYm = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  const curYm = () => S.period || nowYm();
  const isPriv = () => ['admin', 'desenvolvedor', 'demo'].includes(S.user?.role);
  const canEdit = p => isPriv() || p.sender_id === S.user.id;
  const hasAmount = p => p.amount !== null && p.amount !== undefined && p.amount !== '';
  const sum = list => list.reduce((a, p) => a + (Number(p.amount) || 0), 0);
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

  // ── Valor: aceita "1.234,56" e também contas, ex.: "1200 + 350,50" ──
  const toNum = s => {
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    return /^\d*\.?\d+$|^\d+\.$/.test(s) ? Number(s) : NaN;
  };
  // Devolve null (vazio), número com 2 casas ou NaN (inválido). Sem eval.
  function parseMoney(str) {
    const src = String(str || '').replace(/R\$|\s/g, '').replace(/[x×]/gi, '*').replace(/÷/g, '/');
    if (!src) return null;
    const tk = src.match(/[\d.,]+|[-+*/()]/g) || [];
    if (tk.join('') !== src) return NaN;
    let i = 0;
    const atom = () => {
      const t = tk[i++];
      if (t === '-') return -atom();
      if (t === '(') { const v = expr(); return tk[i++] === ')' ? v : NaN; }
      return t && /^[\d.,]+$/.test(t) ? toNum(t) : NaN;
    };
    const term = () => { let v = atom(); while (tk[i] === '*' || tk[i] === '/') { const o = tk[i++], b = atom(); v = o === '*' ? v * b : v / b; } return v; };
    const expr = () => { let v = term(); while (tk[i] === '+' || tk[i] === '-') { const o = tk[i++], b = term(); v = o === '+' ? v + b : v - b; } return v; };
    const v = expr();
    return i === tk.length && Number.isFinite(v) ? round2(v) : NaN;
  }

  // ── Mês de encerramento e situação da pendência em um mês ──────
  const closedYm = p => OPEN.includes(p.status) ? '' : (ym(p.closed_period) || ym(p.updated_at) || ym(p.accounting_period));
  const openIn = (p, m) => ym(p.accounting_period) <= m && (OPEN.includes(p.status) || closedYm(p) > m);
  const FILTERS = {
    ativas:     { l: 'Visão do mês',  f: (p, m) => openIn(p, m) || closedYm(p) === m },
    mes:        { l: '📅 Do mês',     f: (p, m) => ym(p.accounting_period) === m },
    acumuladas: { l: '🔴 Acumuladas', f: (p, m) => ym(p.accounting_period) < m && openIn(p, m) },
    encerradas: { l: '🟢 Encerradas', f: (p, m) => closedYm(p) === m },
    todas:      { l: '📁 Histórico',  f: () => true },
  };
  const SORTS = {
    prioridade: ['Prioridade', (a, b) => (PRIO[a.priority] ?? 9) - (PRIO[b.priority] ?? 9)],
    valor:      ['Maior valor', (a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0)],
    abertura:   ['Mais antigas', (a, b) => ym(a.accounting_period).localeCompare(ym(b.accounting_period))],
    previsao:   ['Previsão de encerramento', (a, b) => (ym(a.due_period) || '9999').localeCompare(ym(b.due_period) || '9999')],
    titulo:     ['Título (A–Z)', (a, b) => (a.subject || '').localeCompare(b.subject || '', 'pt-BR')],
    area:       ['Área', (a, b) => (a.area || 'zz').localeCompare(b.area || 'zz', 'pt-BR')],
  };

  // ── O banco já tem as colunas novas? ───────────────────────────
  const Schema = {
    ok: false,
    async ready() {
      if (S.demoMode) return true;
      if (this.ok) return true;
      const { error } = await S.sbClient.from('internal_pendencies').select('amount,target').limit(1);
      if (!error) this.ok = true;
      else if (!/amount|target|schema cache|does not exist|42703|PGRST/i.test(`${error.code} ${error.message}`)) throw DB._err(error, 'Pendências');
      return this.ok;
    },
    msg: `Execute ${SQL_FILE} e supabase/arf-1.10.1-pend-lojas.sql no Supabase para usar valor, conta, área, previsão e imagens.`,
  };

  // ── Nomes de contas e departamentos (compartilhados) ───────────
  const Codes = {
    list: [],
    async load() { try { this.list = (await DB.get('pendency_codes')).data; } catch (e) { console.warn('[ARF] pendency_codes', e.message); this.list = []; } },
    label(kind, code) {
      const c = String(code || '').trim(); if (!c) return '';
      return this.list.find(x => x.kind === kind && x.code.toLowerCase() === c.toLowerCase())?.label || c;
    },
    conta(c) { const l = this.label('conta', c); return l && l !== String(c).trim() ? `${l} (${String(c).trim()})` : l; },
    dept(d) { return this.label('departamento', d); },
  };

  // ═══════════ GERENTES E LOJAS ═══════════
  // Tabela profile_stores (usuário × loja), preenchida no cadastro do usuário.
  const GER = 'gerente', PRIVS = ['admin', 'desenvolvedor', 'demo'], ACC = ['contador', 'controller', 'gerente_contabilidade'];
  const cont = () => ({ ...(DEFAULT_ROLES.find(x => x.key === 'contador')?.permissions || {}) });
  [[GER, 'Gerente de Loja', 'Vê só a sua loja. Abre pendência para a contabilidade e resolve as que recebe.', { canSendPend: true }],
    ['controller', 'Controller', 'Contabilidade: mesmas permissões do contador.', cont()],
    ['gerente_contabilidade', 'Gerente da Contabilidade', 'Contabilidade: mesmas permissões do contador.', cont()]].forEach(([key, label, description, permissions]) => {
    const role = { id: 'role-' + key, key, label, description, is_system: true, permissions };
    if (!DEFAULT_ROLES.some(x => x.key === key)) DEFAULT_ROLES.push(role);
    if (!RBAC.roles.some(x => x.key === key)) RBAC._apply([...RBAC.roles, { ...role }]);
  });

  const UserStores = {
    links: [],
    async load() {
      try { this.links = (await DB.get('profile_stores')).data; this.missing = false; this.error = null; } catch (e) { this.error = e; console.warn('[ARF] profile_stores', e.message); this.links = []; this.missing = true; }
      return this.links;
    },
    of(uid) { return this.links.filter(l => l.profile_id === uid).map(l => l.store_id); },
    managers(storeId, profiles) { return profiles.filter(u => u.role === GER && u.is_active !== false && this.links.some(l => l.profile_id === u.id && l.store_id === storeId)); },
    label(u) { return this.canLink(u.role) ? this.of(u.id).map(id => this.names?.[id]).filter(Boolean).join(', ') || (u.role === GER ? 'sem loja' : '') : ''; },
    canLink: role => !PRIVS.includes(role) && !ACC.includes(role),
    async loadNames() { const [{ data }] = await Promise.all([DB.get('projects'), this.load()]); this.names = Object.fromEntries(data.map(p => [p.id, p.name])); return data; },
    // Coloca as lojas logo abaixo do papel, para papéis que podem ser de loja
    async mount(roleSelId, uid) {
      const sel = $(roleSelId); if (!sel) return;
      const stores = await this.loadNames(), mine = uid ? this.of(uid) : []; if (!document.body.contains(sel)) return;
      sel.closest('.grid').insertAdjacentHTML('afterend', `<fieldset id="us-box" class="border border-slate-200 rounded-xl p-3"><legend class="brand-label px-1" style="margin:0">Loja <span id="us-req"></span></legend>
        <p id="us-help" class="text-xs text-slate-500 mb-2"></p>${this.missing ? '<p class="text-xs text-amber-700">Execute supabase/arf-1.10.1-pend-lojas.sql no Supabase.</p>' : ''}
        <div class="grid grid-cols-2 gap-2">${stores.filter(x => x.status === 'ativo' || mine.includes(x.id)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(x => `<label class="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" value="${esc(x.id)}" ${mine.includes(x.id) ? 'checked' : ''} /> ${esc(x.name)}</label>`).join('')}</div></fieldset>`);
      const upd = () => {
        $('us-box').classList.toggle('hidden', !this.canLink(sel.value)); $('us-req').textContent = sel.value === GER ? '*' : '(opcional)';
        $('us-help').textContent = sel.value === GER ? 'Ele só vê a loja marcada.' : 'Se marcar, a pessoa só vê esta loja. Sem marcar, vê o que o papel dela permite.';
      }; sel.addEventListener('change', upd); upd();
    },
    read(role) { return this.canLink(role) ? [...document.querySelectorAll('#us-box input:checked')].map(i => i.value) : []; },
    // Devolve o aviso a mostrar, ou '' se está tudo certo
    check(role) { return !this.canLink(role) ? '' : !$('us-box') ? 'Aguarde carregar as lojas' : role !== GER || this.read(role).length ? '' : 'Marque a loja do gerente'; },
    async save(uid, ids) {
      await this.load(); if (this.missing) { if (ids.length) throw new Error('Execute supabase/arf-1.10.1-pend-lojas.sql no Supabase.'); return; }
      const old = this.links.filter(l => l.profile_id === uid);
      for (const id of ids) if (!old.some(l => l.store_id === id)) await DB.insert('profile_stores', { profile_id: uid, store_id: id });
      for (const l of old) if (!ids.includes(l.store_id)) await DB.delete('profile_stores', l.id);
      await this.load();
      if (this.of(uid).length !== ids.length) throw new Error('Não foi possível gravar as lojas do usuário.');
    },
  };
  window.UserStores = UserStores;
  const isAcc = () => ACC.includes(S.user?.role);
  const myStores = () => UserStores.of(S.user?.id);
  const scoped = () => !!S.user && UserStores.canLink(S.user.role) && (S.user.role === GER || myStores().length > 0);
  const targetOf = p => p.target || (p.project_id ? 'loja' : 'pessoal');
  // Espelha a função pend_visible do banco
  const canSee = p => isPriv() || (scoped() ? myStores().includes(p.project_id) && (S.user.role === GER || p.sender_id === S.user.id)
    : (isAcc() && targetOf(p) !== 'pessoal') || p.sender_id === S.user.id || p.recipient_id === S.user.id);

  // No modo real o RLS filtra. No demo, os mesmos limites são aplicados aqui, para todas as telas.
  const _get = DB.get.bind(DB);
  const SCOPE = { projects: x => x.id, notes_fiscal: x => x.project_id, bank_accounts: x => x.project_id, fixed_assets: x => x.store_id };
  DB.get = async function (t) {
    const r = await _get(t); if (!S.demoMode || !S.user || isPriv()) return r;
    UserStores.links = (await _get('profile_stores')).data;
    if (t === 'internal_pendencies') return { ...r, data: r.data.filter(canSee) };
    if (!scoped()) return r;
    const mine = myStores();
    if (SCOPE[t]) return { ...r, data: r.data.filter(x => mine.includes(SCOPE[t](x))) };
    if (t === 'profiles') return { ...r, data: r.data.filter(u => u.id === S.user.id || !UserStores.canLink(u.role) || UserStores.of(u.id).some(x => mine.includes(x))) };
    return r;
  };

  // Mapa das Lojas mostra todas as unidades: fora do alcance de quem é de uma loja
  const navScope = () => document.querySelectorAll('[data-module="mapa-lojas"]').forEach(el => el.classList.toggle('hidden', scoped()));
  if (App.MODULE_MAP['mapa-lojas']) { const m = App.MODULE_MAP['mapa-lojas'], f = m.mod; m.mod = async () => { if (scoped()) { UI.toast('O mapa mostra todas as lojas e não está disponível para o seu usuário.', 'warning'); return App.navigate('dashboard'); } return f(); }; }

  // Demo: dois gerentes de lojas diferentes, para experimentar no seletor de perfil
  function seedDemo() {
    const d = DB._data(); if (!S.demoMode || !d || d.profile_stores) return;
    d.profile_stores = [];
    [['usr-008', 'Renata Dias', 'prj-002'], ['usr-009', 'Tiago Rocha', 'prj-004']].forEach(([id, full_name, store_id], i) => {
      if (!d.profiles.some(p => p.id === id)) d.profiles.push({ id, full_name, email: id + '@demo.local', role: GER, department: 'Loja', is_active: true });
      d.profile_stores.push({ id: 'ps-' + i, profile_id: id, store_id });
    });
    DB._save(d);
  }
  const _boot = App.boot.bind(App);
  // No modo real as lojas do usuário chegam junto com o perfil. Sem conexão, a abertura avisa em vez de mostrar o painel errado.
  Auth.preload.push(async () => { await UserStores.load(); if (isConnError(UserStores.error)) throw UserStores.error; });
  App.boot = async function () { seedDemo(); if (S.demoMode) await UserStores.load(); await _boot(); navScope(); };
  const _switch = Demo.switchTo.bind(Demo);
  Demo.switchTo = async function (id) {
    // o seletor precisa enxergar todos os perfis, mesmo quando o perfil atual é limitado a uma loja
    const before = S.user, tmp = { id: 'demo', role: 'admin' }; if (S.demoMode) S.user = tmp;
    await _switch(id); if (S.user === tmp) S.user = before;
    navScope();
  };

  // ═══════════ ANEXOS ═══════════
  const EXT = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif',
    pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain',
  };
  const extOf = n => (/\.([a-z0-9]+)$/i.exec(n || '')?.[1] || '').toLowerCase();
  const isImg = a => /^image\/(jpeg|png|webp|gif)$/.test(a?.type || '');
  const size = b => b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
  const icon = a => ({ pdf: '📕', xls: '📊', xlsx: '📊', csv: '📋', doc: '📝', docx: '📝' }[extOf(a.name)] || (/^image\//.test(a.type || '') ? '🖼️' : '📄'));
  const atts = m => Array.isArray(m?.attachments) ? m.attachments : [];
  const allAtts = p => (p.messages || []).flatMap(atts);

  const Anexos = {
    BUCKET: 'pendencias', files: [], _urls: {},
    reset() { this.files.forEach(x => x.u && URL.revokeObjectURL(x.u)); this.files = []; },
    field() {
      return `<div id="pa-box" class="border-2 border-dashed border-brand-200 rounded-xl p-3">
        <div class="flex items-center gap-2 flex-wrap">
          <label class="${BTN1} cursor-pointer text-xs">📷 Tirar foto<input type="file" accept="image/*" capture="environment" class="hidden" onchange="PendAnexos.pick(this)" /></label>
          <label class="${BTN2} cursor-pointer text-xs">🖼️ Imagem ou arquivo<input id="pa-file" type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" class="hidden" onchange="PendAnexos.pick(this)" /></label>
          <span class="text-xs text-slate-400">ou cole um print com Ctrl+V, ou arraste para cá</span>
        </div><div id="pa-list" class="flex gap-2 flex-wrap mt-2 empty:hidden"></div></div>`;
    },
    async prep(f0) {
      const type = f0.type && f0.type !== 'application/octet-stream' ? f0.type : EXT[extOf(f0.name)] || '';
      const ok = Object.values(EXT).includes(type) || (extOf(f0.name) === 'csv' && !!type);
      if (!ok) throw new Error(`Tipo de arquivo não aceito: ${f0.name || 'arquivo'}`);
      const isI = /^image\/(jpeg|png|webp)$/.test(type);
      const f = isI ? await NotaFoto.shrink(f0, S.demoMode ? 1000 : 2400) : f0;
      if (f.size > 20 * 1048576) throw new Error(`${f0.name}: arquivo muito grande (máx. 20 MB)`);
      if (S.demoMode && f.size > 1048576) throw new Error(`${f0.name}: no modo demo use arquivos de até 1 MB`);
      const t = f === f0 ? (Object.values(EXT).includes(type) ? type : EXT[extOf(f0.name)]) : f.type;
      return { f, name: String(f0.name || 'imagem.jpg').slice(0, 120), type: t, size: f.size };
    },
    async add(list) {
      if (!list.length) return;
      if (!(await Schema.ready())) { UI.toast(Schema.msg, 'warning', 8000); return; }
      for (const f0 of list) {
        if (this.files.length >= 20) { UI.toast('Máximo de 20 arquivos por mensagem', 'warning'); break; }
        try { const x = await this.prep(f0); if (isImg(x)) x.u = URL.createObjectURL(x.f); this.files.push(x); }
        catch (e) { UI.toast(e.message, 'warning', 6000); }
      }
      this.show();
    },
    pick(input) { const l = [...(input.files || [])]; input.value = ''; return this.add(l); },
    remove(i) { const [x] = this.files.splice(i, 1); if (x?.u) URL.revokeObjectURL(x.u); this.show(); },
    show() {
      const el = $('pa-list'); if (!el) return;
      el.innerHTML = this.files.map((x, i) => `<div class="relative">${x.u
        ? `<img src="${x.u}" alt="${esc(x.name)}" title="Clique para ampliar" onclick="PendAnexos.zoomStaged(${i})" class="h-20 w-20 object-cover rounded-lg border border-slate-200 cursor-zoom-in" />`
        : `<div class="h-20 w-28 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-600 overflow-hidden break-words">${icon(x)} ${esc(x.name)}<br><span class="text-slate-400">${size(x.size)}</span></div>`}
        <button type="button" onclick="PendAnexos.remove(${i})" aria-label="Remover ${esc(x.name)}" class="absolute -top-1.5 -right-1.5 bg-red-600 text-white rounded-full w-5 h-5 text-xs leading-5 text-center">✕</button></div>`).join('');
    },
    zoomStaged(i) { const im = this.files.filter(x => x.u); Zoom.open(im.map(x => ({ url: x.u, name: x.name })), im.indexOf(this.files[i])); },
    // Caminho: <pendência>/<usuário>/<arquivo>. As políticas do bucket usam essas duas pastas.
    async upload(pendId, list) {
      const out = [];
      try {
        for (const x of list) {
          let path;
          if (S.demoMode) path = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(r.error); r.readAsDataURL(x.f); });
          else {
            const ext = Object.keys(EXT).find(k => EXT[k] === x.type) || 'bin';
            const rnd = crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
            path = `${pendId}/${S.user.id}/${rnd}.${ext}`;
            const { error } = await S.sbClient.storage.from(this.BUCKET).upload(path, x.f, { contentType: x.type, upsert: false });
            if (error) throw error;
          }
          out.push({ path, name: x.name, type: x.type, size: x.size });
        }
        return out;
      } catch (e) { await this.drop(out); throw new Error('Não foi possível enviar o anexo: ' + (e.message || e)); }
    },
    async drop(list) {
      const paths = list.map(a => a.path).filter(p => p && !p.startsWith('data:'));
      if (S.demoMode || !paths.length) return;
      try { await S.sbClient.storage.from(this.BUCKET).remove(paths); } catch (e) { console.warn('[ARF] limpar anexos', e); }
    },
    // Links assinados (1 h), em lote e com cache
    async urls(list) {
      const now = Date.now(), out = {};
      if (S.demoMode) { list.forEach(a => { if (/^data:/.test(a.path)) out[a.path] = a.path; }); return out; }
      const miss = [...new Set(list.map(a => a.path))].filter(p => p && !(this._urls[p]?.exp > now));
      for (let i = 0; i < miss.length; i += 100) {
        const { data, error } = await S.sbClient.storage.from(this.BUCKET).createSignedUrls(miss.slice(i, i + 100), 3600);
        if (error) { console.warn('[ARF] anexos', error); break; }
        data.forEach(d => { if (d.signedUrl && !d.error) this._urls[d.path] = { u: d.signedUrl, exp: now + 50 * 60000 }; });
      }
      list.forEach(a => { const c = this._urls[a.path]; if (c?.exp > now) out[a.path] = c.u; });
      return out;
    },
    html(m, dark) {
      const l = atts(m); if (!l.length) return '';
      return `<div class="flex gap-2 flex-wrap mt-2">${l.map(a => isImg(a)
        ? `<img data-pa="${esc(a.path)}" alt="${esc(a.name)}" title="Clique para ampliar" onclick="PendAnexos.zoom(this)" class="h-28 max-w-full min-w-[4rem] object-cover rounded-lg border border-slate-200 bg-slate-100 cursor-zoom-in" />`
        : `<a data-pa="${esc(a.path)}" download="${esc(a.name)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border ${dark ? 'border-white/40 text-white' : 'border-slate-300 text-slate-700 bg-slate-50'}">${icon(a)} ${esc(a.name)} <span class="opacity-60">${size(a.size || 0)}</span></a>`).join('')}</div>`;
    },
    async fill(root, list) {
      if (!root || !list.length) return;
      const u = await this.urls(list);
      root.querySelectorAll('[data-pa]').forEach(el => {
        const url = u[el.dataset.pa];
        if (!url) { el.title = 'Arquivo indisponível'; el.classList.add('opacity-50'); return; }
        if (el.tagName === 'IMG') { el.src = url; if (el.dataset.scroll) return; el.addEventListener('load', () => { const t = $('msg-thread'); if (t && !t.dataset.seen) t.scrollTop = t.scrollHeight; }, { once: true }); }
        else el.href = url;
      });
    },
    zoom(img) {
      const l = [...($('msg-thread') || document).querySelectorAll('img[data-pa]')].filter(x => x.src);
      if (img.src) Zoom.open(l.map(x => ({ url: x.src, name: x.alt })), l.indexOf(img));
    },
    async zoomPend(id) {
      const p = ModPendencias._D?.pend.find(x => x.id === id); if (!p) return;
      const l = allAtts(p).filter(isImg), u = await this.urls(l);
      const im = l.filter(a => u[a.path]).map(a => ({ url: u[a.path], name: a.name }));
      if (im.length) Zoom.open(im, 0); else UI.toast('Imagem indisponível', 'warning');
    },
  };
  window.PendAnexos = Anexos;

  const boxOpen = () => $('pa-box') && !$('modal-overlay').classList.contains('hidden');
  document.addEventListener('paste', e => {
    if (!boxOpen()) return;
    const l = [...(e.clipboardData?.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
    // Word/Excel colam texto junto com uma imagem do texto: nesse caso vale o texto.
    if (!l.length || (e.clipboardData.types || []).includes('text/plain')) return;
    e.preventDefault(); Anexos.add(l);
  });
  document.addEventListener('dragover', e => { if (boxOpen()) e.preventDefault(); });
  document.addEventListener('drop', e => { if (boxOpen() && e.dataTransfer?.files?.length) { e.preventDefault(); Anexos.add([...e.dataTransfer.files]); } });

  // ═══════════ ZOOM DE IMAGEM ═══════════
  // Roda do mouse ou pinça: zoom · arrastar: mover · duplo clique: ampliar/ajustar · setas: próxima · Esc: fechar
  const Zoom = {
    el: null, list: [], i: 0, z: 1, x: 0, y: 0, pts: new Map(),
    build() {
      const d = document.createElement('div'); d.id = 'pend-zoom';
      d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', 'Imagem ampliada');
      d.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(2,6,23,.93);display:none;overflow:hidden;touch-action:none;user-select:none';
      const b = 'background:rgba(15,23,42,.82);color:#fff;border:1px solid rgba(255,255,255,.35);border-radius:10px;min-width:44px;height:44px;font:600 18px system-ui;cursor:pointer;padding:0 12px';
      d.innerHTML = `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center"><img alt="" draggable="false" style="max-width:94vw;max-height:84vh;cursor:grab;will-change:transform;background:#fff" /></div>
        <div data-n style="position:absolute;top:14px;left:16px;right:76px;color:#fff;font:14px system-ui;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></div>
        <button data-a="close" aria-label="Fechar" style="${b};position:absolute;top:10px;right:12px">✕</button>
        <button data-a="prev" aria-label="Imagem anterior" style="${b};position:absolute;left:10px;top:50%;margin-top:-22px">‹</button>
        <button data-a="next" aria-label="Próxima imagem" style="${b};position:absolute;right:10px;top:50%;margin-top:-22px">›</button>
        <div style="position:absolute;bottom:16px;left:0;right:0;display:flex;justify-content:center;gap:8px;align-items:center;pointer-events:none">
          ${[['out', '−', 'Diminuir'], ['pct', '100%', 'Ajustar à tela'], ['in', '+', 'Ampliar'], ['real', '1:1', 'Tamanho real'], ['save', '⬇', 'Baixar']].map(([a, t, l]) => `<button data-a="${a}" title="${l}" aria-label="${l}" style="${b};pointer-events:auto">${t}</button>`).join('')}</div>`;
      document.body.appendChild(d); this.el = d; this.img = d.querySelector('img');
      d.addEventListener('click', e => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (a === 'close') this.close(); else if (a === 'prev') this.go(-1); else if (a === 'next') this.go(1);
        else if (a === 'in') this.by(1.25); else if (a === 'out') this.by(0.8); else if (a === 'pct') this.fit();
        else if (a === 'real') { this.fit(); this.by(this.img.naturalWidth / (this.img.offsetWidth || 1)); }
        else if (a === 'save') this.save();
        else if (!this.onImg && !this.moved) this.close();
      });
      d.addEventListener('wheel', e => { e.preventDefault(); this.by(e.deltaY < 0 ? 1.15 : 1 / 1.15, ...this.rel(e)); }, { passive: false });
      d.addEventListener('dblclick', e => { if (this.onImg) { if (this.z > 1.01) this.fit(); else this.by(2.5, ...this.rel(e)); } });
      d.addEventListener('pointerdown', e => { if (e.target.closest('[data-a]')) return; if (!this.pts.size) { this.moved = false; this.onImg = e.target === this.img; } /* a captura do ponteiro troca o alvo do clique */ this.pts.set(e.pointerId, e); d.setPointerCapture?.(e.pointerId); this.img.style.cursor = 'grabbing'; });
      d.addEventListener('pointermove', e => {
        const o = this.pts.get(e.pointerId); if (!o) return;
        if (this.pts.size === 1) {
          this.x += e.clientX - o.clientX; this.y += e.clientY - o.clientY;
          if (Math.abs(e.clientX - o.clientX) + Math.abs(e.clientY - o.clientY) > 1) this.moved = true;
        } else {
          const other = [...this.pts].find(([k]) => k !== e.pointerId)[1];
          const dist = p => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY) || 1;
          this.moved = true;
          this.by(dist(e) / dist(o), ...this.rel({ clientX: (e.clientX + other.clientX) / 2, clientY: (e.clientY + other.clientY) / 2 }));
        }
        this.pts.set(e.pointerId, e); this.apply();
      });
      const up = e => { this.pts.delete(e.pointerId); if (!this.pts.size) this.img.style.cursor = 'grab'; };
      d.addEventListener('pointerup', up); d.addEventListener('pointercancel', up);
      document.addEventListener('keydown', e => {
        if (this.el.style.display === 'none') return;
        const k = { Escape: () => this.close(), ArrowLeft: () => this.go(-1), ArrowRight: () => this.go(1), '+': () => this.by(1.25), '=': () => this.by(1.25), '-': () => this.by(0.8), '0': () => this.fit() }[e.key];
        if (k) { e.preventDefault(); e.stopPropagation(); k(); }
      }, true);
    },
    rel(e) { return [e.clientX - innerWidth / 2, e.clientY - innerHeight / 2]; },
    apply() { this.img.style.transform = `translate(${this.x}px,${this.y}px) scale(${this.z})`; this.el.querySelector('[data-a=pct]').textContent = Math.round(this.z * 100) + '%'; },
    by(k, cx = 0, cy = 0) { const n = Math.min(12, Math.max(0.3, this.z * k)), r = n / this.z; this.x = cx - (cx - this.x) * r; this.y = cy - (cy - this.y) * r; this.z = n; this.apply(); },
    fit() { this.z = 1; this.x = this.y = 0; this.apply(); },
    show() {
      const c = this.list[this.i]; this.img.src = c.url; this.img.alt = c.name || 'Imagem';
      this.el.querySelector('[data-n]').textContent = (this.list.length > 1 ? `${this.i + 1}/${this.list.length} · ` : '') + (c.name || '');
      this.el.querySelectorAll('[data-a=prev],[data-a=next]').forEach(b => { b.style.display = this.list.length > 1 ? '' : 'none'; });
      this.fit();
    },
    go(d) { if (this.list.length < 2) return; this.i = (this.i + d + this.list.length) % this.list.length; this.show(); },
    open(list, i = 0) { if (!list.length) return; if (!this.el) this.build(); this.back = document.activeElement; this.list = list; this.i = Math.max(0, i); this.pts.clear(); this.moved = false; this.el.style.display = 'block'; this.show(); this.el.querySelector('[data-a=close]').focus(); },
    close() { this.el.style.display = 'none'; this.img.removeAttribute('src'); this.back?.focus?.(); },
    async save() {
      const c = this.list[this.i];
      try { const b = await (await fetch(c.url)).blob(); download(b, c.name || 'imagem.jpg'); } catch { window.open(c.url, '_blank', 'noopener'); }
    },
  };
  window.PendZoom = Zoom;

  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ═══════════ TELA DE PENDÊNCIAS ═══════════
  const M = ModPendencias;
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(l)}</option>`;
  const dl = (id, vals) => `<datalist id="${id}">${[...new Set(vals.filter(Boolean))].sort().map(v => `<option value="${esc(v)}"></option>`).join('')}</datalist>`;
  const draftKey = () => 'arf_pend_rascunho_' + (S.demoMode ? 'demo_' : '') + S.user.id;
  const readDraft = () => { try { return JSON.parse(localStorage.getItem(draftKey()) || 'null'); } catch { return null; } };
  const clearDraft = () => { try { localStorage.removeItem(draftKey()); } catch { /* sem armazenamento */ } };
  const destOf = v => v === 'none' ? { target: 'pessoal', project_id: null } : v.startsWith('c:') ? { target: 'contabilidade', project_id: v.slice(2) || null } : { target: 'loja', project_id: v };
  const DRAFT = ['pend-proj', 'pend-subject', 'pend-amount', 'pend-account', 'pend-sub', 'pend-dept', 'pend-area', 'pend-prio', 'pend-period', 'pend-due', 'pend-msg'];

  Object.assign(M, {
    v: { filter: 'ativas', q: '', sort: 'prioridade', loja: '' },

    async _fetch() {
      const [{ data: raw }, { data: projects }, { data: profiles }] = await Promise.all([DB.get('internal_pendencies'), DB.get('projects'), DB.get('profiles'), Codes.load(), UserStores.load()]);
      return (this._D = { pend: await this._withMessages(raw), projects, profiles });
    },

    async render() {
      const [D, ready] = await Promise.all([this._fetch(), Schema.ready()]);
      if (S.module !== 'pendencias') return;
      const can = RBAC.can('canSendPend');
      UI.render(`<div class="p-4 sm:p-6 fade-in">
        <div class="flex items-center justify-between mb-4 flex-wrap gap-3">
          <div><h1 class="text-xl font-bold text-slate-800">Pendências</h1><p class="text-sm text-slate-500">${Fmt.period(curYm())}</p></div>
          <div class="flex gap-2 flex-wrap">
            <button onclick="PendRel.open()" class="${BTN2}">📊 Relatório</button>
            <button onclick="ModPendencias.more()" class="${BTN2}">⚙️ Mais</button>
            ${can ? `<button onclick="ModPendencias.openNew()" class="${BTN1} shadow-sm">+ Nova Pendência</button>` : ''}
          </div></div>
        ${ready ? '' : `<div class="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800 mb-4">${esc(Schema.msg)}</div>`}
        <div id="pd-top"></div>
        <div class="flex gap-2 flex-wrap mb-3" id="pd-filters"></div>
        <div class="flex gap-2 mb-4 flex-wrap">
          <input id="pd-q" type="search" class="brand-input flex-1 min-w-[12rem]" style="width:auto" placeholder="🔍 Título, conta, subconta, departamento, loja ou pessoa…" value="${esc(this.v.q)}" oninput="ModPendencias.v.q=this.value;ModPendencias.list()" />
          <select aria-label="Ordenar por" class="brand-input" style="width:auto" onchange="ModPendencias.v.sort=this.value;ModPendencias.list()">${Object.entries(SORTS).map(([k, s]) => opt(k, s[0], this.v.sort)).join('')}</select>
          ${D.projects.filter(x => D.pend.some(p => p.project_id === x.id)).length > 1 ? `<select aria-label="Loja" class="brand-input" style="width:auto" onchange="ModPendencias.v.loja=this.value;ModPendencias.list()"><option value="">Todas as lojas</option>${D.projects.filter(x => D.pend.some(p => p.project_id === x.id)).map(x => opt(x.id, x.name, this.v.loja)).join('')}</select>` : ''}
        </div>
        <div id="pd-list"></div></div>`);
      this.list();
    },

    setFilter(k) { this.v.filter = k; this.list(); },

    list() {
      const D = this._D, box = $('pd-list'); if (!D || !box) return;
      if (this.v.loja && !D.pend.some(p => p.project_id === this.v.loja)) this.v.loja = '';
      const pend = D.pend.filter(p => !this.v.loja || p.project_id === this.v.loja);
      const m = curYm(), name = id => D.profiles.find(x => x.id === id)?.full_name || '?', store = id => D.projects.find(x => x.id === id)?.name || '';
      const abertas = pend.filter(p => openIn(p, m)), acum = pend.filter(p => FILTERS.acumuladas.f(p, m)), enc = pend.filter(p => FILTERS.encerradas.f(p, m));
      const kpi = (l, v, s, c, t) => `<div class="kpi-card ${c}"><p class="text-xs text-slate-500 font-semibold uppercase tracking-wide">${l}</p><p class="text-xl sm:text-2xl font-black ${t} mt-1 break-words">${v}</p><p class="text-xs text-slate-400 mt-1">${s}</p></div>`;
      $('pd-top').innerHTML = `${acum.length ? `<button onclick="ModPendencias.setFilter('acumuladas')" class="w-full text-left bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-800 mb-4">🔴 <b>${plural(acum.length, 'pendência', 'pendências')}</b> de meses anteriores sem solução${sum(acum) ? `, somando <b>${Fmt.money(sum(acum))}</b>` : ''}. Toque para ver.</button>` : ''}
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          ${kpi('Em aberto', abertas.length, 'até ' + Fmt.period(m), 'kpi-amber', 'text-amber-600')}
          ${kpi('Valor em aberto', Fmt.money(sum(abertas)), plural(abertas.filter(hasAmount).length, 'com valor', 'com valor'), 'kpi-blue', 'text-brand-800')}
          ${kpi('Acumuladas', acum.length, 'de meses anteriores', 'kpi-red', 'text-red-600')}
          ${kpi('Encerradas no mês', enc.length, Fmt.money(sum(enc)), 'kpi-green', 'text-emerald-700')}</div>`;
      $('pd-filters').innerHTML = Object.entries(FILTERS).map(([k, f]) => `<button onclick="ModPendencias.setFilter('${k}')" aria-pressed="${k === this.v.filter}" class="text-xs font-semibold px-3 py-1.5 rounded-full border ${k === this.v.filter ? 'bg-brand-800 text-white border-brand-800' : 'border-slate-300 text-slate-600 bg-white hover:bg-slate-50'}">${f.l} (${pend.filter(p => f.f(p, m)).length})</button>`).join('');
      const q = this.v.q.trim().toLowerCase();
      const rows = pend.filter(p => FILTERS[this.v.filter].f(p, m)).filter(p => !q || [p.subject, p.account_code, Codes.conta(p.account_code), p.subaccount, p.department, Codes.dept(p.department), p.area, store(p.project_id), name(p.sender_id), name(p.recipient_id)].join(' ').toLowerCase().includes(q))
        .sort((a, b) => SORTS[this.v.sort][1](a, b) || new Date(b.created_at) - new Date(a.created_at));
      const bc = { urgente: 'border-l-red-500', alta: 'border-l-amber-500', normal: 'border-l-blue-500', baixa: 'border-l-slate-300' };
      box.innerHTML = !rows.length ? UI.empty(q ? 'Nada encontrado nessa busca' : 'Nenhuma pendência aqui', '💬')
        : `<p class="text-xs text-slate-500 mb-2">${plural(rows.length, 'item', 'itens')}${sum(rows) ? ` · total <b>${Fmt.money(sum(rows))}</b>` : ''}</p><div class="space-y-3">${rows.map(p => {
          const at = allAtts(p), im = at.find(isImg), late = p.due_period && OPEN.includes(p.status) && ym(p.due_period) < m;
          const dest = targetOf(p) === 'contabilidade' ? ' → Contabilidade' : '';
          const tags = [p.account_code && '🗂️ ' + Codes.conta(p.account_code), p.subaccount && 'Sub. ' + p.subaccount, p.department && '🏢 ' + Codes.dept(p.department), p.area].filter(Boolean);
          return `<div role="button" tabindex="0" class="bg-white rounded-xl border border-slate-200 border-l-4 ${bc[p.priority] || 'border-l-slate-300'} p-4 hover:shadow-sm cursor-pointer" onclick="ModPendencias.openThread('${esc(p.id)}')" onkeydown="if(event.key==='Enter'&&event.target===this)this.click()"><div class="flex items-start gap-3">
            ${im ? `<img data-pa="${esc(im.path)}" data-scroll="1" alt="Imagem da pendência" title="Clique para ampliar" onclick="event.stopPropagation();PendAnexos.zoomPend('${esc(p.id)}')" class="h-14 w-14 object-cover rounded-lg border border-slate-200 bg-slate-100 cursor-zoom-in flex-shrink-0" />` : ''}
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 mb-1 flex-wrap">${UI.badge(p.status)}<span class="text-xs text-slate-500">${PRIORITY_LABELS[p.priority] || ''}</span>${FILTERS.acumuladas.f(p, m) ? '<span class="text-xs font-semibold text-red-700">🔴 Acumulada</span>' : ''}</div>
              <p class="font-semibold text-slate-800 text-sm break-words">${esc(p.subject)}</p>
              ${tags.length ? `<p class="text-xs text-slate-600 mt-1 break-words">${tags.map(esc).join(' · ')}</p>` : ''}
              <p class="text-xs text-slate-400 mt-1">${store(p.project_id) ? '📍 <b class="text-slate-600">' + esc(store(p.project_id)) + '</b> · ' : ''}${esc(name(p.sender_id))}${dest}${p.recipient_id && p.recipient_id !== p.sender_id ? ' → ' + esc(name(p.recipient_id)) : ''}</p></div>
            <div class="text-right flex-shrink-0">${hasAmount(p) ? `<p class="font-bold text-slate-800 text-sm whitespace-nowrap">${Fmt.money(p.amount)}</p>` : ''}
              <p class="text-xs text-slate-400 mt-0.5">${Fmt.period(ym(p.accounting_period))}</p>
              ${!OPEN.includes(p.status) ? `<p class="text-xs text-emerald-700">enc. ${Fmt.period(closedYm(p))}</p>` : p.due_period ? `<p class="text-xs ${late ? 'text-red-600 font-semibold' : 'text-slate-500'}">prev. ${Fmt.period(ym(p.due_period))}</p>` : ''}
              <p class="text-xs text-slate-500 mt-0.5">${(p.messages || []).length ? '💬 ' + p.messages.length : ''}${at.length ? ' 📎 ' + at.length : ''}</p></div></div></div>`;
        }).join('')}</div>`;
      Anexos.fill(box, rows.map(p => allAtts(p).find(isImg)).filter(Boolean));
    },

    // ── Formulário (nova e editar) ──
    _form(p, D, draft) {
      const g = (k, d = '') => draft ? (draft[k] ?? '') : d;
      const isNew = !p.id, sc = scoped(), acc = targetOf(p) === 'contabilidade';
      const stores = D.projects.filter(x => (x.status === 'ativo' || x.id === p.project_id) && (!sc || myStores().includes(x.id))).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      // Valor do campo: id da loja | "c:<loja>" ou "c:" = contabilidade | "none" = pessoal
      const dests = sc ? stores.map(x => ['c:' + x.id, 'Contabilidade (sobre ' + x.name + ')'])
        : [...stores.map(x => [x.id, /^loja\b/i.test(x.name) ? x.name : 'Loja: ' + x.name]), ...(acc || !isAcc() ? [['c:' + (p.project_id || ''), 'Contabilidade']] : []), ['none', 'Ninguém (só eu acompanho)']];
      const proj = g('pend-proj', isNew ? (sc && dests.length === 1 ? dests[0][0] : '') : acc ? 'c:' + (p.project_id || '') : p.project_id || 'none');
      const col = k => D.pend.map(x => x[k]);
      const cd = kind => Codes.list.filter(c => c.kind === kind).map(c => c.code);
      return `<div class="space-y-4" id="pend-form">
        <div><label class="brand-label" for="pend-subject">Título / assunto *</label><input id="pend-subject" class="brand-input" maxlength="200" placeholder="Ex.: Diferença de IR de férias" value="${esc(g('pend-subject', p.subject))}" /></div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div><label class="brand-label" for="pend-amount">Valor (R$)</label><input id="pend-amount" class="brand-input text-lg font-bold" autocomplete="off" placeholder="0,00" value="${esc(g('pend-amount', hasAmount(p) ? Fmt.number(p.amount) : ''))}" oninput="ModPendencias.amountHint()" /><p id="pend-amount-hint" class="text-xs text-slate-400 mt-1">Pode somar aqui: 1.200 + 350,50</p></div>
          <div><label class="brand-label" for="pend-proj">Para quem? *</label><select id="pend-proj" class="brand-input" onchange="ModPendencias.storeHint()"><option value="">Selecione…</option>${dests.map(([v, l]) => opt(v, l, proj)).join('')}</select><p id="pend-proj-hint" class="text-xs mt-1"></p></div></div>
        <div class="grid grid-cols-2 gap-4">
          <div><label class="brand-label" for="pend-account">Conta contábil</label><input id="pend-account" class="brand-input" maxlength="60" list="pd-dl-acc" placeholder="Ex.: 1135001" value="${esc(g('pend-account', p.account_code))}" />${dl('pd-dl-acc', [...col('account_code'), ...cd('conta')])}</div>
          <div><label class="brand-label" for="pend-sub">Subconta</label><input id="pend-sub" class="brand-input" maxlength="60" list="pd-dl-sub" value="${esc(g('pend-sub', p.subaccount))}" />${dl('pd-dl-sub', col('subaccount'))}</div>
          <div><label class="brand-label" for="pend-dept">Departamento</label><input id="pend-dept" class="brand-input" maxlength="80" list="pd-dl-dep" placeholder="Ex.: Recursos Humanos" value="${esc(g('pend-dept', p.department))}" />${dl('pd-dl-dep', [...col('department'), ...cd('departamento')])}</div>
          <div><label class="brand-label" for="pend-area">Área</label><select id="pend-area" class="brand-input"><option value="">—</option>${AREAS.map(a => opt(a, a, g('pend-area', p.area))).join('')}</select></div>
          <div><label class="brand-label" for="pend-period">Mês de abertura *</label><input id="pend-period" type="month" class="brand-input" value="${esc(g('pend-period', ym(p.accounting_period) || curYm()))}" /></div>
          <div><label class="brand-label" for="pend-due">Previsão de encerramento</label><input id="pend-due" type="month" class="brand-input" value="${esc(g('pend-due', ym(p.due_period)))}" /></div>
          <div><label class="brand-label" for="pend-prio">Prioridade</label><select id="pend-prio" class="brand-input">${Object.entries(PRIORITY_LABELS).map(([k, l]) => opt(k, l, g('pend-prio', p.priority || 'normal'))).join('')}</select></div>
          ${isNew ? '' : `<div><label class="brand-label" for="pend-status">Situação</label><select id="pend-status" class="brand-input" onchange="ModPendencias.statusHint()">${['aberta', 'em_analise', 'resolvida', 'cancelada'].map(s => opt(s, STATUS_LABELS[s], p.status)).join('')}</select></div>
          <div id="pend-closed-box" class="${OPEN.includes(p.status) ? 'hidden' : ''}"><label class="brand-label" for="pend-closed">Mês em que encerrou</label><input id="pend-closed" type="month" class="brand-input" value="${esc(closedYm(p) || curYm())}" /></div>`}
        </div>
        ${isNew ? `<div><label class="brand-label" for="pend-msg">Anotações / mensagem</label><textarea id="pend-msg" class="brand-input h-24" maxlength="8000">${esc(g('pend-msg'))}</textarea></div>${Anexos.field()}` : ''}
      </div>`;
    },
    storeHint() {
      const el = $('pend-proj-hint'), id = val('pend-proj'); if (!el) return;
      const st = id && id !== 'none' && !id.startsWith('c:');
      const g = st ? UserStores.managers(id, this._D.profiles) : [];
      el.textContent = !st ? '' : g.length ? `Vai para: ${g.map(u => u.full_name).join(', ')}` : 'Esta loja ainda não tem gerente cadastrado.';
      el.className = 'text-xs mt-1 ' + (g.length ? 'text-emerald-700' : 'text-amber-700');
    },
    amountHint() {
      const el = $('pend-amount-hint'), s = val('pend-amount'), v = parseMoney(s); if (!el) return;
      const bad = Number.isNaN(v) || v < 0;
      el.textContent = v === null ? 'Pode somar aqui: 1.200 + 350,50' : bad ? 'Valor inválido' : '= ' + Fmt.money(v);
      el.className = 'text-xs mt-1 ' + (v === null ? 'text-slate-400' : bad ? 'text-red-600' : 'text-emerald-700 font-semibold');
    },
    statusHint() { $('pend-closed-box').classList.toggle('hidden', OPEN.includes(val('pend-status'))); },
    // Lê e valida os campos. Devolve null se algo estiver errado (o aviso já foi mostrado).
    async _read() {
      const amount = parseMoney(val('pend-amount'));
      if (!val('pend-subject') || !val('pend-proj') || !val('pend-period')) { UI.toast('Preencha título, destino e mês de abertura', 'warning'); return null; }
      if (Number.isNaN(amount) || amount < 0 || amount > 999999999999) { UI.toast('Valor inválido. Exemplo: 1.234,56', 'warning'); $('pend-amount').focus(); return null; }
      if (val('pend-due') && val('pend-due') < val('pend-period')) { UI.toast('A previsão de encerramento é anterior à abertura', 'warning'); return null; }
      const base = { subject: val('pend-subject'), ...destOf(val('pend-proj')), accounting_period: val('pend-period') + '-01', priority: val('pend-prio') || 'normal' };
      const extra = { amount, account_code: val('pend-account') || null, subaccount: val('pend-sub') || null, department: val('pend-dept') || null, area: val('pend-area') || null, due_period: val('pend-due') ? val('pend-due') + '-01' : null };
      if (await Schema.ready()) return { ...base, ...extra };
      if (Object.values(extra).some(x => x !== null)) { UI.toast(Schema.msg, 'warning', 8000); return null; }
      return base;
    },

    async openNew() {
      const D = await this._fetch(), draft = readDraft(); Anexos.reset();
      UI.openModal({ title: '+ Nova Pendência', size: 'max-w-2xl',
        body: `${draft ? '<div id="pend-draft" class="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 mb-4 flex items-center justify-between gap-2"><span>📝 Recuperamos o que você estava digitando (as imagens precisam ser anexadas de novo).</span><button onclick="ModPendencias.dropDraft()" class="font-semibold underline whitespace-nowrap">Descartar</button></div>' : ''}${this._form({}, D, draft)}`,
        footer: `<button onclick="UI.closeModal()" class="${BTN2}">Cancelar</button><button onclick="ModPendencias.saveNew()" class="${BTN1}">Salvar pendência</button>` });
      if (draft) { this.amountHint(); this.storeHint(); }
      const save = () => {
        const o = Object.fromEntries(DRAFT.map(k => [k, $(k)?.value || '']));
        if (!['pend-subject', 'pend-amount', 'pend-account', 'pend-sub', 'pend-dept', 'pend-msg'].some(k => o[k].trim())) { clearDraft(); return; }
        try { localStorage.setItem(draftKey(), JSON.stringify(o)); } catch { /* rascunho é opcional */ }
      };
      $('pend-form').addEventListener('input', save); $('pend-form').addEventListener('change', save);
    },
    dropDraft() { clearDraft(); return this.openNew(); },

    async _guard(fn) { if (this._busy) return; this._busy = true; try { await fn(); } catch (e) { UI.toast(e.message || String(e), 'error', 8000); } finally { this._busy = false; } },

    // Cria pendência + anexos + primeira mensagem. files: itens de Anexos.prep
    async _create(row, text, files) {
      if (S.demoMode) {
        const at = await Anexos.upload(null, files);
        const n = (await DB.insert('internal_pendencies', { ...row, messages: text || at.length ? [{ id: 'msg-' + Date.now(), sender_id: S.user.id, content_text: text || '📎 Anexo', attachments: at, created_at: new Date().toISOString() }] : [] })).data;
        if (!(await DB.getById('internal_pendencies', n.id)).data) throw new Error('Sem espaço no modo demo para salvar. Use imagens menores.');
        return n;
      }
      const { data: p } = await DB.insert('internal_pendencies', row);
      let at = [], fail = null;
      if (files.length) { try { at = await Anexos.upload(p.id, files); } catch (e) { fail = e; } }
      if (text || at.length) {
        try { await DB.insert('pendency_messages', { pendency_id: p.id, sender_id: S.user.id, content_text: text || '📎 Anexo', ...(at.length ? { attachments: at } : {}) }); }
        catch (e) { await Anexos.drop(at); fail = fail || e; }
      }
      if (fail) { const e = new Error(`A pendência foi criada, mas a mensagem ou os anexos falharam. Abra a pendência e envie de novo. (${fail.message})`); e.created = p; throw e; }
      return p;
    },

    saveNew() {
      return this._guard(async () => {
        if (!RBAC.can('canSendPend')) { UI.toast('Sem permissão', 'error'); return; }
        const row = await this._read(); if (!row) return;
        let warn = null;
        try { await this._create({ ...row, sender_id: S.user.id, recipient_id: null, status: 'aberta' }, val('pend-msg'), Anexos.files); }
        catch (e) { if (!e.created) throw e; warn = e.message; }
        clearDraft(); Anexos.reset(); UI.closeModal();
        if (warn) UI.toast(warn, 'warning', 10000); else UI.toast('Pendência salva!', 'success');
        await this._after();
      });
    },
    async _after() { App.updateBadges(); if (S.module === 'pendencias') await this.render(); },

    async edit(id) {
      const D = await this._fetch(), p = D.pend.find(x => x.id === id);
      if (!p || !canEdit(p)) { UI.toast('Só quem abriu a pendência ou o administrador pode editar', 'warning'); return; }
      UI.openModal({ title: '✏️ Editar pendência', size: 'max-w-2xl', body: this._form(p, D),
        footer: `<button onclick="ModPendencias.askDelete('${esc(id)}')" class="brand-btn border border-red-300 text-red-700 hover:bg-red-50 mr-auto">Excluir</button><button onclick="ModPendencias.openThread('${esc(id)}')" class="${BTN2}">Voltar</button><button onclick="ModPendencias.saveEdit('${esc(id)}')" class="${BTN1}">Salvar</button>` });
      this.storeHint();
    },
    saveEdit(id) {
      return this._guard(async () => {
        const row = await this._read(); if (!row) return;
        const st = val('pend-status');
        if (!OPEN.includes(st) && val('pend-closed') && val('pend-closed') < val('pend-period')) { UI.toast('O encerramento é anterior à abertura', 'warning'); return; }
        await DB.update('internal_pendencies', id, { ...row, ...(await this._statusRow(st, val('pend-closed'))) });
        UI.toast('Pendência atualizada', 'success'); await this._after(); await this.openThread(id);
      });
    },
    async _statusRow(st, closed) {
      const o = { status: st, updated_at: new Date().toISOString() };
      if (await Schema.ready()) o.closed_period = OPEN.includes(st) ? null : (closed || curYm()) + '-01';
      return o;
    },
    askDelete(id) {
      UI.confirm('Excluir esta pendência com todas as mensagens e imagens? Não dá para desfazer.', () => this._guard(async () => {
        const p = await this._load(id); if (!p) return;
        if (S.demoMode) await DB.delete('internal_pendencies', id);
        else { const { error } = await S.sbClient.rpc('delete_pendency', { p_id: String(id) }); if (error) throw /delete_pendency|schema cache/i.test(error.message) ? new Error(Schema.msg) : DB._err(error, 'Excluir'); }
        await Anexos.drop(allAtts(p)); UI.toast('Pendência excluída', 'info'); await this._after();
      }), { danger: true });
    },

    async openThread(id) {
      const [p, { data: profiles }, { data: projects }] = await Promise.all([this._load(id), DB.get('profiles'), DB.get('projects'), Codes.load(), UserStores.load()]);
      if (p && !canSee(p)) { UI.toast('Você não tem acesso a esta pendência', 'warning'); return; }
      if (!p) { UI.toast('Pendência não encontrada', 'warning'); return; }
      Anexos.reset();
      const who = x => profiles.find(u => u.id === x)?.full_name || '?', prj = projects.find(x => x.id === p.project_id), msgs = p.messages || [], mgrs = targetOf(p) === 'loja' ? UserStores.managers(p.project_id, profiles) : [], edit = canEdit(p), open = OPEN.includes(p.status);
      const cell = (l, v) => v ? `<div class="min-w-0"><p class="brand-label">${l}</p><p class="text-sm text-slate-800 break-words">${esc(v)}</p></div>` : '';
      UI.openModal({ title: `💬 ${p.subject}`, size: 'max-w-2xl', body: `<div class="space-y-4">
        <div class="flex items-start justify-between gap-3 flex-wrap"><div class="flex items-center gap-2 flex-wrap">${UI.badge(p.status)}<span class="text-xs text-slate-500">${PRIORITY_LABELS[p.priority] || ''}</span></div>${hasAmount(p) ? `<p class="text-2xl font-black text-slate-800">${Fmt.money(p.amount)}</p>` : ''}</div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
          ${cell('Para', { loja: prj ? 'Loja ' + prj.name.replace(/^Loja /, '') : '', contabilidade: 'Contabilidade', pessoal: 'Só acompanhar' }[targetOf(p)])}${targetOf(p) === 'contabilidade' ? cell('Sobre a loja', prj?.name) : ''}${cell('Aberta por', who(p.sender_id))}${cell(mgrs.length > 1 ? 'Gerentes' : 'Gerente', mgrs.map(u => u.full_name).join(', '))}${p.recipient_id && p.recipient_id !== p.sender_id ? cell('Destinatário', who(p.recipient_id)) : ''}
          ${cell('Conta contábil', Codes.conta(p.account_code))}${cell('Subconta', p.subaccount)}${cell('Departamento', Codes.dept(p.department))}${cell('Área', p.area)}
          ${cell('Abertura', Fmt.period(ym(p.accounting_period)))}${cell('Previsão', p.due_period && Fmt.period(ym(p.due_period)))}${OPEN.includes(p.status) ? '' : cell('Encerrada em', Fmt.period(closedYm(p)))}</div>
        ${msgs.length ? `<div class="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4 max-h-80 overflow-y-auto" id="msg-thread" onwheel="this.dataset.seen=1" ontouchmove="this.dataset.seen=1">${msgs.map(m => { const me = m.sender_id === S.user.id; return `<div class="flex ${me ? 'justify-end' : 'justify-start'}"><div class="max-w-[88%]"><p class="text-[10px] text-slate-400 mb-1 ${me ? 'text-right' : ''}">${esc(who(m.sender_id))} · ${Fmt.datetime(m.created_at)}</p><div class="${me ? 'bg-brand-800 text-white' : 'bg-white border border-slate-200'} rounded-xl px-4 py-3 text-sm whitespace-pre-wrap break-words">${esc(m.content_text || '')}${Anexos.html(m, me)}</div></div></div>`; }).join('')}</div>` : ''}
        <textarea id="reply-msg" class="brand-input h-20" maxlength="8000" aria-label="Comentário" placeholder="Escreva um comentário…"></textarea>
        ${Anexos.field()}
        ${edit ? `<div class="flex items-center justify-between flex-wrap gap-2"><div class="flex items-center gap-2"><label for="pend-new-status" class="text-xs text-slate-500 font-semibold">Situação:</label><select id="pend-new-status" class="brand-input py-1 text-xs" style="width:auto">${['aberta', 'em_analise', 'resolvida', 'cancelada'].map(s => opt(s, STATUS_LABELS[s], p.status)).join('')}</select></div><button onclick="ModPendencias.sendReply('${esc(id)}')" class="${BTN1} text-sm">Enviar</button></div>`
          : `<div class="flex justify-end flex-wrap gap-2"><button onclick="ModPendencias.sendReply('${esc(id)}')" class="${open ? BTN2 : BTN1}">💬 Enviar comentário</button>${open ? `<button onclick="ModPendencias.sendReply('${esc(id)}','resolvida')" class="brand-btn bg-emerald-600 text-white hover:bg-emerald-700">✔ Já foi resolvido</button>` : p.status === 'resolvida' ? `<button onclick="ModPendencias.sendReply('${esc(id)}','aberta')" class="${BTN2}">↩ Reabrir</button>` : ''}</div>`}
      </div>`, footer: `${edit ? `<button onclick="ModPendencias.edit('${esc(id)}')" class="${BTN2} mr-auto">✏️ Editar</button>` : ''}<button onclick="UI.closeModal()" class="${BTN2}">Fechar</button>` });
      this._status = p.status; this._open = ym(p.accounting_period);
      Anexos.fill($('msg-thread'), allAtts(p));
      setTimeout(() => { const t = $('msg-thread'); if (t) t.scrollTop = t.scrollHeight; }, 100);
    },

    sendReply(id, to) {
      return this._guard(async () => {
        const txt = val('reply-msg'), st = to || val('pend-new-status') || this._status, files = Anexos.files, changed = st !== this._status;
        if (!txt && !files.length && !changed) { UI.toast('Escreva um comentário ou anexe uma imagem', 'warning'); return; }
        const upd = changed ? await this._statusRow(st, to === 'resolvida' ? [nowYm(), this._open].sort()[1] : '') : { updated_at: new Date().toISOString() };
        if (S.demoMode) {
          const { data: p } = await DB.getById('internal_pendencies', id); if (!p) return;
          const at = await Anexos.upload(id, files);
          const messages = txt || at.length ? [...(p.messages || []), { id: 'msg-' + Date.now(), sender_id: S.user.id, content_text: txt || '📎 Anexo', attachments: at, created_at: new Date().toISOString() }] : p.messages || [];
          await DB.update('internal_pendencies', id, { ...upd, messages });
          if (((await DB.getById('internal_pendencies', id)).data.messages || []).length !== messages.length) throw new Error('Sem espaço no modo demo para salvar. Use imagens menores.');
        } else {
          if (txt || files.length) {
            const at = await Anexos.upload(id, files);
            try { await DB.insert('pendency_messages', { pendency_id: id, sender_id: S.user.id, content_text: txt || '📎 Anexo', ...(at.length ? { attachments: at } : {}) }); }
            catch (e) { await Anexos.drop(at); throw e; }
            // A mensagem já foi gravada: se a situação falhar abaixo, um novo envio não pode duplicá-la.
            Anexos.reset(); Anexos.show(); $('reply-msg').value = '';
          }
          if (changed) await DB.update('internal_pendencies', id, upd);
        }
        Anexos.reset(); UI.closeModal(); UI.toast(changed ? (st === 'resolvida' ? 'Marcada como resolvida' : 'Situação atualizada') : 'Comentário enviado!', 'success'); await this._after();
      });
    },

    // ── Mais: nomes, anotações, backup, importação ──
    more() {
      const it = (fn, i, t, s) => `<button onclick="${fn}" class="w-full text-left flex gap-3 items-start p-3 rounded-lg border border-slate-200 hover:bg-slate-50"><span class="text-xl">${i}</span><span><span class="block text-sm font-semibold text-slate-700">${t}</span><span class="block text-xs text-slate-500">${s}</span></span></button>`;
      UI.openModal({ title: 'Pendências: mais opções', size: 'max-w-md', body: `<div class="space-y-2">
        ${it("PendNotas.open()", '📝', 'Anotações do mês', 'Seu caderno livre de ' + Fmt.period(curYm()) + '. Só você vê.')}
        ${it("PendCodes.open('conta')", '🏷️', 'Nomes das contas (verbas)', 'Ex.: 1135001 aparece como Adiantamento Pessoal.')}
        ${it("PendCodes.open('departamento')", '🏢', 'Nomes dos departamentos', 'Ex.: 158121 aparece como Sede.')}
        ${it("PendBackup.save()", '⬇️', 'Baixar backup', 'Arquivo .json com pendências, textos e nomes, sem as imagens.')}
        ${RBAC.can('canSendPend') ? it("PendBackup.pick()", '⬆️', 'Importar backup', 'Aceita o backup do Sistema de Pendências antigo, com valores e imagens.') : ''}</div>`,
        footer: `<button onclick="UI.closeModal()" class="${BTN2}">Fechar</button>` });
    },
  });

  // ═══════════ NOMES DE CONTAS / DEPARTAMENTOS ═══════════
  const PendCodes = {
    async open(kind) {
      await Codes.load(); this.kind = kind;
      const conta = kind === 'conta', can = RBAC.can('canSendPend'), l = Codes.list.filter(c => c.kind === kind).sort((a, b) => a.code.localeCompare(b.code));
      UI.openModal({ title: conta ? '🏷️ Nomes das contas' : '🏢 Nomes dos departamentos', size: 'max-w-lg', body: `<div class="space-y-4">
        ${l.length ? `<div class="divide-y divide-slate-100 border border-slate-200 rounded-xl">${l.map(c => `<div class="flex items-center gap-3 px-3 py-2 text-sm"><code class="bg-slate-100 px-2 py-0.5 rounded text-xs">${esc(c.code)}</code><span class="flex-1 min-w-0 break-words text-slate-700">${esc(c.label)}</span>${can ? `<button onclick="PendCodes.del('${esc(c.id)}')" aria-label="Remover ${esc(c.code)}" class="text-red-600 px-2">✕</button>` : ''}</div>`).join('')}</div>` : '<p class="text-sm text-slate-500">Nenhum nome cadastrado ainda.</p>'}
        ${can ? `<div class="grid grid-cols-2 gap-3"><div><label class="brand-label" for="pc-code">${conta ? 'Conta' : 'Código'}</label><input id="pc-code" class="brand-input" maxlength="80" placeholder="${conta ? '1135001' : '158121'}" /></div><div><label class="brand-label" for="pc-label">Nome exibido</label><input id="pc-label" class="brand-input" maxlength="120" placeholder="${conta ? 'Adiantamento Pessoal' : 'Sede'}" /></div></div>` : ''}</div>`,
        footer: `<button onclick="PendCodes.close()" class="${BTN2}">Fechar</button>${can ? `<button onclick="PendCodes.add()" class="${BTN1}">Adicionar</button>` : ''}` });
    },
    add() {
      return M._guard(async () => {
        const code = val('pc-code'), label = val('pc-label'); if (!code || !label) { UI.toast('Preencha os dois campos', 'warning'); return; }
        await this.put(this.kind, code, label); await this.open(this.kind);
      });
    },
    async put(kind, code, label) {
      if (!(await Schema.ready())) throw new Error(Schema.msg);
      const old = Codes.list.find(c => c.kind === kind && c.code.toLowerCase() === code.toLowerCase());
      if (old) await DB.update('pendency_codes', old.id, { label }); else await DB.insert('pendency_codes', { kind, code, label });
    },
    del(id) { return M._guard(async () => { await DB.delete('pendency_codes', id); await this.open(this.kind); }); },
    async close() { UI.closeModal(); if (S.module === 'pendencias') M.list(); },
  };
  window.PendCodes = PendCodes;

  // ═══════════ ANOTAÇÕES DO MÊS (pessoais) ═══════════
  const PendNotas = {
    async mine() { return (await DB.get('period_notes')).data.filter(n => n.user_id === S.user.id); },
    async open() {
      if (!(await Schema.ready())) { UI.toast(Schema.msg, 'warning', 8000); return; }
      const m = curYm(), n = (await this.mine()).find(x => ym(x.period) === m); this.m = m;
      UI.openModal({ title: '📝 Anotações de ' + Fmt.period(m), size: 'max-w-2xl', body: `<textarea id="pn-text" class="brand-input" style="min-height:45vh" maxlength="50000" placeholder="Caderno livre do mês…">${esc(n?.content || '')}</textarea>`,
        footer: `<button onclick="UI.closeModal()" class="${BTN2}">Cancelar</button><button onclick="PendNotas.save()" class="${BTN1}">Salvar</button>` });
    },
    save() { return M._guard(async () => { await this.put(this.m, $('pn-text').value); UI.closeModal(); UI.toast('Anotações salvas', 'success'); }); },
    async put(m, content) {
      const n = (await this.mine()).find(x => ym(x.period) === m);
      if (n) await DB.update('period_notes', n.id, { content }); else await DB.insert('period_notes', { user_id: S.user.id, period: m + '-01', content });
    },
  };
  window.PendNotas = PendNotas;

  // ═══════════ BACKUP E IMPORTAÇÃO ═══════════
  // Mesmo formato do sistema antigo ({pendencias, anotacoesGerais, deptMap, contaMap}).
  const OLD_ST = { 'Pendente': 'aberta', 'Em Análise': 'em_analise', 'Encerrado': 'resolvida' };
  const okYm = s => /^\d{4}-(0[1-9]|1[0-2])$/.test(s || '');
  // HTML antigo → texto + arquivos embutidos. DOMParser não executa scripts nem carrega imagens.
  function readHtml(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html'), files = [];
    const take = (uri, name) => {
      const m = /^data:([\w.+/-]+)(?:;[\w=.-]+)*;base64,(.+)$/s.exec(uri || ''); if (!m) return;
      try { const b = Uint8Array.from(atob(m[2].replace(/\s/g, '')), c => c.charCodeAt(0)); files.push(new File([b], name, { type: m[1] })); } catch { /* anexo corrompido no backup */ }
    };
    doc.querySelectorAll('script,style').forEach(e => e.remove());
    doc.querySelectorAll('img').forEach((e, i) => { const t = /^data:image\/(\w+)/.exec(e.getAttribute('src') || '')?.[1] || 'jpeg'; take(e.getAttribute('src'), `imagem-${i + 1}.${t === 'jpeg' ? 'jpg' : t}`); e.remove(); });
    doc.querySelectorAll('a[href^="data:"]').forEach(e => { take(e.getAttribute('href'), e.getAttribute('download') || 'arquivo'); e.remove(); });
    doc.querySelectorAll('br').forEach(e => e.replaceWith('\n'));
    doc.querySelectorAll('li').forEach(e => { e.prepend('• '); e.append('\n'); });
    doc.querySelectorAll('div,p').forEach(e => e.prepend('\n'));
    return { text: doc.body.textContent.replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), files };
  }

  const PendBackup = {
    save() {
      return M._guard(async () => {
        const D = await M._fetch(), who = id => D.profiles.find(u => u.id === id)?.full_name || '?', back = { aberta: 'Pendente', em_analise: 'Em Análise' };
        const notes = await Schema.ready() ? await PendNotas.mine() : [], html = t => esc(t).replace(/\n/g, '<br>');
        const map = k => Object.fromEntries(Codes.list.filter(c => c.kind === k).map(c => [c.code, c.label]));
        const out = {
          pendencias: D.pend.map(p => ({
            id: p.import_ref || p.id, titulo: p.subject, conta: p.account_code || '', subconta: p.subaccount || '', departamento: p.department || '', area: p.area || '', status: back[p.status] || 'Encerrado',
            valor: hasAmount(p) ? String(p.amount) : '', mesAbertura: ym(p.accounting_period), mesEncerramento: closedYm(p) || ym(p.due_period) || ym(p.accounting_period),
            anotacoes: (p.messages || []).map(m => `${html(`${who(m.sender_id)}, ${Fmt.datetime(m.created_at)}: ${m.content_text || ''}`)}${atts(m).length ? '<br>' + html('Anexos: ' + atts(m).map(a => a.name).join(', ')) : ''}`).join('<br>'),
            loja: D.projects.find(x => x.id === p.project_id)?.name || '', prioridade: p.priority, atualizadoEm: p.updated_at })),
          anotacoesGerais: Object.fromEntries(notes.map(n => [ym(n.period), html(n.content)])), deptMap: map('departamento'), contaMap: map('conta'),
        };
        download(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }), `pendencias-arf-${new Date().toISOString().slice(0, 10)}.json`);
        UI.toast('Backup baixado (sem as imagens)', 'success');
      });
    },
    pick() { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json'; i.onchange = () => i.files[0] && this.read(i.files[0]); i.click(); },
    async read(file) {
      if (!(await Schema.ready())) { UI.toast(Schema.msg, 'warning', 8000); return; }
      let d; try { d = JSON.parse(await file.text()); } catch { UI.toast('Este arquivo não é um backup válido (.json)', 'error'); return; }
      if (Array.isArray(d)) d = { pendencias: d };
      if (!d || !Array.isArray(d.pendencias)) { UI.toast('Este arquivo não é um backup de pendências', 'error'); return; }
      const D = await M._fetch(), have = new Set(D.pend.flatMap(p => [String(p.id), p.import_ref]).filter(Boolean));
      const all = d.pendencias.filter(x => x && String(x.titulo || '').trim());
      this.d = d; this.news = all.filter(x => !(x.id && have.has(String(x.id))));
      UI.openModal({ title: '⬆️ Importar pendências', size: 'max-w-md', body: `<div class="space-y-3 text-sm text-slate-700">
        <p><b>${this.news.length}</b> ${this.news.length === 1 ? 'pendência nova' : 'pendências novas'} no arquivo${all.length - this.news.length ? ` (${all.length - this.news.length} já ${all.length - this.news.length === 1 ? 'está' : 'estão'} no sistema e não ${all.length - this.news.length === 1 ? 'será repetida' : 'serão repetidas'})` : ''}. Também entram os nomes de contas e departamentos e as anotações dos meses.</p>
        <p>${scoped() ? 'Elas vão para a contabilidade.' : 'Elas ficam só para você. Para mandar a uma loja, abra a pendência e edite.'}</p>
        ${Array.isArray(d.funcionarios) && d.funcionarios.length ? '<p class="text-amber-700">O cadastro de funcionários do arquivo não será importado.</p>' : ''}<p id="pi-prog" class="font-semibold"></p></div>`,
        footer: `<button onclick="UI.closeModal()" class="${BTN2}">Cancelar</button><button id="pi-go" onclick="PendBackup.run()" class="${BTN1}">Importar</button>` });
    },
    run() {
      return M._guard(async () => {
        const b = $('pi-go'); if (b) { b.disabled = true; b.style.opacity = .5; }
        const err = []; let ok = 0, lost = 0;
        for (const [i, x] of this.news.entries()) {
          if ($('pi-prog')) $('pi-prog').textContent = `Importando ${i + 1} de ${this.news.length}…`;
          const open = okYm(x.mesAbertura) ? x.mesAbertura : curYm(), end = okYm(x.mesEncerramento) && x.mesEncerramento >= open ? x.mesEncerramento : open;
          const st = OLD_ST[x.status] || 'aberta', n = x.valor === '' || x.valor == null ? null : Number(x.valor), h = readHtml(x.anotacoes), files = [];
          for (const f of h.files) { try { files.push(await Anexos.prep(f)); } catch { lost++; } }
          const cut = (v, k) => String(v || '').trim().slice(0, k) || null;
          const row = { sender_id: S.user.id, recipient_id: null, ...(scoped() ? { target: 'contabilidade', project_id: myStores()[0] } : { target: 'pessoal', project_id: null }), subject: String(x.titulo).trim().slice(0, 200), status: st, priority: PRIO[x.prioridade] !== undefined ? x.prioridade : 'normal',
            accounting_period: open + '-01', amount: Number.isFinite(n) && n >= 0 ? round2(n) : null, account_code: cut(x.conta, 60), subaccount: cut(x.subconta, 60), department: cut(x.departamento, 80), area: AREAS.includes(x.area) ? x.area : null,
            due_period: end + '-01', closed_period: st === 'resolvida' ? end + '-01' : null, import_ref: x.id ? String(x.id).slice(0, 80) : null };
          try { await M._create(row, h.text.slice(0, 8000), files); ok++; }
          catch (e) { if (e.created) ok++; err.push(`${row.subject}: ${e.message}`); }
        }
        await Codes.load();
        const have = new Set((await PendNotas.mine()).map(n => ym(n.period)));
        try {
          for (const [kind, map] of [['conta', this.d.contaMap], ['departamento', this.d.deptMap]]) for (const [c, l] of Object.entries(map || {})) if (c.trim() && String(l).trim() && !Codes.list.some(y => y.kind === kind && y.code.toLowerCase() === c.trim().toLowerCase())) await PendCodes.put(kind, c.trim().slice(0, 80), String(l).trim().slice(0, 120));
          for (const [m, h] of Object.entries(this.d.anotacoesGerais || {})) if (okYm(m) && !have.has(m)) { const r = readHtml(h); lost += r.files.length; if (r.text) await PendNotas.put(m, r.text.slice(0, 50000)); }
        } catch (e) { err.push(e.message); }
        await M._after();
        UI.openModal({ title: 'Importação concluída', size: 'max-w-md', body: `<div class="space-y-2 text-sm text-slate-700"><p>✅ ${plural(ok, 'pendência importada', 'pendências importadas')}.</p>${lost ? `<p class="text-amber-700">${plural(lost, 'arquivo não pôde ser importado', 'arquivos não puderam ser importados')} (tipo ou tamanho não aceito, ou imagem das anotações do mês).</p>` : ''}${err.length ? `<div class="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-700 max-h-48 overflow-y-auto">${err.map(esc).join('<br>')}</div>` : ''}</div>`, footer: `<button onclick="UI.closeModal()" class="${BTN1}">Fechar</button>` });
      });
    },
  };
  window.PendBackup = PendBackup;

  // ═══════════ RELATÓRIO ═══════════
  // Dois modelos com o mesmo visual do sistema antigo (pendencias-contabeis.html):
  //   gerente  = linguagem simples, uma folha por loja, separado pelo que a loja precisa fazer
  //   contabil = completo, por conta/departamento, como o relatório antigo
  const TEMAS = {
    azul:    { claro: '#0369a1', escuro: '#38bdf8', bg: '#f0f9ff' },
    verde:   { claro: '#047857', escuro: '#34d399', bg: '#f0fdf4' },
    laranja: { claro: '#b45309', escuro: '#fbbf24', bg: '#fffbeb' },
    roxo:    { claro: '#6d28d9', escuro: '#a78bfa', bg: '#f5f3ff' },
    cinza:   { claro: '#475569', escuro: '#cbd5e1', bg: '#f8fafc' },
  };
  const REL_ST = {
    '':         { contabil: 'Ativas no mês',     gerente: 'Tudo do mês',                f: FILTERS.ativas.f },
    abertas:    { contabil: 'Não encerradas',    gerente: 'Só o que não foi resolvido', f: openIn },
    acumuladas: { contabil: 'Acumuladas',        gerente: 'Só as de meses anteriores',  f: FILTERS.acumuladas.f },
    enc:        { contabil: 'Encerradas no mês', gerente: 'Só as resolvidas no mês',    f: FILTERS.encerradas.f },
    mes:        { contabil: 'Abertas no mês',    f: FILTERS.mes.f },
    aberta:     { contabil: 'Só “Aberta”',       f: (p, m) => openIn(p, m) && p.status === 'aberta' },
    em_analise: { contabil: 'Só “Em análise”',   f: (p, m) => openIn(p, m) && p.status === 'em_analise' },
  };
  const REL_GRUPO = { conta: 'Conta → Departamento', dept: 'Departamento → Conta', loja: 'Loja → Conta' };
  const REL_CFG = ['pr-modelo', 'pr-org', 'pr-de', 'pr-sig', 'pr-cargo', 'pr-title', 'pr-obs', 'pr-tema', 'pr-fundo'];
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const mesLongo = k => { const [y, m] = k.split('-'); return MESES[m - 1] ? `${MESES[m - 1]} de ${y}` : k; };
  const lojaNome = n => /^loja\b/i.test(n) ? n : 'Loja ' + n;
  const groupBy = (list, f) => {
    const o = new Map();
    list.forEach(p => { const k = f(p); if (!o.has(k)) o.set(k, []); o.get(k).push(p); });
    return [...o].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
  };

  // ── Situação de cada pendência no mês do relatório ──
  const acumulada = (p, m) => FILTERS.acumuladas.f(p, m);
  const atrasada = (p, m) => openIn(p, m) && !!p.due_period && ym(p.due_period) < m;
  // Quem precisa agir: a loja, a contabilidade ou ninguém (já resolvida)
  const etapa = (p, m) => !openIn(p, m) ? 'feita' : targetOf(p) === 'contabilidade' || p.status === 'em_analise' ? 'contab' : 'loja';
  function situacao(p, m, modelo) {
    if (!openIn(p, m)) return p.status === 'cancelada' ? ['Cancelada', 'n'] : [modelo === 'gerente' ? 'Resolvida' : 'Encerrada', 'e'];
    if (modelo === 'gerente') {
      if (etapa(p, m) === 'contab') return ['Com a contabilidade', 'n'];
      return atrasada(p, m) ? ['Atrasada', 'a'] : ['Para resolver', 'p'];
    }
    return acumulada(p, m) ? ['Acumulada', 'a'] : p.status === 'em_analise' ? ['Em análise', 'n'] : ['Aberta', 'p'];
  }

  // ── Documento (HTML pronto para imprimir) ──
  // o = { modelo, mes, grupo, filtros, org, de, para, sig, cargo, title, obs, tema, escuro, notas, resumo, area, assina, ajuda, parcial, total, urls, store, who }
  const PendDoc = {
    css(o) {
      const t = TEMAS[o.tema] || TEMAS.azul, ac = o.escuro ? t.escuro : t.claro;
      const P = o.escuro
        ? { bg: '#0f172a', card: '#1e293b', sub: '#182235', bd: '#334155', tx: '#f8fafc', mu: '#94a3b8', so: '#cbd5e1', hd: '#13263b', chip: '#0f172a', red: '#f87171', amb: '#fbbf24', grn: '#34d399', ind: '#a5b4fc', b: { p: '#4a3a12;color:#fcd34d', e: '#0f4a3c;color:#6ee7b7', a: '#5b2529;color:#fca5a5', n: '#2f3568;color:#c7d2fe' } }
        : { bg: '#ffffff', card: '#ffffff', sub: '#f8fafc', bd: '#e2e8f0', tx: '#0f172a', mu: '#64748b', so: '#334155', hd: t.bg, chip: '#ffffff', red: '#dc2626', amb: '#b45309', grn: '#047857', ind: '#4338ca', b: { p: '#fef3c7;color:#92400e', e: '#d1fae5;color:#065f46', a: '#fee2e2;color:#991b1b', n: '#e0e7ff;color:#3730a3' } };
      return `
*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@page{size:A4;margin:0}
html,body{background:${P.bg}}
body{font:13px/1.45 "Segoe UI",Roboto,Arial,sans-serif;color:${P.tx};max-width:210mm;margin:0 auto;overflow-wrap:anywhere}
table.pg{width:100%;border-collapse:collapse;table-layout:fixed}.pg+.pg{break-before:page}.sp{height:12mm}td.ct{padding:0 14mm;vertical-align:top}
.mu{color:${P.mu}}.nw{white-space:nowrap}
.top{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-bottom:10px;border-bottom:4px solid ${ac}}
.org{font-size:18px;font-weight:800;color:${ac}}.org+div,.top .dt{font-size:12px;color:${P.mu}}.dt{text-align:right}.dt b{color:${P.tx}}
.band{background:${P.hd};border-left:5px solid ${ac};border-radius:0 6px 6px 0;padding:12px 18px;margin:14px 0}
.band h1{font-size:19px;line-height:1.25}.band p{font-size:12px;color:${P.mu};margin-top:4px;line-height:1.7}.band p b{color:${P.so}}
.band .fala{font-size:15px;color:${P.tx};line-height:1.5;margin-top:6px}.fala b{color:${P.tx}!important}
.rt{display:flex;gap:12px;margin-bottom:14px}.rt div{flex:1;border:1px solid ${P.bd};border-radius:6px;background:${P.sub};padding:9px 14px;font-weight:600;font-size:14px}
.lb{display:block;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:${ac};margin-bottom:2px}
.kp{display:flex;border:1px solid ${P.bd};border-radius:8px;background:${P.card};margin-bottom:16px;break-inside:avoid}
.kp div{flex:1;text-align:center;padding:10px 4px;overflow-wrap:normal;border-right:1px solid ${P.bd}}.kp div:last-child{border-right:0}.kp div.w{flex:1.8}
.kp b{display:block;font-size:22px;line-height:1.25;white-space:nowrap}.kp .w b{font-size:15px;line-height:27px;color:${ac}}.kp span{display:block;font-size:9.5px;text-transform:uppercase;color:${P.mu}}
.gr .kp span{font-size:12px;text-transform:none}.gr .kp b{font-size:26px}.gr .kp .w b{font-size:20px;line-height:32px}
.red{color:${P.red}}.amb{color:${P.amb}}.grn{color:${P.grn}}.ind{color:${P.ind}}
h2{font-size:12px;text-transform:uppercase;letter-spacing:.5px;color:${P.so};border-bottom:1px solid ${P.bd};padding-bottom:4px;margin:0 0 10px;break-after:avoid}
.gr h2{font-size:16px;text-transform:none;letter-spacing:0;color:${P.tx};border:0;border-left:5px solid ${ac};padding:1px 0 1px 10px;margin-top:20px}.gr h2 small{display:block;font-size:12px;font-weight:400;color:${P.mu}}
.gr h2.red{border-color:${P.red};color:${P.tx}}.gr h2.ind{border-color:${P.ind};color:${P.tx}}.gr h2.grn{border-color:${P.grn};color:${P.tx}}
.ar{width:100%;border-collapse:collapse;margin-bottom:18px;font-size:12.5px;break-inside:avoid}.ar th,.ar td{border:1px solid ${P.bd};padding:6px 10px;text-align:left}.ar th{background:${P.hd};color:${ac}}.ar tr:nth-child(odd) td{background:${P.sub}}
.ar th:nth-child(2),.ar td:nth-child(2){text-align:center}.ar th:nth-child(3),.ar td:nth-child(3){text-align:right}.ar td:nth-child(3){font-weight:600;color:${ac}}
.g{margin-bottom:16px}.gh{display:flex;justify-content:space-between;align-items:center;gap:10px;background:${P.hd};border:1px solid ${P.bd};border-radius:8px;padding:9px 14px;margin-bottom:6px;break-after:avoid;break-inside:avoid}.gh strong{font-size:15px;color:${ac}}
.tg{font-size:10px;font-weight:700;text-transform:uppercase;border:1px solid;border-radius:3px;padding:1px 6px;margin-right:6px;color:${ac}}.dh .tg{color:${P.mu}}
.vb,.cb{border:1px solid ${ac};border-radius:10px;padding:1px 9px;font-size:11.5px;font-weight:700;white-space:nowrap;color:${ac};margin-left:6px}.cb{background:${ac};color:${P.chip}}
.db{border:1px solid ${P.bd};border-radius:8px;background:${P.card};margin-bottom:6px;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.dh{display:flex;justify-content:space-between;gap:10px;background:${P.sub};border-bottom:1px solid ${P.bd};border-radius:7px 7px 0 0;padding:7px 14px;font-size:12.5px;font-weight:700;color:${P.so};break-after:avoid;break-inside:avoid}
.it{display:flex;gap:10px;padding:10px 14px;border-bottom:1px solid ${P.bd}}.it:last-child{border-bottom:0}.it.k{break-inside:avoid}
.nr{color:${P.mu};font-size:12px;min-width:16px;text-align:right;padding-top:2px}.bo{flex:1;min-width:0}.hl{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;break-inside:avoid;break-after:avoid}.hl strong{font-size:14.5px}.vl{font-weight:700;color:${ac};white-space:nowrap}
.bd{display:inline-block;border-radius:4px;padding:2px 8px;font-size:11.5px;font-weight:700;white-space:nowrap}${Object.entries(P.b).map(([k, v]) => `.bd.${k}{background:${v}}`).join('')}
.mt{font-size:12px;color:${P.mu};margin-top:3px}.mt .bd{margin-right:6px}
.gr .it{border:1px solid ${P.bd};border-radius:8px;background:${P.card};margin-bottom:8px;padding:12px 14px}.gr .hl strong{font-size:16px}.gr .vl{font-size:17px;color:${P.tx}}.gr .mt{font-size:13px;margin-top:5px;color:${P.so}}.gr .nr{font-size:15px;font-weight:700}
.an{margin-top:9px;padding:9px 12px;background:${P.sub};border-left:3px solid ${ac};border-radius:6px;color:${P.so};font-size:13px;line-height:1.55}.an .qm{font-size:11.5px;color:${P.mu}}
.an img{display:block;max-width:100%;max-height:75mm;margin:7px 0 3px;border:1px solid ${P.bd};border-radius:4px;break-inside:avoid}
.bx{background:${P.hd};border:1px solid ${P.bd};border-left:4px solid ${ac};border-radius:6px;padding:11px 16px;margin:16px 0;break-inside:avoid;line-height:1.6}.bx ol{margin-left:18px}
.wn{border:1px solid #f59e0b;border-radius:6px;padding:9px 14px;margin-bottom:14px;background:${o.escuro ? '#3b2f12' : '#fffbeb'};color:${o.escuro ? '#fcd34d' : '#92400e'}}
.ft{display:flex;justify-content:space-between;align-items:flex-end;gap:30px;margin-top:20px;border-top:1px solid ${P.bd};padding-top:12px;break-inside:avoid;break-before:avoid;font-size:12px}.sg{width:300px}.sg i{display:block;border-bottom:1px solid ${P.mu};height:30px;margin-bottom:4px}
.bar{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:14px;flex-wrap:wrap;background:${P.bg};border-bottom:1px solid ${P.bd};padding:12px 14mm;font-size:12.5px;color:${P.mu}}.bar button{background:${ac};color:${P.chip};border:0;border-radius:6px;padding:11px 22px;font:600 14px/1 inherit;font-family:inherit;cursor:pointer}
@media print{.bar{display:none}body{max-width:none}}
@media screen and (max-width:640px){td.ct{padding:0 14px}.bar{padding:12px 14px}.sp{height:14px}.kp{flex-wrap:wrap}.kp div,.kp div.w{flex:1 0 33%;border-right:0}.rt{flex-direction:column}}`;
    },

    topo(o, title, fala) {
      const linha = Object.entries(o.filtros).filter(x => x[1]).map(([k, v]) => `<span class="nw">${k}: <b>${esc(v)}</b></span>`).join(' &nbsp;|&nbsp; ');
      return `<div class="top"><div><div class="org">${esc(o.org)}</div><div>${esc(o.de)}</div></div><div class="dt">Gerado em<br><b>${new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</b></div></div>
<div class="band"><h1>${esc(title)}</h1>${fala ? `<p class="fala">${fala}</p>` : ''}${linha ? `<p>${linha}</p>` : ''}</div>`;
    },
    paraDe(o, para) {
      return para || o.de ? `<div class="rt">${para ? `<div><span class="lb">Para</span>${esc(para)}</div>` : ''}${o.de ? `<div><span class="lb">De</span>${esc(o.de)}</div>` : ''}</div>` : '';
    },
    cards: list => `<div class="kp">${list.map(([n, l, c]) => `<div class="${c === 'w' ? 'w' : ''}"><b class="${c || ''}">${n}</b><span>${l}</span></div>`).join('')}</div>`,
    notas(o, p) {
      if (!o.notas) return '';
      return (p.messages || []).map(x => {
        const at = atts(x), txt = at.length && x.content_text === '📎 Anexo' ? '' : esc(x.content_text || '').replace(/\n/g, '<br>');
        const quem = [o.who(x.sender_id), x.created_at && Fmt.date(x.created_at)].filter(Boolean).join(', ');
        return `<div class="an"><div class="qm">${esc(quem)}</div>${txt}${at.map(a => isImg(a) && o.urls[a.path] ? `<img src="${esc(o.urls[a.path])}" alt="${esc(a.name)}">` : `<div class="mu">📎 ${esc(a.name)} (abra pelo sistema)</div>`).join('')}</div>`;
      }).join('');
    },
    badge(o, p) { const [t, c] = situacao(p, o.mes, o.modelo); return `<span class="bd ${c}">${t}</span>`; },
    // Item com até uma imagem fica inteiro na mesma folha; com mais, pode continuar na próxima
    item(o, p, n, meta) {
      const curto = !o.notas || allAtts(p).filter(isImg).length < 2;
      return `<div class="it${curto ? ' k' : ''}"><span class="nr">${n + 1}.</span><div class="bo"><div class="hl"><strong>${esc(p.subject)}</strong><span class="vl">${hasAmount(p) ? Fmt.money(p.amount) : ''}</span></div><div class="mt">${this.badge(o, p)}${meta.filter(Boolean).map(esc).join(' · ')}</div>${this.notas(o, p)}</div></div>`;
    },
    fim(o) {
      return `${o.obs ? `<div class="bx"><span class="lb">Observações</span>${esc(o.obs).replace(/\n/g, '<br>')}</div>` : ''}
${o.assina ? `<div class="ft"><div class="sg"><b>${esc(o.sig || 'Responsável da contabilidade')}</b><div class="mu">${esc(o.cargo)}</div><i></i><span class="mu">Assinatura &nbsp;&nbsp;&nbsp; Data: ___/___/______</span></div><div class="dt mu">${esc(o.org)}<br>${esc(o.de)}</div></div>` : ''}`;
    },

    // Uma folha (ou mais) por loja, sem dados das outras
    gerente(o, items) {
      const m = o.mes;
      return groupBy(items, p => p.project_id).map(([id, l]) => [lojaNome(o.store(id) || '?'), l]).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR')).map(([loja, l]) => {
        const de = k => l.filter(p => etapa(p, m) === k).sort((a, b) => atrasada(b, m) - atrasada(a, m) || (PRIO[a.priority] ?? 9) - (PRIO[b.priority] ?? 9) || (Number(b.amount) || 0) - (Number(a.amount) || 0));
        const fazer = de('loja'), contab = de('contab'), feitas = de('feita'), late = fazer.filter(p => atrasada(p, m)).length;
        const fala = fazer.length
          ? `A loja tem <b>${plural(fazer.length, 'pendência', 'pendências')}</b> para resolver${sum(fazer) ? `, somando <b class="nw">${Fmt.money(sum(fazer))}</b>` : ''}.${late ? ` <b>${late === 1 ? 'Uma já passou' : late + ' já passaram'} do prazo.</b>` : ''}`
          : contab.length ? 'A loja não precisa fazer nada agora. As pendências abaixo estão com a contabilidade.' : 'Não há nada para a loja resolver neste relatório.';
        const meta = p => {
          const e = etapa(p, m), due = p.due_period && mesLongo(ym(p.due_period));
          return [e === 'feita' ? `${p.status === 'cancelada' ? 'Cancelada' : 'Resolvida'} em ${mesLongo(closedYm(p))}` : due && (e === 'loja' ? `Prazo: ${due}` : `Previsão: ${due}`), `Aberta em ${mesLongo(ym(p.accounting_period))}`, p.priority === 'urgente' && e === 'loja' && 'URGENTE'];
        };
        const parte = (list, t, s, c) => list.length ? `<h2 class="${c}">${t} (${list.length})<small>${s}</small></h2>${list.map((p, n) => this.item(o, p, n, meta(p))).join('')}` : '';
        return `${this.topo(o, `${o.title || 'Pendências'} · ${loja} · ${mesLongo(m)}`, fala)}${this.paraDe(o, o.para || `Gerente da ${loja}`)}
${o.resumo ? this.cards([[fazer.length, 'Para resolver', 'red'], [late, 'Passaram do prazo', 'amb'], [contab.length, 'Com a contabilidade', 'ind'], [feitas.length, 'Já resolvidas', 'grn'], ...(sum(fazer) ? [[Fmt.money(sum(fazer)), 'Valor para resolver', 'w']] : [])]) : ''}
${parte(fazer, 'O que a loja precisa resolver', 'Comece pelas primeiras: as atrasadas vêm no topo.', 'red')}
${o.ajuda && fazer.length ? '<div class="bx"><span class="lb">Como resolver</span><ol><li>Abra o sistema e entre em <b>Pendências</b>.</li><li>Toque na pendência, escreva a resposta e anexe a foto ou o documento pedido.</li><li>Toque em <b>Já foi resolvido</b>. Se ainda faltar algo, toque em <b>Enviar comentário</b>.</li></ol></div>' : ''}
${parte(contab, 'Com a contabilidade', 'A loja não precisa fazer nada por enquanto.', 'ind')}
${parte(feitas, 'Já resolvidas', 'Não precisa fazer mais nada nestas.', 'grn')}
${this.fim(o)}`;
      });
    },

    contabil(o, items) {
      const m = o.mes, cnt = f => items.filter(f).length, aberta = p => openIn(p, m);
      const fC = ['Conta', p => Codes.conta(p.account_code) || '(sem conta)'], fD = ['Departamento', p => Codes.dept(p.department) || '(sem departamento)'], fL = ['Loja', p => o.store(p.project_id) || '(sem loja)'];
      const [g1, g2] = { conta: [fC, fD], dept: [fD, fC], loja: [fL, fC] }[o.grupo];
      const itens = n => plural(n, 'item', 'itens'), money = l => sum(l) ? Fmt.money(sum(l)) : '';
      const meta = p => [p.area, p.subaccount && 'Subconta ' + p.subaccount, o.grupo !== 'loja' && o.store(p.project_id), 'Abertura ' + Fmt.period(ym(p.accounting_period)), aberta(p) ? p.due_period && 'Previsão ' + Fmt.period(ym(p.due_period)) : 'Encerrada em ' + Fmt.period(closedYm(p))];
      return [`${this.topo(o, o.title || 'Relatório de Pendências Contábeis')}
${o.parcial && items.length < o.total ? `<div class="wn"><b>Exportação parcial:</b> este documento traz <b>${items.length}</b> de <b>${o.total}</b> pendências do filtro.</div>` : ''}${this.paraDe(o, o.para)}
${o.resumo ? this.cards([[items.length, 'Itens'], [cnt(p => aberta(p) && p.status !== 'em_analise'), 'Abertas', 'red'], [cnt(p => aberta(p) && p.status === 'em_analise'), 'Em análise', 'amb'], [cnt(p => !aberta(p)), 'Encerradas', 'grn'], [cnt(p => acumulada(p, m)), 'Acumuladas', 'red'], [new Set(items.map(fC[1])).size, 'Contas'], [new Set(items.map(fD[1])).size, 'Deptos'], ...(sum(items) ? [[Fmt.money(sum(items)), 'Valor total', 'w']] : [])]) : ''}
${o.area ? `<h2>Distribuição por área</h2><table class="ar"><tr><th>Área</th><th>Itens</th><th>Valor</th></tr>${groupBy(items, p => p.area || '(sem área)').map(([k, l]) => `<tr><td>${esc(k)}</td><td>${l.length}</td><td>${money(l) || '–'}</td></tr>`).join('')}</table>` : ''}
<h2>Pendências</h2>${groupBy(items, g1[1]).map(([k, l]) => `<div class="g"><div class="gh"><div><span class="tg">${g1[0]}</span><strong>${esc(k)}</strong></div><div class="nw">${money(l) ? `<span class="vb">${money(l)}</span>` : ''}<span class="cb">${itens(l.length)}</span></div></div>${groupBy(l, g2[1]).map(([k2, l2]) => `<div class="db"><div class="dh"><div><span class="tg">${g2[0]}</span>${esc(k2)}</div><div class="nw">${money(l2)} &nbsp;<span class="mu">${itens(l2.length)}</span></div></div>${l2.map((p, n) => this.item(o, p, n, meta(p))).join('')}</div>`).join('')}</div>`).join('')}
${this.fim(o)}`];
    },

    // O nome sugerido do PDF vem do <title>
    html(o, items) {
      const lojas = [...new Set(items.map(p => o.store(p.project_id)))], nome = [o.modelo === 'gerente' ? 'Pendências' : o.title || 'Relatório de Pendências', lojas.length === 1 && lojas[0], Fmt.period(o.mes).replace('/', '-')].filter(Boolean).join(' - ');
      const folha = c => `<table class="pg"><thead><tr><td><div class="sp"></div></td></tr></thead><tbody><tr><td class="ct">${c}</td></tr></tbody><tfoot><tr><td><div class="sp"></div></td></tr></tfoot></table>`;
      return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(nome)}</title><style>${this.css(o)}</style></head><body class="${o.modelo === 'gerente' ? 'gr' : ''}">
${o.previa ? '' : '<div class="bar"><button onclick="print()">🖨️ Imprimir / Salvar como PDF</button><span>Para gerar o arquivo, escolha “Salvar como PDF” no lugar da impressora.</span></div>'}${this[o.modelo](o, items).map(folha).join('')}</body></html>`;
    },
  };

  const PendRel = {
    off: new Set(), items: [], semLoja: 0, _t: 0,
    cfg() { try { return JSON.parse(localStorage.getItem('arf_pend_rel') || '{}'); } catch { return {}; } },
    modelo: () => val('pr-modelo') || 'gerente',

    async open() {
      const D = await M._fetch(), c = this.cfg(); this.off = new Set();
      const loja = M.v.loja || (D.projects.length === 1 ? D.projects[0].id : '');
      const inp = (id, l, ph = '', v = c[id] || '') => `<div><label class="brand-label" for="${id}">${l}</label><input id="${id}" class="brand-input" maxlength="160" placeholder="${esc(ph)}" value="${esc(v)}" /></div>`;
      const sel = (id, l, os, cls = '') => `<div class="${cls}"><label class="brand-label" for="${id}">${l}</label><select id="${id}" class="brand-input">${os}</select></div>`;
      const chk = (id, l, cls = '') => `<label class="flex items-center gap-2 text-sm text-slate-700 ${cls}"><input type="checkbox" id="${id}" /> ${l}</label>`;
      const nav = (d, t, l) => `<button type="button" onclick="PendRel.month(${d})" aria-label="${l}" class="px-3 border border-slate-300 rounded-lg text-slate-600 hover:bg-slate-50">${t}</button>`;
      UI.openModal({ title: '📊 Relatório de pendências', size: 'max-w-6xl', body: `<div class="grid grid-cols-1 lg:grid-cols-2 gap-5" oninput="PendRel.changed(event)">
        <div class="space-y-4 min-w-0">
          <div class="grid grid-cols-2 gap-2" role="group" aria-label="Modelo do relatório">${[['gerente', '🏪 Para o gerente', 'Simples, com o que a loja precisa fazer'], ['contabil', '📒 Contábil completo', 'Por conta, departamento e área']].map(([k, t, s]) => `<button type="button" id="pr-m-${k}" onclick="PendRel.setModel('${k}')" class="text-left border border-slate-200 rounded-xl p-3 hover:bg-slate-50"><span class="block text-sm font-semibold text-slate-800">${t}</span><span class="block text-xs text-slate-500">${s}</span></button>`).join('')}</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class="brand-label" for="pr-mes">Competência</label><div class="flex gap-1">${nav(-1, '‹', 'Mês anterior')}<input id="pr-mes" type="month" class="brand-input flex-1 min-w-0" value="${curYm()}" />${nav(1, '›', 'Próximo mês')}</div></div>
            ${sel('pr-loja', 'Loja', (D.projects.length === 1 ? '' : '<option value="">Todas</option>') + D.projects.map(x => opt(x.id, x.name, loja)).join(''))}
            ${sel('pr-st', 'Situação', '')}
            ${sel('pr-area', 'Área', '<option value="">Todas</option>' + AREAS.map(a => opt(a, a)).join(''), 'pr-cont')}
            <div class="pr-cont">${inp('pr-conta', 'Conta', 'Todas', '')}</div><div class="pr-cont">${inp('pr-dept', 'Departamento', 'Todos', '')}</div>
            ${sel('pr-grupo', 'Agrupar por', Object.entries(REL_GRUPO).map(([k, v]) => opt(k, v)).join(''), 'pr-cont')}
          </div>
          <div id="pr-list"></div>
          <details class="border border-slate-200 rounded-xl p-4"><summary class="text-sm font-semibold text-slate-700 cursor-pointer">Personalizar o documento</summary>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">${inp('pr-org', 'Empresa', this.orgPadrao())}${inp('pr-title', 'Título')}${inp('pr-de', 'De (remetente)', 'Contabilidade')}${inp('pr-para', 'Para (destinatário)', '', '')}${inp('pr-sig', 'Quem assina')}${inp('pr-cargo', 'Cargo')}
              ${sel('pr-tema', 'Cor', Object.keys(TEMAS).map(t => opt(t, t[0].toUpperCase() + t.slice(1), c['pr-tema'] || 'azul')).join(''))}${sel('pr-fundo', 'Fundo', opt('claro', 'Claro (melhor para imprimir)', c['pr-fundo']) + opt('escuro', 'Escuro', c['pr-fundo']))}
              <div class="sm:col-span-2"><label class="brand-label" for="pr-obs">Observações finais</label><textarea id="pr-obs" class="brand-input h-16" maxlength="2000" placeholder="Ex.: Favor regularizar até o fechamento do mês.">${esc(c['pr-obs'] || '')}</textarea></div>
              ${chk('pr-o-an', 'Mensagens e imagens')}${chk('pr-o-res', 'Resumo com totais')}${chk('pr-o-sig', 'Linha de assinatura')}${chk('pr-o-aju', 'Explicar como resolver', 'pr-ger')}${chk('pr-o-area', 'Distribuição por área', 'pr-cont')}${chk('pr-o-parc', 'Avisar se nem todos os itens foram incluídos', 'pr-cont')}</div></details>
        </div>
        <div class="min-w-0"><input type="hidden" id="pr-modelo" value="${c['pr-modelo'] === 'contabil' ? 'contabil' : 'gerente'}" /><p class="brand-label">Prévia do documento</p><div id="pr-prev" class="border border-slate-200 rounded-xl overflow-y-auto bg-slate-100" style="height:62vh"></div></div></div>`,
        footer: `<button onclick="UI.closeModal()" class="${BTN2}">Fechar</button><button onclick="PendRel.print()" class="${BTN1}">🖨️ Imprimir / Salvar PDF</button>` });
      this.setModel(this.modelo());
    },

    orgPadrao: () => $('brand-login-name')?.textContent.trim() || 'ARF Gestão Contábil',
    setModel(k) {
      const g = k === 'gerente', st = val('pr-st'); $('pr-modelo').value = k;
      ['gerente', 'contabil'].forEach(x => { const b = $('pr-m-' + x); b.setAttribute('aria-pressed', x === k); b.style.cssText = x === k ? 'border-color:#0F2D4E;box-shadow:0 0 0 1px #0F2D4E;background:#f0f9ff' : ''; });
      document.querySelectorAll('#modal-body .pr-cont').forEach(e => { e.style.display = g ? 'none' : ''; });
      document.querySelectorAll('#modal-body .pr-ger').forEach(e => { e.style.display = g ? '' : 'none'; });
      $('pr-st').innerHTML = Object.entries(REL_ST).filter(([, v]) => v[k]).map(([id, v]) => opt(id, v[k], st)).join('');
      $('pr-title').placeholder = g ? 'Pendências' : 'Relatório de Pendências Contábeis';
      $('pr-para').placeholder = g ? 'Gerente da loja' : 'Ex.: Recursos Humanos';
      ['pr-o-res', 'pr-o-sig', 'pr-o-aju', 'pr-o-area'].forEach(id => { $(id).checked = true; });
      $('pr-o-an').checked = g;
      this.list();
    },
    month(d) {
      const [y, m] = (val('pr-mes') || curYm()).split('-').map(Number), n = new Date(y, m - 1 + d, 1);
      $('pr-mes').value = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0'); this.list();
    },
    changed(e) {
      if (e.target.dataset.sel) return;
      if (['pr-mes', 'pr-loja', 'pr-st', 'pr-area', 'pr-conta', 'pr-dept', 'pr-grupo'].includes(e.target.id)) this.list(); else this.preview();
    },
    store: id => M._D.projects.find(x => x.id === id)?.name || '',

    list() {
      const g = this.modelo() === 'gerente', m = val('pr-mes') || curYm(), lj = val('pr-loja'), has = (id, ...v) => g || !val(id) || v.join(' ').toLowerCase().includes(val(id).toLowerCase());
      const todas = M._D.pend.filter(p => REL_ST[val('pr-st')].f(p, m) && (!lj || p.project_id === lj) && (g || !val('pr-area') || p.area === val('pr-area'))
        && has('pr-conta', p.account_code || '', Codes.conta(p.account_code)) && has('pr-dept', p.department || '', Codes.dept(p.department)));
      // Sem loja (pessoal ou antiga) não vai para gerente
      this.items = (g ? todas.filter(p => this.store(p.project_id)) : todas).sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));
      this.semLoja = todas.length - this.items.length;
      const chave = g ? p => this.store(p.project_id) : { conta: p => Codes.conta(p.account_code) || '(sem conta)', dept: p => Codes.dept(p.department) || '(sem departamento)', loja: p => this.store(p.project_id) || '(sem loja)' }[val('pr-grupo')];
      this.groups = groupBy(this.items, chave);
      const cor = { a: 'bg-red-100 text-red-800', p: 'bg-amber-100 text-amber-800', e: 'bg-emerald-100 text-emerald-800', n: 'bg-blue-100 text-blue-800' };
      const linha = p => { const [t, k] = situacao(p, m, this.modelo()); return `<label class="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50"><input type="checkbox" data-sel="1" ${this.off.has(p.id) ? '' : 'checked'} onchange="PendRel.toggle('${esc(p.id)}',this.checked)" /><span class="flex-1 min-w-0"><span class="block text-slate-800 truncate">${esc(p.subject)}</span><span class="text-xs font-semibold px-1.5 rounded ${cor[k]}">${t}</span></span><span class="font-semibold text-slate-700 whitespace-nowrap">${hasAmount(p) ? Fmt.money(p.amount) : ''}</span></label>`; };
      $('pr-list').innerHTML = (!this.items.length ? '<p class="text-sm text-slate-500 text-center py-6">Nenhuma pendência com esses filtros.</p>'
        : `<div class="flex items-center gap-2 mb-2 flex-wrap text-xs"><button type="button" onclick="PendRel.all(1)" class="text-blue-600 hover:underline">Marcar todas</button><button type="button" onclick="PendRel.all(0)" class="text-blue-600 hover:underline">Desmarcar todas</button><button type="button" onclick="PendRel.all(-1)" class="text-blue-600 hover:underline">Inverter</button><span id="pr-count" class="ml-auto font-semibold text-slate-600"></span></div>
          <div class="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-64 overflow-y-auto">${this.groups.map(([k, l], i) => `<label class="flex items-center gap-3 px-3 py-2 text-xs font-bold text-slate-600 bg-slate-50 cursor-pointer"><input type="checkbox" data-sel="1" ${l.every(p => this.off.has(p.id)) ? '' : 'checked'} onchange="PendRel.toggleGroup(${i},this.checked)" /><span class="flex-1 min-w-0 truncate">${esc(k)}</span><span>${l.length}</span></label>${l.map(linha).join('')}`).join('')}</div>`)
        + (g && this.groups.length > 1 ? '<p class="text-xs text-amber-700 mt-2">⚠️ Este PDF tem uma parte por loja. Para enviar a um gerente, escolha a loja dele acima, assim ele não vê as outras.</p>' : '')
        + (this.semLoja ? `<p class="text-xs text-slate-500 mt-2">${plural(this.semLoja, 'pendência sem loja ficou', 'pendências sem loja ficaram')} de fora. Use o modelo contábil para ver.</p>` : '');
      this.count();
    },
    chosen() { return this.items.filter(p => !this.off.has(p.id)); },
    count() { const c = this.chosen(); if ($('pr-count')) $('pr-count').textContent = `${c.length} de ${this.items.length} · ${Fmt.money(sum(c))}`; this.preview(); },
    mark(p, on) { if (on) this.off.delete(p.id); else this.off.add(p.id); },
    toggle(id, on) { this.mark({ id }, on); this.keepScroll(); },
    toggleGroup(i, on) { this.groups[i][1].forEach(p => this.mark(p, on)); this.keepScroll(); },
    all(v) { this.items.forEach(p => this.mark(p, v === 1 || (v === -1 && this.off.has(p.id)))); this.keepScroll(); },
    keepScroll() { const box = () => $('pr-list').querySelector('.overflow-y-auto'), y = box()?.scrollTop || 0; this.list(); if (box()) box().scrollTop = y; },

    async doc(previa) {
      const on = id => $(id).checked, modelo = this.modelo(), g = modelo === 'gerente', items = this.chosen(), notas = on('pr-o-an');
      const o = {
        previa, modelo, mes: val('pr-mes') || curYm(), grupo: val('pr-grupo'), total: this.items.length,
        filtros: g ? {} : { 'Competência': Fmt.period(val('pr-mes') || curYm()), 'Situação': REL_ST[val('pr-st')].contabil, 'Loja': this.store(val('pr-loja')) || 'Todas', 'Conta': val('pr-conta') || 'Todas', 'Departamento': val('pr-dept') || 'Todos', 'Área': val('pr-area') || 'Todas', 'Agrupamento': REL_GRUPO[val('pr-grupo')] },
        org: val('pr-org') || this.orgPadrao(), de: val('pr-de') || (g ? 'Contabilidade' : ''), para: val('pr-para'), sig: val('pr-sig'), cargo: val('pr-cargo'), title: val('pr-title'), obs: val('pr-obs'),
        tema: val('pr-tema'), escuro: val('pr-fundo') === 'escuro', notas, resumo: on('pr-o-res'), area: on('pr-o-area'), assina: on('pr-o-sig'), ajuda: on('pr-o-aju'), parcial: on('pr-o-parc'),
        store: this.store, who: id => M._D.profiles.find(x => x.id === id)?.full_name || '', urls: {},
      };
      if (notas) o.urls = await Anexos.urls(items.flatMap(allAtts).filter(isImg));
      return PendDoc.html(o, items);
    },

    // Prévia em folha A4 reduzida; sandbox = sem scripts
    preview() {
      clearTimeout(this._t);
      this._t = setTimeout(async () => {
        if (!$('pr-prev')) return;
        if (!this.chosen().length) { $('pr-prev').innerHTML = '<p class="text-sm text-slate-500 text-center p-8">Marque pelo menos uma pendência.</p>'; return; }
        const n = this._n = (this._n || 0) + 1;
        let html; try { html = await this.doc(true); } catch (e) { html = null; }
        const box = $('pr-prev'); if (!box || n !== this._n) return;
        if (!html) { box.innerHTML = '<p class="text-sm text-slate-500 text-center p-8">Não foi possível montar a prévia. Confira a conexão.</p>'; return; }
        const y = box.scrollTop, k = box.clientWidth / 794, f = document.createElement('iframe');
        f.title = 'Prévia do relatório'; f.setAttribute('sandbox', 'allow-same-origin'); f.tabIndex = -1;
        f.style.cssText = `width:794px;height:1123px;border:0;transform-origin:0 0;transform:scale(${k});display:block`;
        f.onload = () => { const h = f.contentDocument.documentElement.scrollHeight; f.style.height = h + 'px'; w.style.height = h * k + 'px'; box.scrollTop = y; };
        const w = document.createElement('div'); w.style.cssText = `overflow:hidden;height:${1123 * k}px`; w.append(f); f.srcdoc = html; box.replaceChildren(w);
      }, 250);
    },

    async print() {
      if (!this.chosen().length) { UI.toast('Marque pelo menos uma pendência', 'warning'); return; }
      try { localStorage.setItem('arf_pend_rel', JSON.stringify(Object.fromEntries(REL_CFG.map(k => [k, val(k)])))); } catch { /* configuração é opcional */ }
      const w = window.open('', '_blank'); if (!w) { UI.toast('O navegador bloqueou a janela do relatório. Permita pop-ups para este site.', 'warning', 8000); return; }
      w.document.write('<p style="font-family:sans-serif;padding:24px">Preparando o relatório…</p>');
      try { const html = await this.doc(false); w.document.open(); w.document.write(html); w.document.close(); }
      catch (e) { w.close(); UI.toast('Não foi possível montar o relatório: ' + e.message, 'error', 8000); }
    },
  };
  window.PendRel = PendRel;

  window.ARF_PENDENCIAS = { version: VERSION, parseMoney, readHtml };
})();
