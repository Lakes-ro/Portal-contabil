'use strict';
// ================================================================
// ARF - copia.js  |  v1.16.0  (carregar DEPOIS de extras.js)
// Botão "Baixar cópia de segurança", em Configurações. Só baixa: não apaga, altera nem recoloca dados.
// Quem decide é o banco (copia_seguranca, em supabase/arf-1.16-copia.sql): exige Administrador ou
// Desenvolvedor ativo e login com senha nos últimos 5 minutos. Esconder o cartão é só organização da tela.
// A cópia fica só na memória, enquanto a janela está aberta: nada vai para localStorage nem para o cache.
// ================================================================
(function () {
  const ROLES = ['admin', 'desenvolvedor'];
  const LABELS = {
    projects: 'Lojas', profiles: 'Usuários', notes_fiscal: 'Notas fiscais', internal_pendencies: 'Pendências', pendency_messages: 'Mensagens de pendências',
    bank_accounts: 'Contas bancárias', fixed_assets: 'Bens do imobilizado', asset_media: 'Registros de fotos do imobilizado', store_layouts: 'Plantas das lojas',
    sectors: 'Setores', cnpj_registry: 'CNPJs', funcionarios: 'Funcionários', roles: 'Cargos', audit_log: 'Histórico de ações',
  };
  const num = n => Number(n || 0).toLocaleString('pt-BR');
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const fail = (msg, retryPassword) => Object.assign(new Error(msg), { shown: true, retryPassword });

  const Copia = {
    file: null, _run: 0,
    allowed: () => !S.demoMode && ROLES.includes(S.user?.role),

    card() {
      return `<div id="copia-card" class="bg-white rounded-xl border border-slate-200 p-5"><h3 class="font-bold text-slate-700 text-sm mb-2">💾 Cópia de segurança</h3>
        <p class="text-xs text-slate-500 mb-3">Baixa todos os dados do sistema num arquivo só, para guardar no computador ou no Google Drive. Baixe uma por semana e antes de mudanças grandes, e guarde as últimas quatro.</p>
        <button onclick="Copia.open()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Baixar cópia de segurança</button>
        <p class="text-xs text-slate-400 mt-2">Fotos e PDFs não entram no arquivo.</p></div>`;
    },

    open() {
      if (!this.allowed()) { UI.toast('Só o administrador pode baixar a cópia de segurança.', 'error'); return; }
      this._run++; this.file = null;
      UI.openModal({ title: '💾 Baixar cópia de segurança', size: 'max-w-md',
        body: `<form id="copia-form" onsubmit="event.preventDefault();Copia.start()" class="space-y-3">
          <p class="text-sm text-slate-600">O arquivo tem dados pessoais. Digite sua senha para continuar.</p>
          <input type="email" autocomplete="username" value="${esc(S.user.email)}" class="hidden" tabindex="-1" aria-hidden="true" readonly />
          <div><label class="brand-label" for="copia-senha">Sua senha</label><input id="copia-senha" type="password" autocomplete="current-password" class="brand-input" /></div>
          <p id="copia-msg" role="alert" class="hidden text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3"></p></form>`,
        footer: `<button onclick="Copia.close()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button id="copia-go" type="submit" form="copia-form" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Baixar</button>` });
      setTimeout(() => document.getElementById('copia-senha')?.focus(), 90);
    },
    close() { this._run++; this.file = null; UI.closeModal(); },

    msg(text) {
      const el = document.getElementById('copia-msg'); if (!el) return;
      el.textContent = text || ''; el.classList.toggle('hidden', !text);
    },

    // Login separado, só na memória: confere a senha sem mexer na sessão de quem está usando o sistema.
    async fetch(password) {
      const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'arf-copia' }, global: { fetch: _arfFetch } });
      const offline = () => fail('Sem conexão com o servidor. Verifique a internet e tente de novo.');
      let login;
      try { login = await sb.auth.signInWithPassword({ email: S.user.email, password }); } catch (e) { login = { error: e }; }
      if (login.error) {
        const e = login.error;
        if (e.code === 'invalid_credentials' || /invalid login credentials/i.test(e.message || '')) throw fail('Senha incorreta.', true);
        if (e.status === 429) throw fail('Muitas tentativas. Aguarde alguns minutos e tente de novo.');
        if (isConnError(e)) throw offline();
        throw fail('Não foi possível conferir a senha: ' + (e.message || 'erro desconhecido'));
      }
      try {
        const { data, error, status } = await sb.rpc('copia_seguranca');
        if (!error && data?.ok && data.copia) return data;
        if (error?.code === 'PGRST202') throw fail('Falta rodar o arquivo supabase/arf-1.16-copia.sql no Supabase (SQL Editor).');
        if (error?.code === '57014') throw fail('O banco demorou demais para montar a cópia. Avise o Claude: ela precisa passar a ser baixada em partes.');
        if (status === 401) throw fail('Sua sessão expirou. Digite a senha de novo.', true);
        if (error?.code === '42501') throw fail(error.message);
        if (error && isConnError(error)) throw offline();
        throw fail('Não foi possível montar a cópia: ' + (error?.message || 'resposta inesperada do servidor'));
      } finally { sb.auth.signOut({ scope: 'local' }).catch(() => {}); }
    },

    async start() {
      const inp = document.getElementById('copia-senha'), go = document.getElementById('copia-go');
      if (!inp || go.disabled) return;
      const password = inp.value;
      if (!password) { this.msg('Digite sua senha.'); inp.focus(); return; }
      const run = ++this._run;
      this.msg(''); go.disabled = true; inp.disabled = true; go.textContent = 'Preparando a cópia…';
      try {
        const r = await this.fetch(password);
        if (run !== this._run || !document.getElementById('copia-form')) return;   // janela fechada no meio
        const d = new Date(), p = n => String(n).padStart(2, '0');
        const name = `copia-ARF-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
        this.file = new File([JSON.stringify(r.copia)], name, { type: 'application/json' });
        this.done(r);
        if (!isIOS()) this.save();   // no iPhone o "Compartilhar" só abre com um toque
      } catch (e) {
        if (run !== this._run) return;
        if (!e.shown) console.error('[ARF] cópia:', e);
        go.disabled = false; inp.disabled = false; go.textContent = 'Baixar';
        this.msg(e.shown ? e.message : 'Não foi possível montar a cópia. Tente de novo.');
        if (e.retryPassword) inp.value = '';
        inp.focus();
      }
    },

    done({ copia, registrado }) {
      const t = copia.totais || {}, total = Object.values(t).reduce((a, b) => a + b, 0);
      const known = Object.keys(LABELS).filter(k => t[k]), rest = Object.keys(t).filter(k => t[k] && !LABELS[k]).sort();
      const row = (l, n) => `<div class="flex justify-between gap-3 py-1 border-b border-slate-100"><span class="text-slate-600">${esc(l)}</span><b class="text-slate-800">${num(n)}</b></div>`;
      const kb = this.file.size / 1024, size = kb < 1024 ? `${num(Math.ceil(kb))} KB` : `${(kb / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
      document.getElementById('modal-body').innerHTML = `<div id="copia-ok" class="space-y-4">
        <div class="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-sm text-emerald-800"><b>Cópia pronta: ${num(total)} registros.</b><br><span class="text-xs break-all">${esc(this.file.name)} · ${size}</span></div>
        <div class="text-sm">${known.map(k => row(LABELS[k], t[k])).join('')}${rest.map(k => row(k, t[k])).join('')}</div>
        <div class="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">⚠️ O arquivo tem dados pessoais. Guarde no computador ou no Google Drive. Não mande em grupos nem coloque no GitHub.</div>
        <p class="text-xs text-slate-500">${copia.arquivosForaDaCopia ? `Arquivos de foto e PDF que ficaram de fora: ${num(copia.arquivosForaDaCopia)}. A cópia guarda só o endereço deles.` : 'Fotos e PDFs não entram na cópia.'}</p>
        ${registrado === false ? '<p class="text-xs text-slate-500">Este download não ficou registrado no histórico. Avise o Claude.</p>' : ''}</div>`;
      document.getElementById('modal-footer').innerHTML = `<button onclick="Copia.close()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Fechar</button><button onclick="Copia.save()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">${isIOS() ? 'Salvar arquivo' : 'Baixar de novo'}</button>`;
    },

    async save() {
      const f = this.file; if (!f) return;
      if (isIOS() && navigator.canShare?.({ files: [f] })) {
        try { await navigator.share({ files: [f] }); return; }
        catch (e) { if (e.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(f);
      const a = Object.assign(document.createElement('a'), { href: url, download: f.name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
  };
  window.Copia = Copia;

  const _render = ModConfiguracoes.render.bind(ModConfiguracoes);
  ModConfiguracoes.render = function () {
    _render();
    if (Copia.allowed()) document.querySelector('#main-content .space-y-5')?.insertAdjacentHTML('afterbegin', Copia.card());
  };
  // Fechar pelo ✕, pelo fundo ou pelo Esc também descarta a cópia da memória
  const _close = UI.closeModal.bind(UI);
  UI.closeModal = function () { Copia._run++; Copia.file = null; return _close(); };
})();
