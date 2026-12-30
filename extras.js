'use strict';
// ================================================================
// ARF - extras.js  |  v1.14.0  (carregar DEPOIS de app.js e info.js)
// Lançamento rápido com setor + solicitante · Conferência ("Lançada") · Setores
// · Usuários (CRUD fácil, delegável) · papel Desenvolvedor · novas permissões
// · Demo com troca de perfil · Tutorial de primeiro acesso (por usuário + dispositivo).
// Não altera app.js: estende os módulos existentes em tempo de carga.
// SQL necessário (modo real): supabase/arf-1.7.sql · Edge Function: manage-user
// Criar categoria ao lançar nota: supabase/arf-1.12.3-categorias.sql
// Lançamento curto (foto, setor, emissão) e completar depois: supabase/arf-1.14-nota-rapida.sql
// ================================================================
(function () {
  const PRIV = ['admin', 'desenvolvedor'];
  const clone = o => JSON.parse(JSON.stringify(o));
  const X = {};  // utilidades internas

  // ── Status de conferência ("lançada") ──────────────────────────
  const LAUNCH = {
    a_lancar:   { l: 'A lançar',   c: 'bg-amber-100 text-amber-800',     i: '⏳' },
    em_analise: { l: 'Em análise', c: 'bg-blue-100 text-blue-800',       i: '🔍' },
    lancada:    { l: 'Lançada',    c: 'bg-emerald-100 text-emerald-800', i: '✔' },
    devolvida:  { l: 'Devolvida',  c: 'bg-red-100 text-red-800',         i: '↩' },
  };
  const lsOf = n => (LAUNCH[n?.launch_status] ? n.launch_status : 'a_lancar');
  const lbadge = s => { const m = LAUNCH[s] || LAUNCH.a_lancar; return `<span class="badge ${m.c}">${m.i} ${m.l}</span>`; };

  const SECTOR_SEED = [
    { name: 'Compras', code: 'COMP' }, { name: 'Financeiro', code: 'FIN' }, { name: 'Administrativo', code: 'ADM' },
    { name: 'Operações / Loja', code: 'OPS' }, { name: 'Recursos Humanos', code: 'RH' },
  ];

  // ── Permissões novas + papéis padrão ───────────────────────────
  const NEWP = [
    ['canCheckNotes', 'Conferir notas (marcar “Lançada”)', 'Confere as notas e marca como Lançada, Em análise ou Devolvida'],
    ['canManageSectors', 'Gerir setores', 'Criar, editar e desativar setores (Compras, Financeiro…)'],
    ['canCrudUsers', 'Criar e gerir usuários', 'Criar, editar, desativar, redefinir senha e excluir usuários (nunca contas admin/desenvolvedor)'],
  ];
  NEWP.forEach(p => { if (!PERMS.some(x => x[0] === p[0])) PERMS.splice(PERMS.findIndex(x => x[0] === 'canManageUsers'), 0, p); });
  const cmu = PERMS.find(p => p[0] === 'canManageUsers');
  if (cmu) cmu[2] = 'Somente Administrador e Desenvolvedor (não pode ser concedida a outros papéis)';

  const allP = () => Object.fromEntries(PERMS.map(p => [p[0], true]));
  DEFAULT_ROLES[0].permissions = allP();
  DEFAULT_ROLES[0].description = 'Acesso total. Gerencia usuários, papéis e personalização.';
  const addRole = (key, label, description, permissions, is_system) => {
    if (!DEFAULT_ROLES.some(r => r.key === key)) DEFAULT_ROLES.push({ id: 'role-' + key, key, label, description, is_system, permissions });
  };
  addRole('desenvolvedor', 'Desenvolvedor', 'Acesso total e personalização do sistema. Equivalente ao Administrador.', allP(), true);
  addRole('compras', 'Compras', 'Lança notas com foto, setor e data de emissão.', { canCreateNote: true, canSendPend: true }, false);
  addRole('tesoureiro_assistente', 'Tesoureiro Assistente', 'Acompanha as notas e o andamento da conferência.', { canViewAllNotes: true, canViewReports: true, canSendPend: true }, false);
  ['tesoureiro', 'contador'].forEach(k => { const r = DEFAULT_ROLES.find(x => x.key === k); if (r) r.permissions.canCheckNotes = true; });

  // RBAC: admin e desenvolvedor sempre com tudo
  const _apply = RBAC._apply.bind(RBAC);
  RBAC._apply = function (list) { _apply(list); const a = allP(); this.rules.admin = a; this.rules.desenvolvedor = a; this.rules.demo = a; };
  RBAC.can = function (p) {
    const r = S.user?.role; if (PRIV.includes(r) || r === 'demo') return true;
    if (this.rules[r]?.[p]) return true;
    return p !== 'canManageUsers' && S.user?.extra_perms?.[p] === true;   // permissão extra individual (supabase/arf-1.7.sql)
  };
  RBAC._apply(DEFAULT_ROLES.map(r => ({ ...r, permissions: { ...r.permissions } })));

  ModPapeis._isAdmin = () => PRIV.includes(S.user?.role) || S.user?.role === 'demo';
  ModPersonalizar._isAdmin = () => PRIV.includes(S.user?.role) || S.user?.role === 'demo';

  // ── Dados de demonstração ──────────────────────────────────────
  SECTOR_SEED.forEach((s, i) => { (SEED_DATA.sectors = SEED_DATA.sectors || []).push({ id: 'sec-00' + (i + 1), name: s.name, code: s.code, description: null, is_active: true, created_at: '2025-01-01T00:00:00Z' }); });

  // ── Helpers ────────────────────────────────────────────────────
  X.canUsers = () => RBAC.can('canCrudUsers') || RBAC.can('canManageUsers');
  X.actorPriv = () => PRIV.includes(S.user?.role) || S.user?.role === 'demo';
  X.canSeeConf = () => RBAC.can('canCheckNotes') || RBAC.can('canViewAllNotes');
  X.denied = msg => UI.render(`<div class="p-6"><div class="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm text-amber-800">${esc(msg)}</div></div>`);
  X.sqlHint = e => {
    const m = String(e?.cause?.message || e?.message || e || '');
    return /sectors|sector_id|requester_|launch_|mark_note_launched|update_note_origin|schema cache|does not exist|Could not find/i.test(m)
      ? 'Execute supabase/arf-1.7.sql no Supabase para habilitar setores e conferência.' : (e?.message || m);
  };
  X.sectors = async () => {
    try { const { data } = await DB.get('sectors'); return { list: data.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR')), missing: false }; }
    catch (e) { console.warn('[ARF] setores indisponíveis:', e.message); return { list: [], missing: true }; }
  };
  X.myProfile = async () => { try { const { data } = await DB.getById('profiles', S.user.id); return data || {}; } catch { return {}; } };
  X.copy = async text => {
    try { await navigator.clipboard.writeText(text); return true; }
    catch { try { const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; } catch { return false; } }
  };
  X.genPass = () => {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ', a = 'abcdefghijkmnopqrstuvwxyz', N = '23456789', Y = '@#$%&*?';
    const all = A + a + N + Y, rnd = n => { const u = new Uint32Array(1); crypto.getRandomValues(u); return u[0] % n; };
    const pick = s => s[rnd(s.length)];
    const out = [pick(A), pick(a), pick(N), pick(Y)]; while (out.length < 12) out.push(pick(all));
    for (let i = out.length - 1; i > 0; i--) { const j = rnd(i + 1);[out[i], out[j]] = [out[j], out[i]]; }
    return out.join('');
  };
  X.requesterName = (n, profiles) => n.requester_name || profiles.find(p => p.id === n.requester_id)?.full_name || '';
  // select de solicitante: usuários ativos + "outra pessoa" (nome livre)
  X.reqFields = (pf, profiles, selId, selName) => {
    const act = profiles.filter(p => p.is_active !== false);
    const other = !selId && !!selName;
    return `<select id="${pf}-req" class="brand-input" onchange="document.getElementById('${pf}-reqname').classList.toggle('hidden',this.value!=='__other')">
        <option value="">Selecione…</option>
        ${act.map(p => `<option value="${esc(p.id)}" ${p.id === selId ? 'selected' : ''}>${esc(p.full_name)}${p.department ? ' — ' + esc(p.department) : ''}</option>`).join('')}
        <option value="__other" ${other ? 'selected' : ''}>➕ Outra pessoa (digitar o nome)</option></select>
      <input id="${pf}-reqname" class="brand-input mt-2 ${other ? '' : 'hidden'}" maxlength="120" placeholder="Nome de quem pediu a compra" value="${esc(other ? selName : '')}" />`;
  };
  X.readReq = (pf, profiles) => {
    const v = document.getElementById(pf + '-req')?.value || '';
    if (!v) return { err: 'Informe de quem é a nota (solicitante).' };
    if (v === '__other') {
      const nm = (document.getElementById(pf + '-reqname')?.value || '').trim();
      if (nm.length < 2) return { err: 'Digite o nome do solicitante.' };
      return { id: null, name: nm };
    }
    return { id: v, name: profiles.find(p => p.id === v)?.full_name || null };
  };
  // Setor/categoria da nota. Quem lança nota pode criar um na hora; editar e excluir continuam em "Gerir setores".
  X.canAddSector = () => RBAC.can('canManageSectors') || RBAC.can('canCreateNote');
  X.sectorFields = (pf, sectors, selId, blank) => {
    const list = sectors.filter(s => s.is_active !== false || s.id === selId);
    return `<select id="${pf}-sector" class="brand-input" onchange="ArfSetor.toggle('${pf}')">
        <option value="">${blank}</option>
        ${list.map(s => `<option value="${esc(s.id)}" ${s.id === selId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
        ${X.canAddSector() ? '<option value="__new">➕ Criar nova categoria</option>' : ''}</select>
      <input id="${pf}-sectorname" class="brand-input mt-2 hidden" maxlength="60" autocomplete="off" placeholder="Nome da nova categoria" aria-label="Nome da nova categoria" />`;
  };
  // mensagem de erro do campo, ou '' se dá para seguir
  X.sectorErr = (pf, need) => {
    const v = document.getElementById(pf + '-sector')?.value || '';
    if (v === '__new') return (document.getElementById(pf + '-sectorname')?.value || '').trim().length < 2 ? 'Digite o nome da nova categoria (mín. 2 letras)' : '';
    return need && !v ? 'Selecione o setor / categoria da compra' : '';
  };
  // devolve o id escolhido; se for categoria nova, cria antes (ou reaproveita a que já tem o mesmo nome)
  X.resolveSector = async pf => {
    const sel = document.getElementById(pf + '-sector'), inp = document.getElementById(pf + '-sectorname');
    if (sel?.value !== '__new') return sel?.value || null;
    const name = inp.value.trim().replace(/\s+/g, ' '), key = x => (x || '').trim().toLowerCase();
    const find = async () => (await DB.get('sectors')).data.find(s => key(s.name) === key(name));
    let s = await find();
    if (!s) {
      try { s = (await DB.insert('sectors', { name, is_active: true })).data; }
      catch (e) {
        if (e?.cause?.code === '23505') s = await find();   // outra pessoa criou no mesmo instante
        else if (/row-level security|permission denied/i.test(e?.cause?.message || '')) throw new Error('O banco ainda não permite criar categorias por aqui. Peça ao administrador para executar supabase/arf-1.12.3-categorias.sql.');
        if (!s) throw e;
      }
    }
    if (s.is_active === false) throw new Error(`A categoria “${s.name}” já existe, mas está desativada. Peça ao administrador para reativar em Setores.`);
    // o campo passa a apontar para a categoria criada: se o resto falhar, tentar de novo não duplica
    if (![...sel.options].some(o => o.value === s.id)) sel.insertBefore(new Option(s.name, s.id), sel.querySelector('option[value="__new"]'));
    sel.value = s.id; inp.value = ''; inp.classList.add('hidden');
    return s.id;
  };
  window.ArfSetor = {
    toggle(pf) {
      const inp = document.getElementById(pf + '-sectorname'), on = document.getElementById(pf + '-sector')?.value === '__new';
      inp?.classList.toggle('hidden', !on); if (on) inp?.focus();
    },
  };
  // Lançamento curto: quem só lança (Compras, Caixa) informa foto, setor e data de emissão.
  // Quem confere ou aprova continua com o formulário completo e completa os dados das notas curtas.
  X.shortLaunch = () => !RBAC.can('canCheckNotes') && !RBAC.can('canApprove');
  X.incomplete = n => !n.emitter_name || n.gross_amount == null || !n.project_id;
  const markNote = n => (n && X.incomplete(n) ? { ...n, incompleta: true, emitter_name: n.emitter_name || 'Nota a completar' } : n);
  const _dbGet = DB.get.bind(DB), _dbById = DB.getById.bind(DB);
  DB.get = async t => { const r = await _dbGet(t); return t === 'notes_fiscal' ? { ...r, data: r.data.map(markNote) } : r; };
  DB.getById = async (t, id) => { const r = await _dbById(t, id); return t === 'notes_fiscal' ? { ...r, data: markNote(r.data) } : r; };
  X.money = n => (n.gross_amount == null ? 'Valor a completar' : Fmt.money(n.gross_amount));
  X.docOk = d => {
    if (d.length === 14) return CnpjTool.valid(d);
    if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
    const c = n => { let s = 0; for (let i = 0; i < n; i++) s += d[i] * (n + 1 - i); const r = s * 10 % 11; return r === 10 ? 0 : r; };
    return c(9) == d[9] && c(10) == d[10];
  };
  X.today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  X.issueErr = v => (!v ? 'Informe a data de emissão da nota' : v > X.today() ? 'A data de emissão não pode ser no futuro' : v < '2000-01-01' ? 'Confira o ano da data de emissão' : '');
  // campos do lançamento curto (também usados por quem lançou para corrigir)
  X.shortFields = (pf, sectors, selId, issue, need) => `<div><label class="brand-label" for="${pf}-sector">Setor / categoria da compra ${need ? '*' : ''}</label>${X.sectorFields(pf, sectors, selId, 'Selecione…')}</div>
        <div><label class="brand-label" for="${pf}-issue">Data de emissão *</label><input id="${pf}-issue" type="date" max="${X.today()}" class="brand-input" value="${esc(issue || '')}" /></div>`;
  X.refresh = async () => {
    try { if (['notas-fiscais', 'dashboard', 'conferencia', 'pix'].includes(S.module)) await App.navigate(S.module); } catch (e) { console.warn(e); }
  };
  X.applyNavPerms = () => {
    document.querySelectorAll('[data-perm-any]').forEach(el => {
      const ok = el.dataset.permAny.split(',').some(p => RBAC.can(p.trim()));
      el.classList.toggle('hidden', !ok);
    });
  };
  X.updateConfBadge = async () => {
    const el = document.getElementById('badge-conf'), u = S.user; if (!el) return;
    try {
      if (!X.canSeeConf()) { el.classList.add('hidden'); return; }
      const { data } = await DB.get('notes_fiscal');
      if (S.user !== u) return;
      if (!S.demoMode && data.length && !('launch_status' in data[0])) { el.classList.add('hidden'); return; }
      const ct = data.filter(n => n.status !== 'cancelada' && ['a_lancar', 'em_analise'].includes(lsOf(n))).length;
      el.textContent = ct; el.classList.toggle('hidden', ct === 0);
    } catch { el.classList.add('hidden'); }
  };

  // ═══════════ LANÇAMENTO RÁPIDO DE NOTAS ═══════════
  const QuickNote = {
    _busy: false, _need: true,
    async open(preProj = '') {
      if (!RBAC.can('canCreateNote')) { UI.toast('Sem permissão para lançar notas', 'error'); return; }
      const [{ data: projects }, sec, { data: profiles }, me] = await Promise.all([DB.get('projects'), X.sectors(), DB.get('profiles'), X.myProfile()]);
      this._profiles = profiles; this._need = sec.list.some(s => s.is_active !== false);
      NotaFoto.file = null;   // foto de um lançamento cancelado não pode ir para a próxima nota
      const today = X.today();
      const actS = sec.list.filter(s => s.is_active !== false);
      const warn = sec.missing ? '<div class="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800">Setores indisponíveis: execute <b>supabase/arf-1.7.sql</b>. A nota será lançada sem setor.</div>' : '';
      this._short = X.shortLaunch();
      if (this._short) {
        UI.openModal({
          title: '⚡ Lançar nota', size: 'max-w-md',
          body: `<div class="space-y-5" onkeydown="if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){QuickNote.save(false)}">${warn}
        ${NotaFoto.field()}
        ${X.shortFields('qn', actS, '', '', this._need)}</div>`,
          footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="QuickNote.save(true)" class="brand-btn border border-brand-800 text-brand-800 hover:bg-brand-50">Lançar e abrir outra</button><button onclick="QuickNote.save(false)" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Lançar nota</button>`,
        });
        return;
      }
      UI.openModal({
        title: '⚡ Lançar nota', size: 'max-w-2xl',
        body: `<div class="space-y-5" onkeydown="if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){QuickNote.save(false)}">${warn}
        ${NotaFoto.field()}
        <div class="bg-brand-50 border border-brand-100 rounded-xl p-4">
          <p class="text-xs font-bold text-brand-800 uppercase tracking-wide mb-3">🏷️ De quem é esta nota?</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label class="brand-label" for="qn-sector">Setor / categoria da compra ${this._need ? '*' : ''}</label>
              ${X.sectorFields('qn', actS, me.sector_id, 'Selecione…')}</div>
            <div><label class="brand-label" for="qn-req">Solicitante (quem pediu) *</label>${X.reqFields('qn', profiles, (profiles || []).some(p => p.id === S.user.id && p.is_active !== false) ? S.user.id : '', '')}</div>
          </div></div>
        <div><p class="text-xs font-bold text-slate-500 uppercase tracking-wide mb-3 pb-2 border-b">Nota</p>
          <div class="grid grid-cols-2 gap-4">
            <div class="col-span-2"><label class="brand-label" for="qn-emitter">Emitente (fornecedor) *</label><input id="qn-emitter" class="brand-input" maxlength="160" autocomplete="off" /></div>
            <div><label class="brand-label" for="qn-cnpj">CPF / CNPJ *</label><input id="qn-cnpj" class="brand-input font-mono" inputmode="numeric" maxlength="18" autocomplete="off" /></div>
            <div><label class="brand-label" for="qn-gross">Valor da nota (R$) *</label><input id="qn-gross" type="number" min="0.01" step="0.01" inputmode="decimal" class="brand-input" /></div>
            <div><label class="brand-label" for="qn-num">Nº da nota</label><input id="qn-num" class="brand-input" maxlength="60" /></div>
            <div class="col-span-2"><label class="brand-label" for="qn-desc">Descrição (o que foi comprado e para quê)</label><textarea id="qn-desc" class="brand-input h-20 resize-y" maxlength="1000" placeholder="Ex: 20 resmas de papel para a secretaria da loja de Macaé"></textarea></div>
          </div></div>
        <div><p class="text-xs font-bold text-slate-500 uppercase tracking-wide mb-3 pb-2 border-b">Vinculação</p>
          <div class="grid grid-cols-2 gap-4">
            <div><label class="brand-label" for="qn-project">Loja *</label><select id="qn-project" class="brand-input" onchange="QuickNote.loadBanks()"><option value="">Selecione…</option>${projects.filter(p => p.status === 'ativo').map(p => `<option value="${esc(p.id)}" ${p.id === preProj ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
            <div><label class="brand-label" for="qn-bank">Conta / Pix</label><select id="qn-bank" class="brand-input"><option value="">Selecione a loja…</option></select></div>
            <div class="col-span-2"><label class="brand-label" for="qn-period">Período de competência *</label><input id="qn-period" type="month" class="brand-input" value="${esc(S.period)}" /></div>
          </div></div>
        <details class="border border-slate-200 rounded-lg"><summary class="px-4 py-2 text-sm text-slate-600 cursor-pointer select-none">Mais detalhes (opcional)</summary>
          <div class="grid grid-cols-2 gap-4 p-4 pt-2">
                        <div><label class="brand-label" for="qn-issue">Data de emissão</label><input id="qn-issue" type="date" class="brand-input" value="${today}" /></div>
            <div><label class="brand-label" for="qn-due">Vencimento</label><input id="qn-due" type="date" class="brand-input" /></div>
          </div></details>
        <p class="text-xs text-slate-400">Dica: <b>Ctrl+Enter</b> lança a nota. Use “Salvar e lançar outra” para entrar várias notas seguidas (setor, solicitante, loja e período se mantêm).</p></div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="QuickNote.save(true)" class="brand-btn border border-brand-800 text-brand-800 hover:bg-brand-50">Salvar e lançar outra</button><button onclick="QuickNote.save(false)" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Lançar nota</button>`,
      });
      const c = document.getElementById('qn-cnpj'); if (c) c.addEventListener('input', () => {
        const d = c.value.replace(/\D/g, '').slice(0, 14);
        c.value = d.length > 11 ? CnpjTool.format(d) : d.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, (_, a, b, cc, dd) => dd ? `${a}.${b}.${cc}-${dd}` : (cc ? `${a}.${b}.${cc}` : (b ? `${a}.${b}` : a)));
      });
      if (preProj) setTimeout(() => this.loadBanks(), 100);
      setTimeout(() => document.getElementById(me.sector_id ? 'qn-req' : 'qn-sector')?.focus(), 120);
    },
    preview() { },   // 1.9.0: sem cálculo de retenções
    async loadBanks() {
      const pid = document.getElementById('qn-project')?.value, sel = document.getElementById('qn-bank'); if (!sel) return;
      if (!pid) { sel.innerHTML = '<option value="">Selecione a loja…</option>'; return; }
      const { data: banks } = await DB.get('bank_accounts'); const pb = banks.filter(b => b.project_id === pid && b.is_active);
      sel.innerHTML = pb.length ? pb.map(b => `<option value="${esc(b.id)}">${esc(b.bank_name)} — ${esc(b.pix_key)}</option>`).join('') : '<option value="">Sem contas</option>';
    },
    async save(again) {
      if (this._busy) return;
      if (!RBAC.can('canCreateNote')) { UI.toast('Sem permissão', 'error'); return; }
      if (this._short) return this.saveShort(again);
      const g = id => (document.getElementById(id)?.value || '').trim();
      const gross = parseFloat(document.getElementById('qn-gross')?.value || 0);
      const rq = X.readReq('qn', this._profiles || []), se = X.sectorErr('qn', this._need);
      if (se) { UI.toast(se, 'warning'); return; }
      if (rq.err) { UI.toast(rq.err, 'warning'); return; }
      if (!g('qn-emitter') || !g('qn-cnpj') || !(gross > 0) || !g('qn-project') || !g('qn-period')) { UI.toast('Preencha emitente, CPF/CNPJ, valor, loja e competência', 'warning'); return; }
      const dg = g('qn-cnpj').replace(/\D/g, '');
      if (!S.demoMode) {
        if (!X.docOk(dg)) { UI.toast('CPF/CNPJ do emitente inválido', 'warning'); return; }
      }
      this._busy = true;
      try {
        const num = g('qn-num');
        if (num) {
          const { data: all } = await DB.get('notes_fiscal');
          if (all.some(x => x.status !== 'cancelada' && String(x.emitter_cnpj || '').replace(/\D/g, '') === dg && String(x.fiscal_note_number || '').trim().toLowerCase() === num.toLowerCase())) { UI.toast('Esta nota (mesmo emitente e número) já foi lançada.', 'warning', 6000); return; }
        }
        let sector;
        try { sector = await X.resolveSector('qn'); } catch (e) { UI.toast((e.cause ? X.sqlHint(e) : e.message), 'error', 8000); return; }
        const type = dg.length === 11 ? 'pessoa_fisica' : 'simples', c = FiscalEngine.calculate(type, gross);   // só para cadastro; não há retenção
        const row = {
          project_id: g('qn-project'), bank_account_id: g('qn-bank') || null, emitter_name: g('qn-emitter'), emitter_cnpj: g('qn-cnpj'), emitter_type: type,
          service_description: g('qn-desc') || null, fiscal_note_number: num || null, issue_date: g('qn-issue') || null, due_date: g('qn-due') || null,
          gross_amount: c.gross_amount, iss_rate: c.iss_rate, iss_withheld: c.iss_withheld, irrf_rate: c.irrf_rate, irrf_withheld: c.irrf_withheld,
          pis_rate: c.pis_rate, pis_withheld: c.pis_withheld, cofins_rate: c.cofins_rate, cofins_withheld: c.cofins_withheld,
          csll_rate: c.csll_rate, csll_withheld: c.csll_withheld, inss_rate: c.inss_rate, inss_withheld: c.inss_withheld,
          competency_period: g('qn-period') + '-01', status: 'pendente', created_by: S.user.id,
          sector_id: sector, requester_id: rq.id, requester_name: rq.name,
        };
        if (S.demoMode) row.launch_status = 'a_lancar';   // no modo real o trigger do banco força 'a_lancar'
        if (NotaFoto.file) {
          try { row.fiscal_note_url = await NotaFoto.upload(NotaFoto.file); }
          catch (e) { UI.toast(NotaFoto.errHint(e), 'error', 8000); return; }
        }
        try { await DB.insert('notes_fiscal', row); }
        catch (e) { if (row.fiscal_note_url) NotaFoto.remove(row.fiscal_note_url); UI.toast(X.sqlHint(e), 'error', 7000); return; }
        NotaFoto.clear();
        App.updateBadges(); X.updateConfBadge();
        if (again) {
          ['qn-emitter', 'qn-cnpj', 'qn-gross', 'qn-num', 'qn-desc', 'qn-due'].forEach(i => { const e = document.getElementById(i); if (e) e.value = ''; });
          this.preview(); UI.toast('✅ Nota lançada! Pode lançar a próxima.', 'success', 2500);
          document.getElementById('qn-emitter')?.focus();
        } else { UI.closeModal(); UI.toast('✅ Nota lançada! Aguarda aprovação e conferência.', 'success'); }
        X.refresh();
      } finally { this._busy = false; }
    },
    async saveShort(again) {
      const issue = document.getElementById('qn-issue')?.value || '';
      const err = !NotaFoto.file ? 'Tire a foto da nota' : X.sectorErr('qn', this._need) || X.issueErr(issue);
      if (err) { UI.toast(err, 'warning'); return; }
      this._busy = true;
      try {
        let sector, foto;
        try { sector = await X.resolveSector('qn'); } catch (e) { UI.toast((e.cause ? X.sqlHint(e) : e.message), 'error', 8000); return; }
        try { foto = await NotaFoto.upload(NotaFoto.file); } catch (e) { UI.toast(NotaFoto.errHint(e), 'error', 8000); return; }
        const lojas = UserStores.canLink(S.user.role) ? UserStores.of(S.user.id) : [];
        const row = {
          project_id: lojas.length === 1 ? lojas[0] : null,   // ligado a uma loja só: já sabemos qual é
          emitter_name: null, emitter_cnpj: null, emitter_type: null, gross_amount: null,
          issue_date: issue, competency_period: issue.slice(0, 7) + '-01', status: 'pendente', created_by: S.user.id,
          sector_id: sector, requester_id: S.user.id, requester_name: S.user.full_name || null, fiscal_note_url: foto,
        };
        if (S.demoMode) row.launch_status = 'a_lancar';
        try { await DB.insert('notes_fiscal', row); }
        catch (e) {
          NotaFoto.remove(foto);
          UI.toast(e?.cause?.code === '23502' || /null value/i.test(e?.cause?.message || '') ? 'O banco ainda não aceita o lançamento curto. Peça ao administrador para executar supabase/arf-1.14-nota-rapida.sql.' : X.sqlHint(e), 'error', 8000);
          return;
        }
        NotaFoto.clear(); App.updateBadges(); X.updateConfBadge();
        if (again) {
          document.getElementById('qn-issue').value = '';
          UI.toast('✅ Nota lançada! Pode lançar a próxima.', 'success', 2500);
        } else { UI.closeModal(); UI.toast('✅ Nota lançada!', 'success'); }
        X.refresh();
      } finally { this._busy = false; }
    },
  };
  window.QuickNote = QuickNote;
  ModNotasFiscais.openNew = p => QuickNote.open(typeof p === 'string' ? p : '');

  // Nota sem emitente, valor ou loja não pode ser aprovada: abre os dados que faltam
  const _nfApprove = ModNotasFiscais.approve.bind(ModNotasFiscais);
  ModNotasFiscais.approve = async function (id) {
    const { data: n } = await DB.getById('notes_fiscal', id);
    if (n?.incompleta && RBAC.can('canApprove')) { UI.toast('Complete os dados da nota antes de aprovar', 'info'); return NotaFix.open(id, true); }
    return _nfApprove(id);
  };

  // ── Origem/conferência dentro da lista e do detalhe das notas ──
  const _nfRender = ModNotasFiscais.render.bind(ModNotasFiscais);
  ModNotasFiscais.render = async function () {
    await _nfRender();
    try {
      const [{ data: notes }, sec, { data: profiles }] = await Promise.all([DB.get('notes_fiscal'), X.sectors(), DB.get('profiles')]);
      const nm = Object.fromEntries(notes.map(n => [n.id, n])), sm = Object.fromEntries(sec.list.map(s => [s.id, s.name]));
      document.querySelectorAll('#main-content tbody tr').forEach(tr => {
        const m = /openDetail\('([^']+)'\)/.exec(tr.innerHTML); const n = m && nm[m[1]]; if (!n) return;
        const td = tr.querySelector('td'); if (!td) return;
        const sname = sm[n.sector_id] || '', rname = X.requesterName(n, profiles);
        td.insertAdjacentHTML('beforeend', `<p class="mt-1 flex flex-wrap items-center gap-1">${n.status !== 'cancelada' ? lbadge(lsOf(n)) : ''}${(sname || rname) ? `<span class="text-[11px] text-slate-500">${sname ? '🏷 ' + esc(sname) : ''}${sname && rname ? ' · ' : ''}${rname ? '👤 ' + esc(rname) : ''}</span>` : ''}</p>`);
      });
    } catch (e) { console.warn('[ARF] origem na lista:', e); }
  };
  const _nfDetail = ModNotasFiscais.openDetail.bind(ModNotasFiscais);
  ModNotasFiscais.openDetail = async function (id) {
    await _nfDetail(id);
    try { await X.decorateDetail(id); } catch (e) { console.warn('[ARF] origem no detalhe:', e); }
  };
  X.canEditOrigin = n => RBAC.can('canApprove') || RBAC.can('canCheckNotes') || (n.created_by === S.user.id && n.status === 'pendente' && ['a_lancar', 'devolvida'].includes(lsOf(n)));
  X.decorateDetail = async id => {
    const body = document.getElementById('modal-body'); const host = body?.firstElementChild; if (!host) return;
    const { data: n } = await DB.getById('notes_fiscal', id); if (!n) return;
    const [sec, { data: profiles }] = await Promise.all([X.sectors(), DB.get('profiles')]);
    const s = lsOf(n), sname = sec.list.find(x => x.id === n.sector_id)?.name || '–', rname = X.requesterName(n, profiles) || '–';
    const by = profiles.find(p => p.id === n.checked_by)?.full_name;
    const can = RBAC.can('canCheckNotes') && n.status !== 'cancelada';
    const btn = (st, label, cls) => `<button onclick="ModConferencia.${st === 'devolvida' ? 'askReturn' : 'quick'}('${esc(id)}'${st === 'devolvida' ? '' : `,'${st}'`})" class="brand-btn ${cls} text-xs">${label}</button>`;
    host.insertAdjacentHTML('afterbegin', NotaFoto.detailBox(n));
    host.insertAdjacentHTML('afterbegin', `<div class="bg-slate-50 border border-slate-200 rounded-xl p-4" id="origin-box">
      <div class="flex items-center justify-between gap-2 flex-wrap mb-3"><p class="text-xs font-bold text-slate-500 uppercase tracking-wide">🏷️ Origem e conferência</p>${n.status !== 'cancelada' ? lbadge(s) : ''}</div>
      <div class="grid grid-cols-2 gap-3"><div><p class="brand-label">Setor</p><p class="text-sm text-slate-700">${esc(sname)}</p></div><div><p class="brand-label">Solicitante</p><p class="text-sm text-slate-700">${esc(rname)}</p></div>
      ${s !== 'a_lancar' && n.checked_at ? `<div><p class="brand-label">Conferido por</p><p class="text-sm text-slate-700">${esc(by || '–')} · ${Fmt.datetime(n.checked_at)}</p></div>` : ''}
      ${n.launch_note ? `<div class="col-span-2"><p class="brand-label">Observação</p><p class="text-sm text-slate-700 whitespace-pre-wrap">${esc(n.launch_note)}</p></div>` : ''}</div>
      <div class="flex gap-2 flex-wrap mt-3">${can && s !== 'lancada' ? btn('lancada', '✔ Marcar como Lançada', 'bg-emerald-600 text-white hover:bg-emerald-700') : ''}${can && s !== 'em_analise' && s !== 'lancada' ? btn('em_analise', '🔍 Em análise', 'border border-blue-300 text-blue-700 hover:bg-blue-50') : ''}${can && ['a_lancar', 'em_analise'].includes(s) ? btn('devolvida', '↩ Devolver', 'border border-red-300 text-red-600 hover:bg-red-50') : ''}${can && s === 'lancada' ? btn('a_lancar', '↺ Reabrir conferência', 'border border-slate-300 text-slate-600 hover:bg-slate-50') : ''}${n.status !== 'cancelada' && X.canEditOrigin(n) && s !== 'lancada' ? `<button onclick="ModConferencia.editOrigin('${esc(id)}')" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50 text-xs">✏️ Alterar origem</button>` : ''}${NotaFix.canComplete(n) ? `<button onclick="NotaFix.open('${esc(id)}',true)" class="brand-btn ${n.incompleta ? 'bg-brand-800 text-white hover:bg-brand-700' : 'border border-slate-300 text-slate-600 hover:bg-slate-50'} text-xs">📝 ${n.incompleta ? 'Completar dados' : 'Editar dados'}</button>` : ''}${NotaFix.canFix(n) && !(NotaFix.canComplete(n) && s !== 'devolvida') ? `<button onclick="NotaFix.open('${esc(id)}')" class="brand-btn ${s === 'devolvida' ? 'bg-red-600 text-white hover:bg-red-700' : 'border border-slate-300 text-slate-600 hover:bg-slate-50'} text-xs">✏️ ${s === 'devolvida' ? 'Corrigir e reenviar' : 'Corrigir nota'}</button>` : ''}</div></div>`);
    NotaFoto.fillThumb(n);
  };

  // ═══════════ CONFERÊNCIA (check "Lançada") ═══════════
  const ModConferencia = {
    f: { status: '', sector: '', req: '', q: '', all: false }, sel: new Set(), D: null,
    async load() {
      const [{ data: notes }, { data: projects }, sec, { data: profiles }] = await Promise.all([DB.get('notes_fiscal'), DB.get('projects'), X.sectors(), DB.get('profiles')]);
      this.D = { notes, projects, sectors: sec.list, profiles, missing: sec.missing, noCols: !S.demoMode && notes.length > 0 && !('launch_status' in notes[0]) };
    },
    async render() {
      if (!X.canSeeConf()) return X.denied('Seu papel não tem acesso à conferência de notas.');
      await this.load(); this.sel.clear();
      const D = this.D, can = RBAC.can('canCheckNotes');
      const sOpts = D.sectors.map(s => `<option value="${esc(s.id)}" ${s.id === this.f.sector ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
      const people = [...new Map(D.notes.map(n => [n.requester_id || ('n:' + (n.requester_name || '')), X.requesterName(n, D.profiles)]).entries())].filter(([, v]) => v);
      UI.render(`<div class="p-6 fade-in">
        <div class="flex items-center justify-between mb-5 flex-wrap gap-3"><div><h1 class="text-xl font-bold text-slate-800">Conferência de Notas</h1><p class="text-sm text-slate-500 mt-0.5">${can ? 'Confira cada nota lançada e marque como <b>Lançada</b>.' : 'Acompanhamento do andamento das notas (somente leitura).'}</p></div>
          <div class="flex gap-2 flex-wrap"><button onclick="ModConferencia.exportCsv()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">⬇ CSV</button>${RBAC.can('canCreateNote') ? `<button onclick="ModNotasFiscais.openNew()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700 shadow-sm">⚡ Lançar nota</button>` : ''}</div></div>
        ${D.noCols ? '<div class="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-5 text-sm text-amber-800">⚠️ Campos de conferência ausentes no banco. Execute <b>supabase/arf-1.7.sql</b> no Supabase.</div>' : ''}
        <div id="conf-kpis" class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5"></div>
        <div id="conf-sectors" class="mb-5"></div>
        <div class="flex gap-3 flex-wrap mb-4 items-center">
          <select class="brand-input" style="width:auto" onchange="ModConferencia.setF('sector',this.value)"><option value="">Todos os setores</option>${sOpts}</select>
          <select class="brand-input" style="width:auto" onchange="ModConferencia.setF('req',this.value)"><option value="">Todos os solicitantes</option>${people.map(([k, v]) => `<option value="${esc(k)}" ${k === this.f.req ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
          <input class="brand-input" style="width:16rem" placeholder="Buscar emitente, nº, loja…" value="${esc(this.f.q)}" oninput="ModConferencia.setF('q',this.value)" />
          <label class="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" ${this.f.all ? 'checked' : ''} onchange="ModConferencia.setF('all',this.checked)"/> Lançadas de todos os meses</label></div>
        <p class="text-xs text-slate-400 -mt-2 mb-3">Notas a lançar, em análise e devolvidas aparecem sempre, de qualquer mês. As lançadas seguem o período escolhido no menu.</p>
        <div id="conf-bulk"></div><div id="conf-table"></div></div>`);
      this.draw();
    },
    setF(k, v) { this.f[k] = v; if (k === 'status') { this.f.status = this.f.status === v ? v : v; } clearTimeout(this._t); this._t = setTimeout(() => this.draw(), k === 'q' ? 200 : 0); },
    toggleStatus(s) { this.f.status = this.f.status === s ? '' : s; this.draw(); },
    _base() {
      const D = this.D, q = this.f.q.trim().toLowerCase();
      return D.notes.filter(n => n.status !== 'cancelada' && (this.f.all || !S.period || lsOf(n) !== 'lancada' || (n.competency_period || '').startsWith(S.period))
        && (!this.f.sector || n.sector_id === this.f.sector)
        && (!this.f.req || (n.requester_id || ('n:' + (n.requester_name || ''))) === this.f.req)
        && (!q || `${n.emitter_name || ''} ${n.fiscal_note_number || ''} ${D.projects.find(p => p.id === n.project_id)?.name || ''} ${X.requesterName(n, D.profiles)}`.toLowerCase().includes(q)))
        .map(n => DB.computeNote(n)).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    },
    draw() {
      const D = this.D, base = this._base(), can = RBAC.can('canCheckNotes');
      const cnt = s => base.filter(n => lsOf(n) === s), val = s => cnt(s).reduce((a, n) => a + n.net_amount, 0);
      const done = cnt('lancada').length, pct = base.length ? Math.round(done * 100 / base.length) : 0;
      const kpi = (s, c) => `<button onclick="ModConferencia.toggleStatus('${s}')" class="text-left kpi-card ${c} ${this.f.status === s ? 'ring-2 ring-brand-400' : ''}"><p class="text-xs text-slate-500 font-semibold uppercase tracking-wide">${LAUNCH[s].l}</p><p class="text-3xl font-black text-slate-800 mt-1">${cnt(s).length}</p><p class="text-xs text-slate-400 mt-1">${Fmt.money(val(s))}</p></button>`;
      document.getElementById('conf-kpis').innerHTML = kpi('a_lancar', 'kpi-amber') + kpi('em_analise', 'kpi-blue') + kpi('lancada', 'kpi-green') + kpi('devolvida', 'kpi-red');
      // andamento por setor
      const groups = [...D.sectors.map(s => [s.id, s.name]), ['', 'Sem setor']].map(([id, name]) => ({ id, name, ns: base.filter(n => (n.sector_id || '') === id) })).filter(g => g.ns.length);
      document.getElementById('conf-sectors').innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-5"><div class="flex items-center justify-between mb-3 flex-wrap gap-2"><h2 class="font-bold text-slate-700 text-sm">Andamento por setor</h2><span class="text-xs text-slate-500">${done}/${base.length} lançadas (${pct}%)</span></div>
        <div class="h-2 bg-slate-100 rounded-full overflow-hidden mb-4"><div class="h-full bg-emerald-500" style="width:${pct}%"></div></div>
        ${groups.length === 0 ? '<p class="text-sm text-slate-400 italic">Sem notas no filtro.</p>' : `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${groups.map(g => { const d = g.ns.filter(n => lsOf(n) === 'lancada').length, p = Math.round(d * 100 / g.ns.length); return `<button onclick="ModConferencia.setF('sector','${esc(g.id)}');ModConferencia.render()" class="text-left border border-slate-200 rounded-lg p-3 hover:bg-slate-50"><div class="flex justify-between text-sm"><span class="font-semibold text-slate-700">🏷 ${esc(g.name)}</span><span class="text-xs text-slate-500">${d}/${g.ns.length} · ${Fmt.money(g.ns.reduce((a, n) => a + n.net_amount, 0))}</span></div><div class="h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2"><div class="h-full ${p === 100 ? 'bg-emerald-500' : 'bg-blue-500'}" style="width:${p}%"></div></div></button>`; }).join('')}</div>`}</div>`;
      const rows = this.f.status ? cnt(this.f.status) : base;
      const selectable = rows.filter(n => can && lsOf(n) !== 'lancada');
      this.sel = new Set([...this.sel].filter(id => selectable.some(n => n.id === id)));
      document.getElementById('conf-table').innerHTML = `<div class="bg-white rounded-xl border border-slate-200 overflow-hidden">${rows.length === 0 ? UI.empty('Nenhuma nota neste filtro', '✔') : `<div class="overflow-x-auto"><table class="brand-table"><thead><tr>${can ? `<th style="width:2rem"><input type="checkbox" onchange="ModConferencia.selAll(this.checked)" title="Selecionar todas"/></th>` : ''}<th>Nota / Emitente</th><th>Loja</th><th>Setor</th><th>Solicitante</th><th class="text-right">Valor</th><th>Pagamento</th><th>Conferência</th><th class="text-center">Ações</th></tr></thead><tbody>
      ${rows.map(n => {
        const s = lsOf(n), pr = D.projects.find(p => p.id === n.project_id), sn = D.sectors.find(x => x.id === n.sector_id), by = D.profiles.find(p => p.id === n.checked_by)?.full_name;
        const id = esc(n.id);
        return `<tr><td>${can && s !== 'lancada' ? `<input type="checkbox" class="conf-ck" data-id="${id}" ${this.sel.has(n.id) ? 'checked' : ''} onchange="ModConferencia.pick('${id}',this.checked)"/>` : ''}</td>
        <td><p class="font-semibold text-slate-800 text-sm">${esc(n.emitter_name)}</p><p class="text-xs text-slate-400">${esc(n.fiscal_note_number || '–')} · ${Fmt.date(n.issue_date)}</p>${n.service_description ? `<p class="text-[11px] text-slate-500 mt-0.5 max-w-[240px] truncate" title="${esc(n.service_description)}">📝 ${esc(n.service_description)}</p>` : ''}</td>
        <td class="text-xs text-slate-500">${esc(pr?.name || '–')}</td><td class="text-xs text-slate-600">${esc(sn?.name || '–')}</td><td class="text-xs text-slate-600">${esc(X.requesterName(n, D.profiles) || '–')}</td>
        <td class="text-right font-mono text-sm font-bold text-emerald-700">${n.incompleta ? '<span class="text-xs font-sans font-semibold text-amber-700">a completar</span>' : Fmt.money(n.net_amount)}</td><td>${UI.badge(n.status)}</td>
        <td>${lbadge(s)}${s !== 'a_lancar' && n.checked_at ? `<p class="text-[11px] text-slate-400 mt-0.5">${esc(by || '')} · ${Fmt.datetime(n.checked_at)}</p>` : ''}${s === 'devolvida' && n.launch_note ? `<p class="text-[11px] text-red-600 mt-0.5 max-w-[200px] truncate" title="${esc(n.launch_note)}">${esc(n.launch_note)}</p>` : ''}</td>
        <td class="text-center"><div class="flex items-center justify-center gap-1 flex-wrap">${n.fiscal_note_url ? `<button onclick="NotaFoto.open('${id}')" class="text-xs px-2 py-1 rounded text-brand-700 hover:bg-brand-50" title="Ver foto da nota">📷</button>` : NotaFix.canPhoto(n) ? `<button onclick="NotaFix.attach('${id}')" class="text-xs px-2 py-1 rounded text-amber-700 hover:bg-amber-50" title="Anexar foto da nota">📷+</button>` : '<span class="text-[10px] text-slate-400" title="Lançada sem foto">sem foto</span>'}<button onclick="ModNotasFiscais.openDetail('${id}')" class="text-xs px-2 py-1 rounded text-slate-600 hover:bg-slate-100" title="Detalhes">👁️</button>
          ${n.incompleta && NotaFix.canComplete(n) ? `<button onclick="NotaFix.open('${id}',true)" class="text-xs px-2 py-1 rounded bg-brand-50 text-brand-800 hover:bg-brand-100 font-semibold" title="Preencher emitente, valor e loja">📝 Completar</button>` : ''}
          ${can && s !== 'lancada' && !n.incompleta ? `<button onclick="ModConferencia.quick('${id}','lancada')" class="text-xs px-2 py-1 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold" title="Marcar como Lançada">✔ Lançada</button>` : ''}
          ${can && s === 'a_lancar' ? `<button onclick="ModConferencia.quick('${id}','em_analise')" class="text-xs px-2 py-1 rounded text-blue-700 hover:bg-blue-50" title="Em análise">🔍</button>` : ''}
          ${can && (s === 'a_lancar' || s === 'em_analise') ? `<button onclick="ModConferencia.askReturn('${id}')" class="text-xs px-2 py-1 rounded text-red-600 hover:bg-red-50" title="Devolver">↩</button>` : ''}
          ${can && s === 'lancada' ? `<button onclick="ModConferencia.quick('${id}','a_lancar')" class="text-xs px-2 py-1 rounded text-slate-500 hover:bg-slate-100" title="Reabrir conferência">↺</button>` : ''}</div></td></tr>`;
      }).join('')}</tbody></table></div>`}</div>`;
      this.bulk();
    },
    pick(id, on) { on ? this.sel.add(id) : this.sel.delete(id); this.bulk(); },
    selAll(on) { document.querySelectorAll('.conf-ck').forEach(c => { c.checked = on; on ? this.sel.add(c.dataset.id) : this.sel.delete(c.dataset.id); }); this.bulk(); },
    bulk() {
      const el = document.getElementById('conf-bulk'); if (!el) return;
      el.innerHTML = this.sel.size ? `<div class="flex items-center gap-3 flex-wrap bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 mb-3"><span class="text-sm text-emerald-800 font-semibold">${this.sel.size} nota(s) selecionada(s)</span><button onclick="ModConferencia.bulkLaunch()" class="brand-btn bg-emerald-600 text-white hover:bg-emerald-700 text-sm">✔ Marcar todas como Lançadas</button></div>` : '';
    },
    bulkLaunch() {
      const all = [...this.sel], ids = all.filter(id => !this.D.notes.find(n => n.id === id)?.incompleta), inc = all.length - ids.length;
      if (inc) UI.toast(`${inc} nota(s) ainda sem os dados completos: abra cada uma em 📝 Completar.`, 'warning', 7000);
      if (!ids.length) return;
      UI.confirm(`Marcar ${ids.length} nota(s) como Lançada(s)?`, () => this.setLaunch(ids, 'lancada'));
    },
    async quick(id, st) {
      if (st === 'lancada' && (await DB.getById('notes_fiscal', id)).data?.incompleta) { UI.toast('Complete os dados da nota para marcar como Lançada', 'info'); return NotaFix.open(id, true); }
      return this.setLaunch([id], st);
    },
    askReturn(id) {
      if (!RBAC.can('canCheckNotes')) { UI.toast('Sem permissão', 'error'); return; }
      UI.openModal({ title: '↩ Devolver nota', size: 'max-w-md', body: `<div><label class="brand-label" for="cf-reason">Motivo da devolução *</label><textarea id="cf-reason" class="brand-input h-24 resize-none" maxlength="500" placeholder="Ex: falta anexar o comprovante / setor incorreto"></textarea></div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="ModConferencia.doReturn('${esc(id)}')" class="brand-btn bg-red-600 text-white hover:bg-red-700">Devolver</button>` });
    },
    async doReturn(id) {
      const r = (document.getElementById('cf-reason')?.value || '').trim();
      if (r.length < 3) { UI.toast('Informe o motivo da devolução', 'warning'); return; }
      UI.closeModal(); await this.setLaunch([id], 'devolvida', r);
    },
    async setLaunch(ids, status, note = null) {
      if (!RBAC.can('canCheckNotes')) { UI.toast('Sem permissão para conferir notas', 'error'); return false; }
      let ok = 0; const fails = [];
      for (const id of ids) {
        try {
          if (S.demoMode) {
            await DB.update('notes_fiscal', id, { launch_status: status, checked_by: status === 'a_lancar' ? null : S.user.id, checked_at: status === 'a_lancar' ? null : new Date().toISOString(), launch_note: note });
          } else {
            const { error } = await S.sbClient.rpc('mark_note_launched', { p_id: id, p_status: status, p_note: note });
            if (error) throw DB._err(error, 'Conferência');
          }
          ok++;
        } catch (e) { fails.push(X.sqlHint(e)); }
      }
      if (ok) UI.toast(status === 'lancada' ? `✔ ${ok} nota(s) marcada(s) como Lançada` : status === 'devolvida' ? 'Nota devolvida' : status === 'em_analise' ? 'Nota em análise' : 'Conferência reaberta', 'success');
      if (fails.length) UI.toast(fails[0] + (fails.length > 1 ? ` (+${fails.length - 1} erro(s))` : ''), 'error', 7000);
      this.sel.clear(); App.updateBadges(); X.updateConfBadge();
      if (!document.getElementById('modal-overlay')?.classList.contains('hidden') && document.getElementById('origin-box')) { UI.closeModal(); }
      if (S.module === 'conferencia') await this.render(); else X.refresh();
      return ok > 0;
    },
    async editOrigin(id) {
      const { data: n } = await DB.getById('notes_fiscal', id); if (!n) return;
      const [sec, { data: profiles }] = await Promise.all([X.sectors(), DB.get('profiles')]);
      this._p = profiles;
      UI.openModal({ title: '✏️ Alterar origem da nota', size: 'max-w-md', body: `<div class="space-y-4"><p class="text-sm text-slate-500">${esc(n.emitter_name)} · ${esc(n.fiscal_note_number || '–')}</p>
        <div><label class="brand-label" for="eo-sector">Setor / categoria</label>${X.sectorFields('eo', sec.list, n.sector_id, '—')}</div>
        <div><label class="brand-label" for="eo-req">Solicitante</label>${X.reqFields('eo', profiles, n.requester_id || '', n.requester_id ? '' : (n.requester_name || ''))}</div></div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="ModConferencia.saveOrigin('${esc(id)}')" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Salvar</button>` });
    },
    async saveOrigin(id) {
      const rq = X.readReq('eo', this._p || []), err = X.sectorErr('eo', false) || rq.err;
      if (err) { UI.toast(err, 'warning'); return; }
      let sector;
      try { sector = await X.resolveSector('eo'); } catch (e) { UI.toast((e.cause ? X.sqlHint(e) : e.message), 'error', 8000); return; }
      try {
        if (S.demoMode) await DB.update('notes_fiscal', id, { sector_id: sector, requester_id: rq.id, requester_name: rq.name });
        else { const { error } = await S.sbClient.rpc('update_note_origin', { p_id: id, p_sector: sector, p_requester: rq.id, p_requester_name: rq.name }); if (error) throw DB._err(error, 'Origem'); }
      } catch (e) { UI.toast(X.sqlHint(e), 'error', 7000); return; }
      UI.closeModal(); UI.toast('✅ Origem atualizada', 'success'); X.refresh();
    },
    exportCsv() {
      const D = this.D; const rows = this._base(); if (!rows.length) { UI.toast('Nada para exportar', 'warning'); return; }
      const n2 = v => String(round2(v)).replace('.', ','), q = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
      const L = [['Nota', 'Emitente', 'Loja', 'Setor', 'Solicitante', 'Valor', 'Pagamento', 'Conferência', 'Conferido por', 'Conferido em', 'Observação'].join(';')];
      rows.forEach(n => L.push([q(n.fiscal_note_number), q(n.emitter_name), q(D.projects.find(p => p.id === n.project_id)?.name), q(D.sectors.find(s => s.id === n.sector_id)?.name), q(X.requesterName(n, D.profiles)), n.incompleta ? '' : n2(n.net_amount), q(STATUS_LABELS[n.status]), q(LAUNCH[lsOf(n)].l), q(D.profiles.find(p => p.id === n.checked_by)?.full_name), n.checked_at || '', q(n.launch_note)].join(';')));
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + L.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = `conferencia-${S.period || 'todos'}.csv`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
  };
  window.ModConferencia = ModConferencia;

  // ═══════════ SETORES ═══════════
  const ModSetores = {
    async render() {
      if (!RBAC.can('canManageSectors')) return X.denied('Seu papel não tem permissão para gerir setores.');
      const [sec, { data: profiles }, { data: notes }] = await Promise.all([X.sectors(), DB.get('profiles'), DB.get('notes_fiscal')]);
      this.list = sec.list;
      const uc = {}, nc = {}; profiles.forEach(p => { if (p.sector_id) uc[p.sector_id] = (uc[p.sector_id] || 0) + 1; }); notes.forEach(n => { if (n.sector_id) nc[n.sector_id] = (nc[n.sector_id] || 0) + 1; });
      this.uc = uc; this.nc = nc;
      UI.render(`<div class="p-6 fade-in max-w-5xl"><div class="flex items-center justify-between mb-5 flex-wrap gap-3"><div><h1 class="text-xl font-bold text-slate-800">Setores</h1><p class="text-sm text-slate-500 mt-0.5">Setores usados para informar “de quem é a nota” e para o acompanhamento.</p></div>
        <button onclick="ModSetores.openForm()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700 shadow-sm">+ Novo setor</button></div>
        ${sec.missing ? '<div class="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-5 text-sm text-amber-800">Tabela de setores indisponível. Execute <b>supabase/arf-1.7.sql</b> no Supabase.</div>' : ''}
        <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">${this.list.length === 0 ? `<div class="p-8 text-center"><p class="text-slate-400 text-sm mb-3">Nenhum setor cadastrado.</p>${sec.missing ? '' : `<button onclick="ModSetores.seed()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Criar setores padrão</button>`}</div>` : `<div class="overflow-x-auto"><table class="brand-table"><thead><tr><th>Setor</th><th>Código</th><th>Descrição</th><th class="text-center">Usuários</th><th class="text-center">Notas</th><th>Status</th><th class="text-center">Ações</th></tr></thead><tbody>
        ${this.list.map(s => `<tr><td class="font-semibold text-slate-800">${esc(s.name)}</td><td class="font-mono text-xs">${esc(s.code || '–')}</td><td class="text-xs text-slate-500">${esc(s.description || '–')}</td><td class="text-center">${uc[s.id] || 0}</td><td class="text-center">${nc[s.id] || 0}</td>
        <td>${s.is_active !== false ? '<span class="badge bg-emerald-100 text-emerald-700">Ativo</span>' : '<span class="badge bg-slate-100 text-slate-600">Inativo</span>'}</td>
        <td class="text-center"><div class="flex justify-center gap-1"><button onclick="ModSetores.openForm('${esc(s.id)}')" class="text-xs px-2 py-1 rounded hover:bg-slate-100" title="Editar">✏️</button><button onclick="ModSetores.toggle('${esc(s.id)}')" class="text-xs px-2 py-1 rounded hover:bg-slate-100" title="${s.is_active !== false ? 'Desativar' : 'Reativar'}">${s.is_active !== false ? '⏸' : '▶'}</button><button onclick="ModSetores.remove('${esc(s.id)}')" class="text-xs px-2 py-1 rounded hover:bg-red-50" title="Excluir">🗑️</button></div></td></tr>`).join('')}</tbody></table></div>`}</div></div>`);
    },
    openForm(id = '') {
      const s = this.list.find(x => x.id === id) || {};
      UI.openModal({ title: id ? '✏️ Editar setor' : '+ Novo setor', size: 'max-w-md', body: `<div class="space-y-4">
        <div><label class="brand-label" for="sc-name">Nome *</label><input id="sc-name" class="brand-input" maxlength="60" value="${esc(s.name || '')}" placeholder="Ex: Compras" /></div>
        <div><label class="brand-label" for="sc-code">Código</label><input id="sc-code" class="brand-input font-mono" maxlength="20" value="${esc(s.code || '')}" placeholder="COMP" /></div>
        <div><label class="brand-label" for="sc-desc">Descrição</label><input id="sc-desc" class="brand-input" maxlength="200" value="${esc(s.description || '')}" /></div></div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="ModSetores.save('${esc(id)}')" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Salvar</button>` });
    },
    async save(id) {
      if (!RBAC.can('canManageSectors')) { UI.toast('Sem permissão', 'error'); return; }
      const g = x => (document.getElementById(x)?.value || '').trim();
      const name = g('sc-name'), code = g('sc-code').toUpperCase(), desc = g('sc-desc');
      if (name.length < 2) { UI.toast('Informe o nome do setor (mín. 2 letras)', 'warning'); return; }
      if (this.list.some(x => x.id !== id && (x.name || '').trim().toLowerCase() === name.toLowerCase())) { UI.toast('Já existe um setor com esse nome', 'warning'); return; }
      try {
        const row = { name, code: code || null, description: desc || null };
        if (id) await DB.update('sectors', id, row); else await DB.insert('sectors', { ...row, is_active: true });
      } catch (e) { UI.toast(X.sqlHint(e), 'error', 7000); return; }
      UI.closeModal(); UI.toast('✅ Setor salvo', 'success'); await this.render();
    },
    async toggle(id) {
      const s = this.list.find(x => x.id === id); if (!s) return;
      try { await DB.update('sectors', id, { is_active: s.is_active === false }); } catch (e) { UI.toast(X.sqlHint(e), 'error'); return; }
      await this.render();
    },
    remove(id) {
      const s = this.list.find(x => x.id === id); if (!s) return;
      const u = this.uc[id] || 0, n = this.nc[id] || 0;
      if (u || n) { UI.toast(`“${s.name}” está em uso (${u} usuário(s), ${n} nota(s)). Desative em vez de excluir.`, 'warning', 7000); return; }
      UI.confirm(`Excluir o setor “${s.name}”?`, async () => { try { await DB.delete('sectors', id); } catch (e) { UI.toast(X.sqlHint(e), 'error'); return; } UI.toast('Setor excluído', 'info'); await this.render(); }, { danger: true });
    },
    async seed() {
      try { for (const s of SECTOR_SEED) await DB.insert('sectors', { name: s.name, code: s.code, is_active: true }); } catch (e) { UI.toast(X.sqlHint(e), 'error'); return; }
      UI.toast('✅ Setores padrão criados', 'success'); await this.render();
    },
  };
  window.ModSetores = ModSetores;

  // ═══════════ USUÁRIOS (CRUD fácil, delegável via canCrudUsers) ═══════════
  async function manage(body) {
    const { data, error } = await sbClient.functions.invoke('manage-user', { body });
    if (error) {
      let m = error.message; const st = error.context?.status; try { const j = await error.context.json(); m = j.error || j.message || m; } catch { }
      if (st === 404) m = 'not found';
      if (/Failed to send|FunctionsFetchError|not found|404/i.test(m)) m = 'Função manage-user não publicada. Rode: supabase functions deploy manage-user --no-verify-jwt';
      throw new Error(m);
    }
    if (data?.error) throw new Error(data.error);
    return data;
  }
  const canTouch = u => X.actorPriv() || !PRIV.includes(u.role);
  const roleOptions = (sel, self) => RBAC.roles.filter(r => X.actorPriv() || !PRIV.includes(r.key) || r.key === sel)
    .map(r => `<option value="${esc(r.key)}" ${r.key === sel ? 'selected' : ''}>${esc(r.label)}</option>`).join('');

  Object.assign(ModUsuarios, {
    f: { q: '', role: '', status: '' },
    async render() {
      if (!X.canUsers()) return X.denied('Seu papel não tem permissão para gerenciar usuários.');
      const [{ data: profiles }, sec] = await Promise.all([DB.get('profiles'), X.sectors(), UserStores.loadNames()]);
      this.D = { profiles, sectors: sec.list };
      UI.render(`<div class="p-6 fade-in"><div class="flex items-center justify-between mb-5 flex-wrap gap-3"><div><h1 class="text-xl font-bold text-slate-800">Usuários</h1><p class="text-sm text-slate-500 mt-0.5">${profiles.length} usuário(s) · crie, edite, desative, redefina a senha ou exclua</p></div>
        <button onclick="ModUsuarios.openNew()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700 shadow-sm">+ Criar usuário</button></div>
        ${!S.demoMode ? '<div class="bg-blue-50 border border-blue-200 rounded-xl p-3 mb-4 text-xs text-blue-800">As contas são criadas no servidor (Edge Function <code>manage-user</code>), já confirmadas. A senha inicial aparece uma única vez após criar — copie e envie ao usuário.</div>' : ''}
        <div class="flex gap-3 flex-wrap mb-4"><input class="brand-input" style="width:16rem" placeholder="Buscar nome, e-mail, departamento…" value="${esc(this.f.q)}" oninput="ModUsuarios.setFilter('q',this.value)" />
          <select class="brand-input" style="width:auto" onchange="ModUsuarios.setFilter('role',this.value)"><option value="">Todos os papéis</option>${RBAC.roles.map(r => `<option value="${esc(r.key)}" ${r.key === this.f.role ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select>
          <select class="brand-input" style="width:auto" onchange="ModUsuarios.setFilter('status',this.value)"><option value="">Todos</option><option value="ativo" ${this.f.status === 'ativo' ? 'selected' : ''}>Ativos</option><option value="inativo" ${this.f.status === 'inativo' ? 'selected' : ''}>Inativos</option></select></div>
        <div id="usr-table" class="bg-white rounded-xl border border-slate-200 overflow-hidden mb-5"></div>
        ${RBAC.can('canManageUsers') ? ModPapeis.matrixHtml() : ''}</div>`);
      this.draw();
    },
    setFilter(k, v) { this.f[k] = v; clearTimeout(this._t); this._t = setTimeout(() => this.draw(), k === 'q' ? 200 : 0); },
    draw() {
      const el = document.getElementById('usr-table'); if (!el) return;
      const { profiles, sectors } = this.D, q = this.f.q.trim().toLowerCase();
      const rows = profiles.filter(u => (!q || `${u.full_name || ''} ${u.email || ''} ${u.department || ''}`.toLowerCase().includes(q)) && (!this.f.role || u.role === this.f.role) && (!this.f.status || (this.f.status === 'ativo') === (u.is_active !== false)))
        .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'pt-BR'));
      el.innerHTML = rows.length === 0 ? UI.empty('Nenhum usuário encontrado', '👥') : `<div class="overflow-x-auto"><table class="brand-table"><thead><tr><th>Usuário</th><th>E-mail</th><th>Papel</th><th>Loja / setor</th><th>Departamento</th><th>Status</th><th class="text-center">Ações</th></tr></thead><tbody>
      ${rows.map(u => { const me = u.id === S.user.id, ok = canTouch(u), id = esc(u.id);
        return `<tr><td><div class="flex items-center gap-3"><div class="w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-bold flex-shrink-0 bg-brand-600">${esc(Fmt.initials(u.full_name))}</div><p class="font-semibold text-slate-800 text-sm">${esc(u.full_name)}${me ? ' <span class="text-[10px] text-slate-400">(você)</span>' : ''}</p></div></td>
        <td class="text-slate-500 text-xs font-mono">${esc(u.email || '–')}</td><td><span class="badge bg-brand-100 text-brand-800">${esc(ROLE_LABELS[u.role] || u.role)}</span>${Object.keys(u.extra_perms || {}).filter(k => u.extra_perms[k]).length ? `<span class="badge bg-purple-100 text-purple-800 ml-1" title="${esc(PERMS.filter(p => u.extra_perms[p[0]]).map(p => p[1]).join(', '))}">+${Object.keys(u.extra_perms).filter(k => u.extra_perms[k]).length} extra</span>` : ''}</td>
        <td class="text-xs text-slate-600">${UserStores.label(u) ? `📍 ${esc(UserStores.label(u))}<br>` : ''}${esc(sectors.find(s => s.id === u.sector_id)?.name || '–')}</td><td class="text-slate-500 text-sm">${esc(u.department || '–')}</td>
        <td>${u.is_active !== false ? '<span class="badge bg-emerald-100 text-emerald-700">Ativo</span>' : '<span class="badge bg-red-100 text-red-700">Inativo</span>'}</td>
        <td class="text-center">${ok ? `<div class="flex justify-center gap-1"><button onclick="ModUsuarios.editRole('${id}')" class="text-xs px-2 py-1 rounded hover:bg-slate-100" title="Editar">✏️</button>${X.actorPriv() && !me && !PRIV.includes(u.role) ? `<button onclick="ModUsuarios.openPerms('${id}')" class="text-xs px-2 py-1 rounded hover:bg-purple-50" title="Permissões extras desta pessoa">🔐</button>` : ''}<button onclick="ModUsuarios.resetPass('${id}')" class="text-xs px-2 py-1 rounded hover:bg-slate-100" title="Redefinir senha">🔑</button>${me ? '' : `<button onclick="ModUsuarios.toggleActive('${id}',${u.is_active === false})" class="text-xs px-2 py-1 rounded ${u.is_active !== false ? 'text-red-600 hover:bg-red-50' : 'text-emerald-600 hover:bg-emerald-50'}" title="${u.is_active !== false ? 'Desativar' : 'Reativar'}">${u.is_active !== false ? '🚫' : '✅'}</button><button onclick="ModUsuarios.remove('${id}')" class="text-xs px-2 py-1 rounded hover:bg-red-50" title="Excluir">🗑️</button>`}</div>` : '<span class="text-xs text-slate-300" title="Somente administrador/desenvolvedor">🔒</span>'}</td></tr>`; }).join('')}</tbody></table></div>`;
    },
    sectorSelect(id, sel) { return `<select id="${id}" class="brand-input"><option value="">— sem setor —</option>${this.D.sectors.filter(s => s.is_active !== false || s.id === sel).map(s => `<option value="${esc(s.id)}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`; },
    genFill(id) { const e = document.getElementById(id); if (e) { e.value = X.genPass(); e.type = 'text'; } },
    openNew() {
      if (!X.canUsers()) { UI.toast('Sem permissão', 'error'); return; }
      UI.openModal({ title: '+ Criar usuário', size: 'max-w-md', body: `<div class="space-y-4">
        ${S.demoMode ? '<div class="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-700">🧪 Modo demo: usuário salvo localmente apenas.</div>' : ''}
        <div><label class="brand-label" for="un-name">Nome completo *</label><input id="un-name" class="brand-input" maxlength="120" /></div>
        <div><label class="brand-label" for="un-email">E-mail *</label><input id="un-email" type="email" class="brand-input" autocomplete="off" /></div>
        <div><label class="brand-label" for="un-pass">Senha inicial *</label><div class="flex gap-2"><input id="un-pass" type="text" class="brand-input font-mono" autocomplete="new-password" placeholder="Mínimo 8 caracteres" /><button type="button" onclick="ModUsuarios.genFill('un-pass')" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50 whitespace-nowrap" title="Gerar senha forte">🎲 Gerar</button></div></div>
        <div class="grid grid-cols-2 gap-4"><div><label class="brand-label" for="un-role">Papel *</label><select id="un-role" class="brand-input">${roleOptions('caixa')}</select></div><div><label class="brand-label" for="un-sector">Setor</label>${this.sectorSelect('un-sector', '')}</div></div>
        <div><label class="brand-label" for="un-dept">Departamento</label><input id="un-dept" class="brand-input" maxlength="80" /></div>
        <div id="usr-error" class="hidden bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-700"></div></div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button id="usr-save-btn" onclick="ModUsuarios.saveNew()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Criar usuário</button>` });
      this.genFill('un-pass'); UserStores.mount('un-role');
    },
    async saveNew() {
      const g = id => (document.getElementById(id)?.value || '').trim();
      const name = g('un-name'), email = g('un-email').toLowerCase(), pass = document.getElementById('un-pass')?.value || '', role = g('un-role') || 'caixa', sector = g('un-sector') || null, dept = g('un-dept') || null;
      const err = document.getElementById('usr-error'), btn = document.getElementById('usr-save-btn');
      if (!X.canUsers()) { UI.toast('Sem permissão', 'error'); return; }
      if (name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { UI.toast('Informe nome e um e-mail válido', 'warning'); return; }
      if (!S.demoMode && pass.length < 8) { UI.toast('A senha deve ter ao menos 8 caracteres', 'warning'); return; }
      if (PRIV.includes(role) && !X.actorPriv()) { UI.toast('Somente administrador/desenvolvedor atribui este papel', 'error'); return; }
      const sWarn = UserStores.check(role), stores = UserStores.read(role); if (sWarn) { UI.toast(sWarn, 'warning'); return; }
      err?.classList.add('hidden'); if (btn) { btn.disabled = true; btn.textContent = 'Criando…'; }
      try {
        const novo = S.demoMode ? (await DB.insert('profiles', { full_name: name, email, role, department: dept, sector_id: sector, is_active: true })).data
          : await manage({ action: 'create', email, password: pass, full_name: name, role, department: dept, sector_id: sector });
        // O usuário já existe: falha aqui vira aviso, para a senha inicial não se perder.
        if (stores.length) { try { await UserStores.save(novo.id, stores); } catch (e) { UI.toast('Usuário criado, mas a loja não foi gravada. Edite o usuário e marque a loja. ' + e.message, 'error', 10000); } }
        UI.closeModal(); await this.render(); this.showCred(name, email, S.demoMode ? '' : pass, 'Usuário criado');
      } catch (e) {
        const m = { 'User already registered': 'Este e-mail já está cadastrado.', 'A user with this email address has already been registered': 'Este e-mail já está cadastrado.' };
        if (err) { err.textContent = m[e.message] || X.sqlHint(e) || 'Erro ao criar usuário.'; err.classList.remove('hidden'); }
        if (btn) { btn.disabled = false; btn.textContent = 'Criar usuário'; }
      }
    },
    showCred(name, email, pass, title) {
      this._cred = `Acesso ao sistema\nE-mail: ${email}${pass ? '\nSenha: ' + pass : ''}`;
      UI.openModal({ title: '✅ ' + title, size: 'max-w-md', body: `<div class="space-y-3"><p class="text-sm text-slate-600"><b>${esc(name)}</b></p>
        <div class="bg-slate-50 border border-slate-200 rounded-xl p-4 font-mono text-sm space-y-1"><p>E-mail: <b>${esc(email)}</b></p>${pass ? `<p>Senha: <b>${esc(pass)}</b></p>` : ''}</div>
        ${pass ? '<p class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">Esta senha só aparece agora. Copie e envie ao usuário; ele pode trocá-la em “Esqueci a senha”.</p>' : ''}</div>`,
        footer: `<button onclick="ModUsuarios._cred=null;UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Fechar</button><button onclick="ModUsuarios.copyCred()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">📋 Copiar acesso</button>` });
    },
    async copyCred() { UI.toast((await X.copy(this._cred || '')) ? '📋 Copiado' : 'Não foi possível copiar', 'info', 2000); },
    async editRole(id) {
      const u = this.D?.profiles.find(p => p.id === id) || (await DB.getById('profiles', id)).data; if (!u) return;
      if (!canTouch(u)) { UI.toast('Somente administrador/desenvolvedor gerencia esta conta', 'error'); return; }
      const me = id === S.user.id;
      UI.openModal({ title: `✏️ Editar — ${u.full_name}`, size: 'max-w-md', body: `<div class="space-y-4">
        <div><label class="brand-label" for="ue-name">Nome</label><input id="ue-name" class="brand-input" maxlength="120" value="${esc(u.full_name)}" /></div>
        ${S.demoMode ? '' : `<div><label class="brand-label" for="ue-email">E-mail</label><input id="ue-email" type="email" class="brand-input" value="${esc(u.email || '')}" /></div>`}
        <div class="grid grid-cols-2 gap-4"><div><label class="brand-label" for="ue-role">Papel</label><select id="ue-role" class="brand-input" ${me ? 'disabled title="Você não pode alterar o próprio papel"' : ''}>${roleOptions(u.role)}</select></div><div><label class="brand-label" for="ue-sector">Setor</label>${this.sectorSelect('ue-sector', u.sector_id || '')}</div></div>
        <div><label class="brand-label" for="ue-dept">Departamento</label><input id="ue-dept" class="brand-input" maxlength="80" value="${esc(u.department || '')}" /></div>
        <div id="ue-error" class="hidden bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-700"></div></div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="ModUsuarios.saveRole('${esc(id)}')" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Salvar</button>` });
      UserStores.mount('ue-role', id);
    },
    async saveRole(id) {
      const g = x => (document.getElementById(x)?.value || '').trim();
      const u = this.D.profiles.find(p => p.id === id) || {}; const name = g('ue-name'), err = document.getElementById('ue-error');
      if (name.length < 2) { UI.toast('Informe o nome', 'warning'); return; }
      const newRole = g('ue-role') || u.role, sWarn = UserStores.check(newRole), stores = UserStores.read(newRole); if (sWarn) { UI.toast(sWarn, 'warning'); return; }
      const f = { full_name: name, department: g('ue-dept') || null, sector_id: g('ue-sector') || null };
      const roleEl = document.getElementById('ue-role'); if (roleEl && !roleEl.disabled && roleEl.value !== u.role) f.role = roleEl.value;
      try {
        if (S.demoMode) await DB.update('profiles', id, f);
        else { const body = { action: 'update', id, ...f }; const em = g('ue-email').toLowerCase(); if (em && em !== (u.email || '').toLowerCase()) body.email = em; await manage(body); }
        if (id !== S.user.id) await UserStores.save(id, stores);
      } catch (e) { if (err) { err.textContent = X.sqlHint(e); err.classList.remove('hidden'); } return; }
      UI.closeModal(); UI.toast('✅ Usuário atualizado', 'success'); await this.render();
    },
    async toggleActive(id, val) {
      if (!X.canUsers()) { UI.toast('Sem permissão', 'error'); return; }
      if (id === S.user.id) { UI.toast('Você não pode desativar a si mesmo', 'warning'); return; }
      try { if (S.demoMode) await DB.update('profiles', id, { is_active: val }); else await manage({ action: 'set_active', id, is_active: val }); }
      catch (e) { UI.toast(e.message, 'error', 6000); return; }
      UI.toast(val ? 'Usuário reativado' : 'Usuário desativado', val ? 'success' : 'info'); await this.render();
    },
    openPerms(id) {
      if (!X.actorPriv()) { UI.toast('Somente administrador/desenvolvedor concede permissões', 'error'); return; }
      const u = this.D.profiles.find(p => p.id === id); if (!u) return;
      if (PRIV.includes(u.role)) { UI.toast('Administrador/Desenvolvedor já tem todas as permissões', 'info'); return; }
      const fromRole = RBAC.rules[u.role] || {}, ex = u.extra_perms || {};
      const list = PERMS.filter(p => p[0] !== 'canManageUsers').sort((a, b) => (b[0] === 'canCrudUsers') - (a[0] === 'canCrudUsers'));
      const row = ([k, l, h]) => {
        const inRole = !!fromRole[k];
        return '<label class="flex items-start gap-2 p-2.5 rounded-lg border ' + (k === 'canCrudUsers' ? 'border-purple-300 bg-purple-50' : 'border-slate-200') + (inRole ? ' opacity-60' : ' cursor-pointer hover:bg-slate-50') + '">'
          + '<input type="checkbox" class="xp-perm mt-0.5" data-perm="' + k + '" ' + (inRole || ex[k] ? 'checked' : '') + ' ' + (inRole ? 'disabled' : '') + '/>'
          + '<span><span class="block text-sm font-medium text-slate-700">' + esc(l) + (inRole ? ' <span class="text-xs text-slate-400">(já vem do papel)</span>' : '') + '</span>'
          + '<span class="block text-xs text-slate-400">' + esc(h) + '</span></span></label>';
      };
      UI.openModal({
        title: '🔐 Permissões extras — ' + u.full_name, size: 'max-w-lg',
        body: '<div class="space-y-3"><p class="text-sm text-slate-600">Papel: <b>' + esc(ROLE_LABELS[u.role] || u.role) + '</b>. Marque o que esta pessoa <b>também</b> pode fazer, além do papel dela. Para liberar a um papel inteiro, use <b>Papéis e Permissões</b>.</p>'
          + '<div class="grid grid-cols-1 gap-2">' + list.map(row).join('') + '</div>'
          + '<div id="xp-error" class="hidden bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-700"></div></div>',
        footer: '<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="ModUsuarios.savePerms(\'' + esc(id) + '\')" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Salvar permissões</button>',
      });
    },
    async savePerms(id) {
      if (!X.actorPriv()) { UI.toast('Sem permissão', 'error'); return; }
      const ep = {}; document.querySelectorAll('.xp-perm:not(:disabled)').forEach(c => { if (c.checked) ep[c.dataset.perm] = true; });
      try { if (S.demoMode) await DB.update('profiles', id, { extra_perms: ep }); else await manage({ action: 'set_perms', id, extra_perms: ep }); }
      catch (e) { const er = document.getElementById('xp-error'); if (er) { er.textContent = e.message; er.classList.remove('hidden'); } return; }
      UI.closeModal(); UI.toast('✅ Permissões atualizadas', 'success'); await this.render();
    },
    resetPass(id) {
      const u = this.D.profiles.find(p => p.id === id); if (!u) return;
      if (S.demoMode) { UI.toast('Modo demo: não há senha para redefinir.', 'info'); return; }
      UI.openModal({ title: `🔑 Redefinir senha — ${u.full_name}`, size: 'max-w-md', body: `<div class="space-y-3"><label class="brand-label" for="rp-pass">Nova senha *</label><div class="flex gap-2"><input id="rp-pass" type="text" class="brand-input font-mono" autocomplete="new-password" /><button type="button" onclick="ModUsuarios.genFill('rp-pass')" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50 whitespace-nowrap">🎲 Gerar</button></div><p class="text-xs text-slate-400">O usuário será desconectado das sessões antigas ao entrar com a nova senha.</p></div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="ModUsuarios.saveReset('${esc(id)}')" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Redefinir</button>` });
      this.genFill('rp-pass');
    },
    async saveReset(id) {
      const u = this.D.profiles.find(p => p.id === id) || {}; const pass = document.getElementById('rp-pass')?.value || '';
      if (pass.length < 8) { UI.toast('A senha deve ter ao menos 8 caracteres', 'warning'); return; }
      try { await manage({ action: 'reset_password', id, password: pass }); } catch (e) { UI.toast(e.message, 'error', 6000); return; }
      UI.closeModal(); this.showCred(u.full_name, u.email || '', pass, 'Senha redefinida');
    },
    remove(id) {
      const u = this.D.profiles.find(p => p.id === id); if (!u) return;
      if (id === S.user.id) { UI.toast('Você não pode excluir a própria conta', 'warning'); return; }
      UI.confirm(`Excluir definitivamente “${u.full_name}”? Se houver notas ou pendências vinculadas, prefira desativar.`, async () => {
        try { if (S.demoMode) await DB.delete('profiles', id); else await manage({ action: 'delete', id }); }
        catch (e) { UI.toast(e.message, 'error', 7000); return; }
        UI.toast('Usuário excluído', 'info'); await this.render();
      }, { danger: true });
    },
  });

  // ═══════════ DEMONSTRAÇÃO ATUALIZADA (dados + troca de perfil) ═══════════
  const DEMO_PROFILES = [
    { id: 'usr-005', full_name: 'Paulo Mendes', email: 'paulo@demo.local', role: 'compras', department: 'Compras', sector_id: 'sec-001', is_active: true },
    { id: 'usr-006', full_name: 'Juliana Prado', email: 'juliana@demo.local', role: 'tesoureiro_assistente', department: 'Financeiro', sector_id: 'sec-002', is_active: true },
    { id: 'usr-007', full_name: 'Dev Demo', email: 'dev@demo.local', role: 'desenvolvedor', department: 'TI', sector_id: 'sec-003', is_active: true },
  ];
  const DEMO_SECT = { demo: 'sec-003', 'usr-001': 'sec-002', 'usr-002': 'sec-002', 'usr-003': 'sec-005', 'usr-004': 'sec-004' };
  const DEMO_NOTES = {
    'nf-001': { sector_id: 'sec-001', requester_id: 'usr-005', launch_status: 'lancada', checked_by: 'usr-002', checked_at: '2025-07-03T09:00:00Z' },
    'nf-002': { sector_id: 'sec-004', requester_id: 'usr-004', launch_status: 'em_analise', checked_by: 'usr-002', checked_at: '2025-07-04T10:00:00Z' },
    'nf-003': { sector_id: 'sec-005', requester_id: 'usr-003', launch_status: 'a_lancar' },
    'nf-004': { sector_id: 'sec-001', requester_id: 'usr-005', launch_status: 'lancada', checked_by: 'usr-002', checked_at: '2025-06-12T14:00:00Z' },
    'nf-005': { sector_id: 'sec-003', requester_id: null, requester_name: 'Eng. Carlos (obra)', launch_status: 'devolvida', checked_by: 'usr-002', checked_at: '2025-07-09T11:00:00Z', launch_note: 'Falta anexar a medição da obra.' },
  };
  // Idempotente: só preenche o que ainda não existe (nunca sobrescreve dados do usuário)
  function applyDemoSeed(d) {
    let ch = false; d.profiles = d.profiles || [];
    DEMO_PROFILES.forEach(p => { if (!d.profiles.some(x => x.id === p.id)) { d.profiles.push(clone(p)); ch = true; } });
    d.profiles.forEach(p => { if (p.sector_id === undefined && DEMO_SECT[p.id]) { p.sector_id = DEMO_SECT[p.id]; ch = true; } });
    (d.notes_fiscal || []).forEach(n => { const s = DEMO_NOTES[n.id]; if (s && n.launch_status === undefined && n.sector_id === undefined) { Object.assign(n, clone(s)); ch = true; } });
    return ch;
  }
  applyDemoSeed(SEED_DATA);
  X.ensureDemo = () => {
    if (!S.demoMode) return;
    const d = DB._data() || DB.init(); let ch = false;
    if (!d.sectors) { d.sectors = clone(SEED_DATA.sectors); ch = true; }
    if (applyDemoSeed(d)) ch = true;
    if (ch) DB._save(d);
  };

  const Demo = {
    async mount() {
      const top = document.getElementById('notif-btn'); if (!top) return;
      if (!document.getElementById('tour-btn')) top.insertAdjacentHTML('beforebegin', `<button id="tour-btn" type="button" class="p-1.5 rounded-lg text-slate-500 hover:text-brand-800 hover:bg-slate-100 transition-colors" title="Ver tutorial" aria-label="Ver tutorial" onclick="Tour.start(true)">❓</button>`);
      if (!document.getElementById('demo-role')) top.insertAdjacentHTML('beforebegin', `<label id="demo-role-wrap" class="hidden items-center gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1" title="Experimente o sistema com outro perfil"><span>🧪 Perfil</span><select id="demo-role" class="bg-transparent text-xs font-semibold focus:outline-none max-w-[9rem]" onchange="Demo.switchTo(this.value)"></select></label>`);
      const wrap = document.getElementById('demo-role-wrap'); if (!wrap) return;
      wrap.classList.toggle('hidden', !S.demoMode); wrap.classList.toggle('flex', !!S.demoMode);
      if (!S.demoMode) return;
      const { data } = await DB.get('profiles');
      const sel = document.getElementById('demo-role');
      sel.innerHTML = data.filter(p => p.is_active !== false && ROLE_LABELS[p.role]).map(p => `<option value="${esc(p.id)}">${esc(p.full_name)} — ${esc(ROLE_LABELS[p.role])}</option>`).join('');
      sel.value = S.user.id;
    },
    async switchTo(id) {
      if (!S.demoMode) return;
      const { data } = await DB.get('profiles'); const p = data.find(x => x.id === id); if (!p) return;
      Tour.end(false); UI.closeModal();
      S.user = { id: p.id, full_name: p.full_name, role: p.role, email: p.email || '', sector_id: p.sector_id || null, extra_perms: p.extra_perms || {} };
      document.getElementById('user-name').textContent = p.full_name;
      document.getElementById('user-role').textContent = ROLE_LABELS[p.role] || p.role;
      document.getElementById('user-avatar').textContent = Fmt.initials(p.full_name);
      document.querySelectorAll('[data-perm]').forEach(el => el.classList.toggle('hidden', !RBAC.can(el.dataset.perm)));
      X.applyNavPerms(); Custom.applyNav(); App.updateBadges();
      await App.navigate('dashboard'); UI.toast(`🧪 Agora você é ${p.full_name} (${ROLE_LABELS[p.role] || p.role})`, 'info', 3000);
      Tour.maybeStart();
    },
  };
  window.Demo = Demo;

  // ═══════════ TUTORIAL DE PRIMEIRO ACESSO (por usuário + dispositivo) ═══════════
  const TOUR_VER = '1';   // aumente para reexibir o tutorial a todos após grandes novidades
  const Tour = {
    i: 0, steps: [], open: false, _kd: null, _rs: null,
    key() { return `arf_tour_${TOUR_VER}_${S.demoMode ? 'demo_' + (S.user?.role || '') : (S.user?.id || 'x')}`; },
    seen() { try { return localStorage.getItem(this.key()) === '1'; } catch { return false; } },
    mark() { try { localStorage.setItem(this.key(), '1'); if (!localStorage.getItem('arf_device_first_seen')) localStorage.setItem('arf_device_first_seen', new Date().toISOString()); } catch { } },
    resetAll() { try { Object.keys(localStorage).filter(k => k.startsWith('arf_tour_')).forEach(k => localStorage.removeItem(k)); } catch { } UI.toast('Tutoriais reiniciados neste dispositivo', 'info'); },
    build() {
      const c = p => RBAC.can(p), nome = esc((S.user?.full_name || '').split(' ')[0] || ''), papel = esc(ROLE_LABELS[S.user?.role] || '');
      const nav = m => `.nav-item[data-module="${m}"]`;
      const st = [];
      st.push({ i: '👋', t: `Bem-vindo(a), ${nome}!`, x: `Você entrou como <b>${papel}</b>. Este tour rápido mostra só o que o seu perfil pode fazer. Leva menos de 1 minuto.${S.demoMode ? '<br><br>🧪 <b>Modo demonstração:</b> os dados ficam só neste navegador e você pode trocar de perfil a qualquer momento.' : ''}` });
      if (S.demoMode) st.push({ i: '🧪', t: 'Troque de perfil', x: 'Use este seletor para ver o sistema como <b>Compras</b>, <b>Tesoureiro Assistente</b>, <b>Contador</b>, <b>Desenvolvedor</b> e outros. Cada perfil enxerga menus e botões diferentes.', target: '#demo-role-wrap' });
      st.push({ i: '📅', t: 'Período de competência', x: 'Escolha aqui o mês que você está trabalhando. Notas, pendências e relatórios seguem este período.', target: '#period-selector' });
      if (c('canCreateNote')) st.push({ i: '⚡', t: 'Lançar uma nota', x: X.shortLaunch() ? 'Em <b>Notas Fiscais</b>, clique em <b>⚡ Lançar nota</b>. Tire a foto, escolha <b>o setor</b> (se não existir, crie na hora) e informe a <b>data de emissão</b>. Só isso: o resto é preenchido por quem confere.' : 'Em <b>Notas Fiscais</b>, clique em <b>⚡ Lançar nota</b>. Informe primeiro <b>o setor ou categoria</b> (se não existir, crie na hora) e <b>quem pediu a compra</b> (solicitante); depois emitente, valor e loja. Use <b>Salvar e lançar outra</b> para várias notas seguidas.', target: nav('notas-fiscais') });
      if (X.canSeeConf()) st.push({ i: '✔', t: 'Conferência de notas', x: c('canCheckNotes') ? 'Aqui chegam as notas lançadas. Confira cada uma e clique em <b>✔ Lançada</b> (ou <b>Em análise</b> / <b>Devolver</b> com o motivo). Dá para marcar várias de uma vez.' : 'Acompanhe aqui o andamento: quais notas estão <b>a lançar</b>, <b>em análise</b>, <b>lançadas</b> ou <b>devolvidas</b>, por setor. Sua visão é somente leitura.', target: nav('conferencia') });
      if (c('canApprove')) st.push({ i: '🏦', t: 'Aprovar, Pix e conciliar', x: 'Aprove as notas pendentes, gere o <b>Pix</b> (QR Code e copia-e-cola) e registre o pagamento conciliado.', target: nav('pix') });
      if (c('canSendPend')) st.push({ i: '💬', t: 'Pendências internas', x: 'Peça documentos ou esclarecimentos a um colega e acompanhe a conversa até resolver. O número vermelho mostra o que está aberto.', target: nav('pendencias') });
      if (c('canViewReports')) st.push({ i: '📋', t: 'Relatórios', x: 'Balancete mensal, relatório por loja e controle do imobilizado, com exportação e impressão.', target: nav('relatorio-mensal') });
      if (c('canManageSectors')) st.push({ i: '🏢', t: 'Setores', x: 'Cadastre os setores (Compras, Financeiro…) usados para dizer de quem é cada nota. Setores em uso podem ser desativados.', target: nav('setores') });
      if (X.canUsers()) st.push({ i: '👥', t: 'Usuários', x: 'Crie usuários em poucos cliques: nome, e-mail, papel e setor. A senha é gerada e fica copiável <b>uma única vez</b>. Também dá para redefinir senha, desativar e excluir.' + (c('canManageUsers') ? ' Use o <b>🔐</b> da linha para liberar a uma pessoa específica, ou <b>Papéis</b> para liberar a um cargo inteiro, o direito de criar usuários.' : ''), target: nav('usuarios') });
      if (c('canManageUsers')) st.push({ i: '🛡️', t: 'Papéis, permissões e personalização', x: 'Em <b>Papéis e Permissões</b> você cria cargos e escolhe o que cada um faz — inclusive liberar o CRUD de usuários ou a conferência a quem precisar. Em <b>Personalização</b> mude nomes, cores, menu e textos.', target: nav('papeis') });
      st.push({ i: '🔎', t: 'Busca e avisos', x: 'Procure notas, lojas e pendências pela busca do topo.' + (c('canUseCnpj') ? ' O botão <b>🔢 CNPJ</b> guarda CNPJs para copiar com um clique.' : '') + ' O 🔔 mostra o que precisa da sua atenção.', target: '#global-search' });
      st.push({ i: '📲', t: 'Tudo pronto!', x: 'Instale o ARF no celular ou computador (Configurações → Instalar App) para abrir mais rápido. Para rever este tutorial, clique em <b>❓</b> no topo.', target: '#tour-btn' });
      return st;
    },
    maybeStart() {
      if (!S.user || this.open || this.seen()) return;
      setTimeout(() => { if (S.user && !this.open && !this.seen() && !!document.getElementById('modal-overlay')?.classList.contains('hidden')) this.start(false); }, 700);
    },
    start(force) {
      if (!S.user) return; this.end(false);
      this.steps = this.build(); this.i = 0; this.open = true;
      document.body.insertAdjacentHTML('beforeend', `<div id="tour-root" style="position:fixed;inset:0;z-index:90" role="dialog" aria-modal="true" aria-labelledby="tour-title">
        <div id="tour-ring" style="position:fixed;pointer-events:none;transition:all .25s ease"></div>
        <div id="tour-card" style="position:fixed;background:#fff;border-radius:1rem;box-shadow:0 25px 50px rgba(0,0,0,.35);padding:1.25rem;width:min(23rem,calc(100vw - 2rem));box-sizing:border-box"></div></div>`);
      this._kd = e => { if (e.key === 'Escape') this.end(true); else if (e.key === 'ArrowRight') this.next(); else if (e.key === 'ArrowLeft') this.prev(); };
      this._rs = () => this.render(true);
      document.addEventListener('keydown', this._kd, true); window.addEventListener('resize', this._rs);
      this.render();
    },
    render(keep) {
      const s = this.steps[this.i], card = document.getElementById('tour-card'); if (!s || !card) return;
      let el = s.target ? document.querySelector(s.target) : null;
      if (el && (el.classList.contains('hidden') || el.closest('.hidden') || !el.getClientRects().length)) el = null;
      const mobile = window.innerWidth < 768;
      if (!keep) { if (el && el.closest('#sidebar') && mobile) App.openSidebar(); else if (mobile) App.closeSidebar(); }
      const last = this.i === this.steps.length - 1;
      card.innerHTML = `<div class="flex items-start justify-between gap-3"><div class="text-3xl leading-none">${s.i}</div><span class="text-xs text-slate-400 font-semibold">${this.i + 1} / ${this.steps.length}</span></div>
        <h3 id="tour-title" class="font-bold text-slate-800 text-base mt-2" data-nocustom>${s.t}</h3>
        <p class="text-sm text-slate-600 mt-1.5 leading-relaxed">${s.x}</p>
        <div class="flex items-center gap-1 mt-4">${this.steps.map((_, k) => `<span class="h-1.5 rounded-full ${k === this.i ? 'w-5 bg-brand-800' : 'w-1.5 bg-slate-200'}"></span>`).join('')}</div>
        <div class="flex items-center justify-between gap-2 mt-4"><button type="button" onclick="Tour.end(true)" class="text-xs text-slate-400 hover:text-slate-600">${last ? '' : 'Pular tutorial'}</button>
          <div class="flex gap-2">${this.i > 0 ? `<button type="button" onclick="Tour.prev()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50 text-sm">← Voltar</button>` : ''}<button type="button" id="tour-next" onclick="Tour.next()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700 text-sm">${last ? 'Concluir ✔' : 'Próximo →'}</button></div></div>`;
      if (el && !keep) el.scrollIntoView({ block: 'center', inline: 'nearest' });
      setTimeout(() => this.place(el, mobile), el && mobile && !keep ? 320 : 30);
      document.getElementById('tour-next')?.focus();
    },
    place(el, mobile) {
      const ring = document.getElementById('tour-ring'), card = document.getElementById('tour-card'); if (!ring || !card) return;
      const W = window.innerWidth, H = window.innerHeight;
      if (!el) {
        Object.assign(ring.style, { left: '0', top: '0', width: '100%', height: '100%', borderRadius: '0', background: 'rgba(15,23,42,.6)', boxShadow: 'none' });
      } else {
        const r = el.getBoundingClientRect();
        Object.assign(ring.style, { left: r.left - 6 + 'px', top: r.top - 4 + 'px', width: r.width + 12 + 'px', height: r.height + 8 + 'px', borderRadius: '12px', background: 'transparent', boxShadow: '0 0 0 3px #60A5FA, 0 0 0 9999px rgba(15,23,42,.6)' });
      }
      Object.assign(card.style, { left: '', top: '', right: '', bottom: '', transform: '' });
      const cw = card.offsetWidth, ch = card.offsetHeight;
      if (mobile) { Object.assign(card.style, { left: '1rem', right: '1rem', bottom: '1rem', width: 'auto' }); return; }
      card.style.width = 'min(23rem,calc(100vw - 2rem))';
      if (!el) { Object.assign(card.style, { left: '50%', top: '50%', transform: 'translate(-50%,-50%)' }); return; }
      const r = el.getBoundingClientRect(), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
      if (r.right + 18 + cw <= W - 12) Object.assign(card.style, { left: r.right + 18 + 'px', top: clamp(r.top - 8, 12, H - ch - 12) + 'px' });
      else if (r.bottom + 14 + ch <= H - 12) Object.assign(card.style, { left: clamp(r.left, 12, W - cw - 12) + 'px', top: r.bottom + 14 + 'px' });
      else Object.assign(card.style, { left: '50%', top: '50%', transform: 'translate(-50%,-50%)' });
    },
    next() { if (this.i >= this.steps.length - 1) return this.end(true); this.i++; this.render(); },
    prev() { if (this.i > 0) { this.i--; this.render(); } },
    end(mark) {
      const root = document.getElementById('tour-root'); if (root) root.remove();
      if (this._kd) { document.removeEventListener('keydown', this._kd, true); this._kd = null; }
      if (this._rs) { window.removeEventListener('resize', this._rs); this._rs = null; }
      if (this.open && mark) this.mark();
      this.open = false;
      if (window.innerWidth < 768) App.closeSidebar();
    },
  };
  window.Tour = Tour;
  // Cartão "Tutorial" em Configurações
  const _cfgRender = ModConfiguracoes.render.bind(ModConfiguracoes);
  ModConfiguracoes.render = function () {
    _cfgRender();
    const box = document.querySelector('#main-content .space-y-5');
    if (box) box.insertAdjacentHTML('beforeend', `<div class="bg-white rounded-xl border border-slate-200 p-5"><h3 class="font-bold text-slate-700 text-sm mb-2">🎓 Tutorial</h3><p class="text-xs text-slate-500 mb-3">O tutorial aparece no primeiro acesso de cada usuário em cada dispositivo. Você pode revê-lo quando quiser.</p><div class="flex gap-3 flex-wrap"><button onclick="Tour.start(true)" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">▶ Rever tutorial</button><button onclick="Tour.resetAll()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Reiniciar neste dispositivo</button></div></div>`);
  };

  // ═══════════ 1.9.0 · FOTO DA NOTA ═══════════
  // A foto (ou PDF) vai para o bucket privado "notas" do Supabase; a nota guarda só o caminho em
  // notes_fiscal.fiscal_note_url. No modo demo a imagem reduzida fica no próprio registro (data URL).
  // SQL necessário (modo real): supabase/arf-1.9.sql
  const NotaFoto = {
    BUCKET: 'notas', file: null,
    field() {
      return `<div class="bg-white border-2 border-dashed border-brand-200 rounded-xl p-4">
        <p class="text-xs font-bold text-brand-800 uppercase tracking-wide mb-3">📷 Foto da nota</p>
        <div class="flex items-center gap-3 flex-wrap">
          <label class="brand-btn bg-brand-800 text-white hover:bg-brand-700 cursor-pointer">📷 Tirar foto<input type="file" accept="image/*" capture="environment" class="hidden" onchange="NotaFoto.pick(this)" /></label>
          <label class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50 cursor-pointer">📁 Escolher arquivo<input type="file" accept="image/*,application/pdf" class="hidden" onchange="NotaFoto.pick(this)" /></label>
          <div id="qn-photo-prev" class="text-xs text-slate-400">Nenhuma foto ainda.</div>
        </div></div>`;
    },
    async shrink(f, max = 1800) {
      try {
        if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return f;
        const bmp = await createImageBitmap(f);
        const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
        if (k === 1 && f.size < 1048576) return f;
        const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
        return b ? new File([b], 'nota.jpg', { type: 'image/jpeg' }) : f;
      } catch { return f; }
    },
    async pick(input) {
      const f0 = input.files && input.files[0]; input.value = ''; if (!f0) return;
      if (!/^image\//.test(f0.type) && f0.type !== 'application/pdf') { UI.toast('Envie uma foto ou um PDF', 'warning'); return; }
      const f = await this.shrink(f0, S.demoMode ? 1000 : 1800);
      if (f.size > 20 * 1048576) { UI.toast('Arquivo muito grande (máx. 20 MB)', 'warning'); return; }
      if (S.demoMode && f.size > 1.5 * 1048576) { UI.toast('No modo demo use uma foto menor que 1,5 MB', 'warning'); return; }
      this.file = f; this.showPrev();
    },
    showPrev() {
      const el = document.getElementById('qn-photo-prev'); if (!el) return;
      if (!this.file) { el.innerHTML = 'Nenhuma foto ainda.'; return; }
      const kb = Math.round(this.file.size / 1024);
      if (this.file.type === 'application/pdf') { el.innerHTML = `<span class="text-slate-700 font-medium">📄 PDF anexado (${kb} KB)</span> <button type="button" onclick="NotaFoto.clear()" class="text-red-600 ml-2">remover</button>`; return; }
      const u = URL.createObjectURL(this.file);
      el.innerHTML = `<div class="flex items-center gap-2"><img src="${u}" alt="Foto da nota" class="h-16 w-16 object-cover rounded-lg border border-slate-200" /><span class="text-slate-600">✔ Foto pronta (${kb} KB)</span><button type="button" onclick="NotaFoto.clear()" class="text-red-600 ml-1">remover</button></div>`;
    },
    clear() { this.file = null; this.showPrev(); },
    errHint(e) {
      const m = String(e?.message || e || '');
      if (/bucket|not found|row-level|policy|403|unauthori/i.test(m)) return 'Não foi possível enviar a foto: execute supabase/arf-1.9.sql no Supabase. (' + m + ')';
      return 'Não foi possível enviar a foto: ' + m;
    },
    async upload(f) {
      if (S.demoMode) return await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(r.error); r.readAsDataURL(f); });
      const ext = f.type === 'application/pdf' ? 'pdf' : (f.type === 'image/png' ? 'png' : f.type === 'image/webp' ? 'webp' : 'jpg');
      const rnd = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
      const path = `${S.user.id}/${new Date().toISOString().slice(0, 7)}/${rnd}.${ext}`;
      const { error } = await S.sbClient.storage.from(this.BUCKET).upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false });
      if (error) throw error;
      return path;
    },
    async remove(ref) { if (!S.demoMode && ref && !/^(data:|https?:)/.test(ref)) await S.sbClient.storage.from(this.BUCKET).remove([ref]).catch(() => {}); },
    async url(ref) {
      if (!ref) return null;
      if (/^(data:|https?:)/.test(ref)) return ref;
      const { data, error } = await S.sbClient.storage.from(this.BUCKET).createSignedUrl(ref, 3600);
      if (error) throw error; return data.signedUrl;
    },
    isPdf: ref => /\.pdf($|\?)/i.test(ref || '') || /^data:application\/pdf/.test(ref || ''),
    detailBox(n) {
      if (!n.fiscal_note_url) return `<div id="nf-photo-box" class="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 flex items-center justify-between gap-2 flex-wrap"><span>📷 Esta nota foi lançada sem foto.</span>${NotaFix.canPhoto(n) ? `<button onclick="NotaFix.attach('${esc(n.id)}')" class="brand-btn bg-amber-600 text-white hover:bg-amber-700 text-xs">📷 Anexar foto</button>` : ''}</div>`;
      return `<div id="nf-photo-box" class="bg-white border border-slate-200 rounded-xl p-3"><div class="flex items-center justify-between mb-2"><p class="text-xs font-bold text-slate-500 uppercase tracking-wide">📷 Foto da nota</p><button onclick="NotaFoto.open('${esc(n.id)}')" class="text-xs text-blue-600 hover:underline">Abrir em tela cheia</button></div><div id="nf-photo-thumb" class="text-xs text-slate-400">Carregando…</div></div>`;
    },
    async fillThumb(n) {
      const box = document.getElementById('nf-photo-box'); if (box && box.parentElement) box.parentElement.prepend(box);
      const el = document.getElementById('nf-photo-thumb'); if (!el || !n.fiscal_note_url) return;
      try {
        const u = await this.url(n.fiscal_note_url);
        el.innerHTML = this.isPdf(n.fiscal_note_url) ? `<a href="${esc(u)}" target="_blank" rel="noopener" class="brand-btn border border-slate-300 text-slate-700 hover:bg-slate-50">📄 Abrir PDF da nota</a>`
          : `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Foto da nota" class="max-h-72 w-auto mx-auto rounded-lg border border-slate-200" /></a>`;
      } catch (e) { el.innerHTML = `<span class="text-red-600">${esc(this.errHint(e))}</span>`; }
    },
    async open(id) {
      const { data: n } = await DB.getById('notes_fiscal', id); if (!n || !n.fiscal_note_url) { UI.toast('Esta nota não tem foto', 'info'); return; }
      let u; try { u = await this.url(n.fiscal_note_url); } catch (e) { UI.toast(this.errHint(e), 'error', 7000); return; }
      const w = window.open(u, '_blank', 'noopener');
      if (!w) location.assign(u);
    },
  };
  window.NotaFoto = NotaFoto;

  // ═══════════ 1.9.1 · CORRIGIR / REENVIAR NOTA E ANEXAR FOTO DEPOIS ═══════════
  // Quem lançou corrige a nota (a lançar ou devolvida, ainda não aprovada) e ela volta para "a lançar".
  // Foto depois: quem lançou (antes de a nota ser lançada no sistema contábil) ou quem confere/aprova.
  // SQL necessário (modo real): supabase/arf-1.9.1.sql (funções resubmit_note e set_note_photo).
  const NotaFix = {
    canFix: n => !!n && n.status === 'pendente' && ['a_lancar', 'devolvida'].includes(lsOf(n)) && (n.created_by === S.user?.id || ['admin', 'desenvolvedor'].includes(S.user?.role)),
    canPhoto: n => !!n && n.status !== 'cancelada' && !n.fiscal_note_url && RBAC.can('canCreateNote') && (RBAC.can('canCheckNotes') || RBAC.can('canApprove') || (n.created_by === S.user?.id && lsOf(n) !== 'lancada')),
    canComplete: n => !!n && n.status === 'pendente' && lsOf(n) !== 'lancada' && (RBAC.can('canCheckNotes') || RBAC.can('canApprove')),
    hint(e) {
      const m = String(e?.message || e || '');
      if (/complete_note|fix_quick_note/i.test(m)) return 'Função ausente no banco: execute supabase/arf-1.14-nota-rapida.sql no Supabase.';
      if (/resubmit_note|set_note_photo|function .* does not exist|PGRST202|404/i.test(m)) return 'Função ausente no banco: execute supabase/arf-1.9.1.sql no Supabase.';
      return X.sqlHint(e);
    },
    // completar = true: quem confere/aprova preenche os dados olhando a foto; senão, quem lançou corrige
    async open(id, completar = false) {
      const { data: n } = await DB.getById('notes_fiscal', id); if (!n) return;
      if (!(completar ? this.canComplete(n) : this.canFix(n))) { UI.toast('Esta nota não pode mais ser corrigida aqui.', 'warning'); return; }
      const { data: projects } = await DB.get('projects');
      const devolv = lsOf(n) === 'devolvida'; NotaFoto.file = null; this._id = id; this._comp = completar;
      if (!completar && X.shortLaunch()) return this.openShort(n, devolv);
      const projs = projects.filter(p => p.status === 'ativo' || p.id === n.project_id);
      const quem = completar ? await Promise.all([X.sectors(), DB.get('profiles')]).then(([sec, { data: ps }]) => [sec.list.find(x => x.id === n.sector_id)?.name, ps.find(p => p.id === n.created_by)?.full_name].filter(Boolean).join(' · ')) : '';
      const conf = completar && RBAC.can('canCheckNotes');
      UI.openModal({
        title: completar ? (n.incompleta ? '📝 Completar nota' : '📝 Editar dados da nota') : devolv ? '✏️ Corrigir e reenviar nota' : '✏️ Corrigir nota', size: 'max-w-2xl',
        body: `<div class="space-y-4">
          ${devolv ? `<div class="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-800"><b>Motivo da devolução:</b> ${esc(n.launch_note || '–')}</div>` : ''}
          ${completar ? `${quem ? `<p class="text-sm text-slate-500">${esc(quem)}</p>` : ''}${NotaFoto.detailBox(n)}` : `${n.fiscal_note_url ? '<p class="text-xs text-slate-500">📷 A nota já tem foto. Envie outra só se quiser trocar.</p>' : ''}
          ${NotaFoto.field()}`}
          <div class="grid grid-cols-2 gap-4">
            <div class="col-span-2"><label class="brand-label" for="fx-emitter">Emitente (fornecedor) *</label><input id="fx-emitter" class="brand-input" maxlength="160" value="${esc(n.emitter_name === 'Nota a completar' ? '' : n.emitter_name || '')}" /></div>
            <div><label class="brand-label" for="fx-cnpj">CPF / CNPJ *</label><input id="fx-cnpj" class="brand-input font-mono" inputmode="numeric" maxlength="18" value="${esc(n.emitter_cnpj || '')}" /></div>
            <div><label class="brand-label" for="fx-gross">Valor da nota (R$) *</label><input id="fx-gross" type="number" min="0.01" step="0.01" inputmode="decimal" class="brand-input" value="${esc(n.gross_amount ?? '')}" /></div>
            <div><label class="brand-label" for="fx-num">Nº da nota</label><input id="fx-num" class="brand-input" maxlength="60" value="${esc(n.fiscal_note_number || '')}" /></div>
            <div><label class="brand-label" for="fx-project">Loja *</label><select id="fx-project" class="brand-input">${n.project_id ? '' : '<option value="">Selecione…</option>'}${projs.map(p => `<option value="${esc(p.id)}" ${p.id === n.project_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
            <div class="col-span-2"><label class="brand-label" for="fx-desc">Descrição (o que foi comprado e para quê)</label><textarea id="fx-desc" class="brand-input h-20 resize-y" maxlength="1000">${esc(n.service_description || '')}</textarea></div>
            <div><label class="brand-label" for="fx-period">Competência *</label><input id="fx-period" type="month" class="brand-input" value="${esc((n.competency_period || '').slice(0, 7))}" /></div>
            <div><label class="brand-label" for="fx-issue">Data de emissão</label><input id="fx-issue" type="date" class="brand-input" value="${esc(n.issue_date || '')}" /></div>
          </div>
          <p class="text-xs text-slate-400">Para mudar setor ou solicitante, use “✏️ Alterar origem” no detalhe da nota.</p></div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="NotaFix.save()" class="brand-btn ${conf ? 'border border-brand-800 text-brand-800 hover:bg-brand-50' : 'bg-brand-800 text-white hover:bg-brand-700'}">${devolv && !completar ? '↻ Salvar e reenviar' : 'Salvar'}</button>${conf ? '<button onclick="NotaFix.save(true)" class="brand-btn bg-emerald-600 text-white hover:bg-emerald-700">✔ Salvar e marcar Lançada</button>' : ''}`,
      });
      if (completar) NotaFoto.fillThumb(n);
    },
    // Correção por quem lança no modo curto: os mesmos três campos
    async openShort(n, devolv) {
      const sec = await X.sectors(); this._need = sec.list.some(s => s.is_active !== false);
      UI.openModal({
        title: devolv ? '✏️ Corrigir e reenviar nota' : '✏️ Corrigir nota', size: 'max-w-md',
        body: `<div class="space-y-5">
          ${devolv ? `<div class="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-800"><b>Motivo da devolução:</b> ${esc(n.launch_note || '–')}</div>` : ''}
          ${n.fiscal_note_url ? '<p class="text-xs text-slate-500">📷 A nota já tem foto. Envie outra só se quiser trocar.</p>' : ''}
          ${NotaFoto.field()}
          ${X.shortFields('fq', sec.list, n.sector_id, n.issue_date, this._need)}</div>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="NotaFix.saveShort()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">${devolv ? '↻ Salvar e reenviar' : 'Salvar'}</button>`,
      });
    },
    async saveShort() {
      if (this._busy) return;
      const id = this._id, issue = document.getElementById('fq-issue')?.value || '';
      const { data: old } = await DB.getById('notes_fiscal', id); if (!old) return;
      const err = !NotaFoto.file && !old.fiscal_note_url ? 'Tire a foto da nota' : X.sectorErr('fq', this._need) || X.issueErr(issue);
      if (err) { UI.toast(err, 'warning'); return; }
      this._busy = true;
      try {
        let sector, foto = null;
        try { sector = await X.resolveSector('fq'); } catch (e) { UI.toast((e.cause ? X.sqlHint(e) : e.message), 'error', 8000); return; }
        if (NotaFoto.file) { try { foto = await NotaFoto.upload(NotaFoto.file); } catch (e) { UI.toast(NotaFoto.errHint(e), 'error', 8000); return; } }
        try {
          if (S.demoMode) {
            await DB.update('notes_fiscal', id, { sector_id: sector, issue_date: issue, ...(old.incompleta ? { competency_period: issue.slice(0, 7) + '-01' } : {}), ...(foto ? { fiscal_note_url: foto } : {}),
              launch_status: 'a_lancar', checked_by: null, checked_at: null, launch_note: null });
          } else {
            const { error } = await S.sbClient.rpc('fix_quick_note', { p_id: String(id), p_sector: sector, p_issue: issue, p_path: foto });
            if (error) throw DB._err(error, 'Corrigir nota');
          }
        } catch (e) { if (foto) NotaFoto.remove(foto); UI.toast(this.hint(e), 'error', 8000); return; }
        NotaFoto.clear(); UI.closeModal();
        UI.toast(lsOf(old) === 'devolvida' ? '✅ Nota corrigida e reenviada para a conferência' : '✅ Nota corrigida', 'success');
        App.updateBadges(); X.updateConfBadge(); X.refresh();
      } finally { this._busy = false; }
    },
    async save(lancar = false) {
      if (this._busy) return;
      const comp = this._comp;
      const id = this._id, g = k => (document.getElementById(k)?.value || '').trim();
      const gross = Math.round(parseFloat(g('fx-gross') || 0) * 100) / 100, dg = g('fx-cnpj').replace(/\D/g, '');
      if (!g('fx-emitter') || !(gross > 0) || !g('fx-project') || !g('fx-period')) { UI.toast('Preencha emitente, valor, loja e competência', 'warning'); return; }
      if (comp && !S.demoMode ? !X.docOk(dg) : ![11, 14].includes(dg.length)) { UI.toast('CPF/CNPJ do emitente inválido', 'warning'); return; }
      const { data: old } = await DB.getById('notes_fiscal', id); if (!old) return;
      this._busy = true;
      try {
        if (comp && g('fx-num')) {
          const { data: all } = await DB.get('notes_fiscal'), num = g('fx-num').toLowerCase();
          if (all.some(x => x.id !== id && x.status !== 'cancelada' && String(x.emitter_cnpj || '').replace(/\D/g, '') === dg && String(x.fiscal_note_number || '').trim().toLowerCase() === num)) { UI.toast('Já existe outra nota com este emitente e número. Confira se não foi lançada duas vezes.', 'warning', 8000); return; }
        }
        let foto = null;
        if (NotaFoto.file) { try { foto = await NotaFoto.upload(NotaFoto.file); } catch (e) { UI.toast(NotaFoto.errHint(e), 'error', 8000); return; } }
        const f = { emitter_name: g('fx-emitter'), emitter_cnpj: g('fx-cnpj'), gross_amount: gross, fiscal_note_number: g('fx-num') || null,
          service_description: g('fx-desc') || null, project_id: g('fx-project'), competency_period: g('fx-period') + '-01', issue_date: g('fx-issue') || null, due_date: old.due_date || null };
        try {
          if (S.demoMode) {
            await DB.update('notes_fiscal', id, { ...f, emitter_type: dg.length === 11 ? 'pessoa_fisica' : 'simples', net_amount: gross, ...(foto ? { fiscal_note_url: foto } : {}),
              ...(comp ? {} : { launch_status: 'a_lancar', checked_by: null, checked_at: null, launch_note: null }) });
          } else {
            const { error } = await S.sbClient.rpc(comp ? 'complete_note' : 'resubmit_note', { p_id: String(id), p: { ...f, fiscal_note_url: foto } });
            if (error) throw DB._err(error, 'Corrigir nota');
          }
        } catch (e) { if (foto) NotaFoto.remove(foto); UI.toast(this.hint(e), 'error', 8000); return; }
        NotaFoto.clear(); UI.closeModal();
        if (comp && lancar === true) { await ModConferencia.setLaunch([id], 'lancada'); return; }
        UI.toast(comp ? '✅ Dados da nota salvos' : lsOf(old) === 'devolvida' ? '✅ Nota corrigida e reenviada para a conferência' : '✅ Nota corrigida', 'success');
        App.updateBadges(); X.updateConfBadge(); X.refresh();
      } finally { this._busy = false; }
    },
    attach(id) {
      this._id = id;
      UI.openModal({ title: '📷 Anexar foto da nota', size: 'max-w-md', body: NotaFoto.field(),
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button onclick="NotaFix.savePhoto()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Anexar</button>` });
      NotaFoto.file = null; NotaFoto.showPrev();
    },
    async savePhoto() {
      if (this._busy) return;
      if (!NotaFoto.file) { UI.toast('Tire a foto ou escolha o arquivo', 'warning'); return; }
      const id = this._id; this._busy = true;
      try {
        let foto; try { foto = await NotaFoto.upload(NotaFoto.file); } catch (e) { UI.toast(NotaFoto.errHint(e), 'error', 8000); return; }
        try {
          if (S.demoMode) await DB.update('notes_fiscal', id, { fiscal_note_url: foto });
          else { const { error } = await S.sbClient.rpc('set_note_photo', { p_id: String(id), p_path: foto }); if (error) throw DB._err(error, 'Foto'); }
        } catch (e) { NotaFoto.remove(foto); UI.toast(this.hint(e), 'error', 8000); return; }
        NotaFoto.clear(); UI.closeModal(); UI.toast('✅ Foto anexada', 'success'); X.refresh();
      } finally { this._busy = false; }
    },
    async listNoPhoto() {
      const { data: notes } = await DB.get('notes_fiscal'); const { data: projects } = await DB.get('projects');
      const seeAll = X.canSeeConf() || RBAC.can('canApprove'), me = S.user.id;
      const list = notes.filter(n => n.status !== 'cancelada' && !n.fiscal_note_url && lsOf(n) !== 'lancada' && (seeAll || n.created_by === me || n.requester_id === me))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      UI.openModal({ title: '📷 Notas sem foto', size: 'max-w-lg', body: list.length === 0 ? UI.empty('Todas as notas têm foto', '📷') : `<div class="divide-y divide-slate-100">${list.map(n => `<div class="py-3 flex items-center gap-3"><div class="flex-1 min-w-0"><p class="text-sm font-medium text-slate-800 truncate">${esc(n.emitter_name)} · ${X.money(n)}</p><p class="text-xs text-slate-400 truncate">${esc(projects.find(p => p.id === n.project_id)?.name || '–')} · ${Fmt.date(n.created_at)}</p></div>${this.canPhoto(n) ? `<button onclick="NotaFix.attach('${esc(n.id)}')" class="brand-btn bg-amber-600 text-white hover:bg-amber-700 text-xs">📷 Anexar</button>` : ''}</div>`).join('')}</div>`,
        footer: '<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Fechar</button>' });
    },
  };
  window.NotaFix = NotaFix;

  // ═══════════ 1.9.0 · DASHBOARD ENXUTO ═══════════
  // Centrado no fluxo real: alguém lança a nota com foto → outra pessoa lança no sistema contábil
  // (Conferência) → alguém fiscaliza. Sem retenções, sem conciliação, sem contagem de lojas.
  ModDashboard.render = async function () {
    const [{ data: notes }, { data: projects }, { data: pendencies }] = await Promise.all([DB.get('notes_fiscal'), DB.get('projects'), DB.get('internal_pendencies')]);
    const me = S.user.id, seeAll = X.canSeeConf() || RBAC.can('canApprove');
    const act = notes.filter(n => n.status !== 'cancelada');
    const mine = act.filter(n => n.created_by === me || n.requester_id === me);
    const scope = seeAll ? act : mine;
    const inP = n => !S.period || (n.competency_period || '').startsWith(S.period);
    const cnt = s => scope.filter(n => lsOf(n) === s);
    const aLancar = cnt('a_lancar'), analise = cnt('em_analise'), devolv = cnt('devolvida'), lancMes = cnt('lancada').filter(inP);
    const totMes = scope.filter(inP).reduce((a, n) => a + (Number(n.gross_amount) || 0), 0);
    const semFoto = scope.filter(n => !n.fiscal_note_url && lsOf(n) !== 'lancada').length;
    const pendAb = pendencies.filter(x => x.status === 'aberta' || x.status === 'em_analise');
    const recent = [...scope].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 8);
    const go = "App.navigate(X_CONF);return false;".replace('X_CONF', X.canSeeConf() && Areas.can('conferencia') ? "'conferencia'" : "'notas-fiscais'");
    const kpi = (label, val, sub, cls, color) => `<a href="#" onclick="${go}" class="kpi-card ${cls} block"><p class="text-xs text-slate-500 font-semibold uppercase tracking-wide">${label}</p><p class="text-3xl font-black ${color} mt-1">${val}</p><p class="text-xs text-slate-400 mt-1">${sub}</p></a>`;
    const verNotas = Areas.notas(), verPend = Areas.can('pendencias');
    const area = t => `<h2 class="text-xs font-bold text-slate-500 uppercase tracking-widest pt-2">${t}</h2>`;
    UI.render(`<div class="p-6 space-y-6 fade-in">
<div class="flex items-center justify-between flex-wrap gap-3">
  <div><h1 class="text-xl font-bold text-slate-800">Início</h1><p class="text-sm text-slate-500 mt-0.5">Olá, ${esc(S.user.full_name)} · ${Fmt.period(S.period)}</p></div>
  ${verNotas && RBAC.can('canCreateNote') ? `<button onclick="ModNotasFiscais.openNew()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700 shadow-sm text-base px-5 py-3">📷 Lançar nota</button>` : ''}
</div>
${!verNotas ? '' : `${area('🧾 Notas e Pagamentos')}
${devolv.length && seeAll ? `<a href="#" onclick="${go}" class="block bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">↩ <b>${devolv.length}</b> nota(s) devolvida(s) aguardando correção. Toque para ver.</a>` : ''}
${devolv.length && !seeAll ? `<div class="bg-red-50 border border-red-200 rounded-xl p-4"><p class="text-sm text-red-800 font-semibold mb-2">↩ ${devolv.length} nota(s) devolvida(s) para você corrigir</p><div class="space-y-2">${devolv.map(n => `<div class="bg-white border border-red-100 rounded-lg p-3 flex items-center gap-3 flex-wrap"><div class="flex-1 min-w-0"><p class="text-sm font-medium text-slate-800 truncate">${esc(n.emitter_name)} · ${X.money(n)}</p><p class="text-xs text-red-700">Motivo: ${esc(n.launch_note || '–')}</p></div>${NotaFix.canFix(n) ? `<button onclick="NotaFix.open('${esc(n.id)}')" class="brand-btn bg-red-600 text-white hover:bg-red-700 text-xs">✏️ Corrigir e reenviar</button>` : ''}</div>`).join('')}</div></div>` : ''}
<div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
  ${kpi('A lançar', aLancar.length, seeAll ? 'aguardando o lançamento' : 'suas notas na fila', 'kpi-amber', 'text-amber-600')}
  ${kpi('Em análise', analise.length, 'sendo conferidas', 'kpi-blue', 'text-brand-800')}
  ${kpi('Lançadas no mês', lancMes.length, Fmt.period(S.period), 'kpi-green', 'text-emerald-700')}
  ${kpi('Devolvidas', devolv.length, 'precisam de correção', 'kpi-red', 'text-red-600')}
</div>
<div class="grid grid-cols-2 gap-4">
  <div class="kpi-card kpi-purple"><p class="text-xs text-slate-500 font-semibold uppercase tracking-wide">Total das notas no mês</p><p class="text-2xl font-black text-slate-800 mt-1">${Fmt.money(totMes)}</p><p class="text-xs text-slate-400 mt-1">${scope.filter(inP).length} nota(s)</p></div>
  <div class="kpi-card ${semFoto ? 'kpi-amber cursor-pointer' : 'kpi-green'}" ${semFoto ? 'onclick="NotaFix.listNoPhoto()" title="Ver notas sem foto"' : ''}><p class="text-xs text-slate-500 font-semibold uppercase tracking-wide">Sem foto</p><p class="text-2xl font-black ${semFoto ? 'text-amber-600' : 'text-emerald-700'} mt-1">${semFoto}</p><p class="text-xs text-slate-400 mt-1">${semFoto ? 'toque para anexar' : 'nota(s) ainda não lançadas'}</p></div>
</div>
<div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
  <div class="flex items-center justify-between px-5 py-4 border-b border-slate-100"><h2 class="font-bold text-slate-700 text-sm">${seeAll ? 'Últimas notas' : 'Minhas últimas notas'}</h2><a href="#" onclick="${go}" class="text-xs text-blue-600 hover:underline">Ver todas →</a></div>
  ${recent.length === 0 ? UI.empty('Nenhuma nota lançada ainda', '🧾') : `<div class="divide-y divide-slate-100">${recent.map(n => { const pr = projects.find(x => x.id === n.project_id); return `<div class="px-5 py-3 flex items-center gap-3 hover:bg-slate-50 cursor-pointer" onclick="ModNotasFiscais.openDetail('${esc(n.id)}')"><span class="text-lg" title="${n.fiscal_note_url ? 'Com foto' : 'Sem foto'}">${n.fiscal_note_url ? '📷' : '▫️'}</span><div class="flex-1 min-w-0"><p class="font-medium text-sm text-slate-800 truncate">${esc(n.emitter_name)}</p><p class="text-xs text-slate-400 truncate">${esc(pr?.name || '–')} · ${Fmt.date(n.created_at)}</p></div><div class="text-right"><p class="font-mono text-sm font-bold text-slate-800">${X.money(n)}</p>${lbadge(lsOf(n))}</div></div>`; }).join('')}</div>`}
</div>`}
${Areas.homeLojas(area)}
${!verPend ? '' : `<div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
  <div class="flex items-center justify-between px-5 py-4 border-b border-slate-100"><h2 class="font-bold text-slate-700 text-sm">Pendências abertas</h2><a href="#" onclick="App.navigate('pendencias');return false;" class="text-xs text-blue-600 hover:underline">Ver todas →</a></div>
  ${pendAb.length === 0 ? UI.empty('Nenhuma pendência aberta', '💬') : `<div class="divide-y divide-slate-100">${pendAb.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 5).map(x => `<div class="px-5 py-3 flex items-center gap-3 hover:bg-slate-50 cursor-pointer" onclick="ModPendencias.openThread('${esc(x.id)}')"><div class="w-2 h-2 rounded-full flex-shrink-0 ${x.priority === 'urgente' ? 'bg-red-500' : x.priority === 'alta' ? 'bg-amber-500' : 'bg-blue-400'}"></div><p class="flex-1 min-w-0 text-sm text-slate-700 truncate">${esc(x.subject || '–')}</p><span class="text-xs text-slate-400">${Fmt.date(x.created_at)}</span></div>`).join('')}</div>`}
</div>`}</div>`);
  };
  if (App.MODULE_MAP.dashboard) App.MODULE_MAP.dashboard.label = 'Início';

  // ── Registro dos módulos, menu e ganchos ───────────────────────
  App.MODULE_MAP.conferencia = { label: 'Conferência', mod: () => ModConferencia.render() };
  App.MODULE_MAP.setores = { label: 'Setores', perm: 'canManageSectors', mod: () => ModSetores.render() };
  if (App.MODULE_MAP.usuarios) { delete App.MODULE_MAP.usuarios.perm; App.MODULE_MAP.usuarios.label = 'Usuários'; }  // acesso checado dentro do módulo (canCrudUsers)

  const _boot = App.boot.bind(App);
  App.boot = async function () {
    X.ensureDemo();
    // no modo real o perfil acabou de ser lido no login (app.js)
    if (S.demoMode) { const me = await X.myProfile(); if (S.user) { S.user.sector_id = me.sector_id || null; S.user.extra_perms = me.extra_perms || {}; } }
    await _boot();   // o selo da Conferência vem junto com App.updateBadges
    X.applyNavPerms();
    await Demo.mount(); Tour.maybeStart();
  };
  const _ub = App.updateBadges.bind(App);
  App.updateBadges = async function () { await _ub(); await X.updateConfBadge(); };

  window.ARF_EXTRAS = { version: '1.9.1' };
})();
