// =====================================================
// ARF – Imobilizado 3D  |  imob3d.js  |  v1.8.0
// Mini-sistema de vistoria do imobilizado por loja:
//   📷 Fotos e vídeos (tirar pelo app ou enviar arquivos)  ·  📐 Planta (paredes e equipamentos)
//   🧊 3D montado da planta, com as fotos nas paredes e nos equipamentos  ·  🛰️ Modelo escaneado (GLB/OBJ/PLY)
// Carregado depois do mapa.js; não altera app.js. Banco: supabase/arf-1.8-imob3d.sql.
// three.js só é baixado ao abrir o 3D (vendor/three-arf.min.js).
// =====================================================
(function () {
  'use strict';
  if (typeof App === 'undefined' || !App.MODULE_MAP) return;

  const VERSION = '1.8.0';
  const BUCKET = 'imobilizado';
  const MAX_REAL = 50 * 1024 * 1024; // limite por arquivo do bucket
  const TAGS = { parede: '🧱 Parede', equipamento: '🧊 Equipamento', geral: '📷 Geral', fachada: '🏬 Fachada', piso_teto: '⬜ Piso / teto' };
  const KINDS = { foto: '📷 Foto', video: '🎥 Vídeo', modelo3d: '🛰️ Modelo 3D' };
  const ITEM_COLORS = ['#94a3b8', '#60a5fa', '#34d399', '#fbbf24', '#f87171', '#a78bfa', '#f472b6', '#78716c'];
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2));
  const canEdit = () => RBAC.can('canManageAssets');
  const fmtM = v => (Math.round(v * 100) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' m';
  const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
  const extOf = name => (String(name || '').match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  const kindOf = f => {
    const e = extOf(f.name);
    if (['glb', 'gltf', 'obj', 'ply'].includes(e)) return 'modelo3d';
    if (/^video\//.test(f.type) || ['mp4', 'mov', 'webm', 'm4v', '3gp'].includes(e)) return 'video';
    if (/^image\//.test(f.type) || ['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(e)) return 'foto';
    return null;
  };

  // ───────────── arquivos do modo demo (IndexedDB; localStorage não comporta vídeo) ─────────────
  const IDB = {
    _p: null,
    db() {
      if (!this._p) this._p = new Promise((res, rej) => {
        const r = indexedDB.open('arf_imob3d', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      return this._p;
    },
    async op(mode, fn) { const db = await this.db(); return new Promise((res, rej) => { const tx = db.transaction('files', mode); const q = fn(tx.objectStore('files')); tx.oncomplete = () => res(q?.result); tx.onerror = () => rej(tx.error); }); },
    put(k, b) { return this.op('readwrite', s => s.put(b, k)); },
    get(k) { return this.op('readonly', s => s.get(k)); },
    del(k) { return this.op('readwrite', s => s.delete(k)); },
  };

  // ───────────── dados ─────────────
  const missing = e => /asset_media|store_layouts|bucket not found|does not exist|schema cache/i.test(e?.message || String(e));
  const sb = () => S.sbClient;
  const Data = {
    _urls: new Map(),
    _demo() { return DB._data() || DB.init(); },
    async layouts() {
      if (S.demoMode) return this._demo().store_layouts || [];
      const { data, error } = await sb().from('store_layouts').select('store_id,updated_at');
      if (error) throw error; return data || [];
    },
    async layout(storeId) {
      if (S.demoMode) return (this._demo().store_layouts || []).find(l => l.store_id === storeId)?.plan || null;
      const { data, error } = await sb().from('store_layouts').select('plan').eq('store_id', storeId).maybeSingle();
      if (error) throw error; return data?.plan || null;
    },
    async saveLayout(storeId, plan) {
      if (S.demoMode) {
        const d = this._demo(); d.store_layouts = (d.store_layouts || []).filter(l => l.store_id !== storeId);
        d.store_layouts.push({ store_id: storeId, plan, updated_at: new Date().toISOString() }); DB._save(d); return;
      }
      const { error } = await sb().from('store_layouts').upsert({ store_id: storeId, plan }, { onConflict: 'store_id' });
      if (error) throw error;
    },
    async media(storeId) {
      if (S.demoMode) return (this._demo().asset_media || []).filter(m => !storeId || m.store_id === storeId);
      let q = sb().from('asset_media').select('*').order('created_at', { ascending: false });
      if (storeId) q = q.eq('store_id', storeId);
      const { data, error } = await q; if (error) throw error; return data || [];
    },
    async upload(storeId, file, meta) {
      const kind = meta.kind;
      const ext = extOf(file.name) || (kind === 'foto' ? 'jpg' : kind === 'video' ? 'mp4' : 'bin');
      const path = `${storeId}/${uid()}.${ext}`;
      const row = { store_id: storeId, asset_id: meta.asset_id || null, kind, tag: meta.tag || 'geral', wall_id: meta.wall_id || null, caption: meta.caption || (kind === 'modelo3d' ? String(file.name).slice(0, 200) : null), path, mime: file.type || null, size_bytes: file.size };
      if (S.demoMode) {
        await IDB.put(path, file);
        const n = { ...row, id: uid(), created_at: new Date().toISOString() };
        const d = this._demo(); d.asset_media = [n, ...(d.asset_media || [])]; DB._save(d); return n;
      }
      if (file.size > MAX_REAL) throw new Error(`“${file.name}” tem ${fmtSize(file.size)}; o limite é 50 MB por arquivo. Grave em 720p ou em trechos menores.`);
      const up = await sb().storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
      if (up.error) throw up.error;
      const { data, error } = await sb().from('asset_media').insert(row).select().single();
      if (error) { await sb().storage.from(BUCKET).remove([path]).catch(() => {}); throw error; }
      return data;
    },
    async update(id, fields) {
      if (S.demoMode) { const d = this._demo(); const m = (d.asset_media || []).find(x => x.id === id); if (m) Object.assign(m, fields); DB._save(d); return m; }
      const { data, error } = await sb().from('asset_media').update(fields).eq('id', id).select().maybeSingle();
      if (error) throw error; if (!data) throw new Error('Sem permissão para alterar.'); return data;
    },
    async remove(m) {
      if (S.demoMode) { await IDB.del(m.path).catch(() => {}); const d = this._demo(); d.asset_media = (d.asset_media || []).filter(x => x.id !== m.id); DB._save(d); return; }
      const { error } = await sb().from('asset_media').delete().eq('id', m.id); if (error) throw error;
      await sb().storage.from(BUCKET).remove([m.path]).catch(() => {});
    },
    async url(m) {
      const c = this._urls.get(m.path); if (c && c.exp > Date.now()) return c.url;
      let url = '';
      if (S.demoMode) { const b = await IDB.get(m.path); if (!b) return ''; url = URL.createObjectURL(b); this._urls.set(m.path, { url, exp: Infinity }); return url; }
      const { data, error } = await sb().storage.from(BUCKET).createSignedUrl(m.path, 3600);
      if (error) { console.warn('[3D] url', error); return ''; }
      url = data.signedUrl; this._urls.set(m.path, { url, exp: Date.now() + 3300 * 1000 }); return url;
    },
    async urls(list) { const out = {}; await Promise.all(list.map(async m => { out[m.id] = await this.url(m); })); return out; },
  };

  // reduz fotos grandes antes de enviar (economiza espaço e deixa o 3D leve)
  async function shrinkImage(file, max = 2560) {
    try {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
      if (k === 1 && file.size < 1.5 * 1048576) return file;
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
      return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }

  let threeP = null;
  function loadThree() {
    if (window.ARF3D) return Promise.resolve(window.ARF3D);
    if (!threeP) threeP = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'vendor/three-arf.min.js';
      s.onload = () => window.ARF3D ? res(window.ARF3D) : rej(new Error('three.js não iniciou'));
      s.onerror = () => { threeP = null; rej(new Error('vendor/three-arf.min.js não encontrado (envie o arquivo ao GitHub).')); };
      document.head.appendChild(s);
    });
    return threeP;
  }

  // planta de exemplo: loja 8 × 6 m com balcão, prateleiras e geladeira
  function samplePlan() {
    const w = (x1, y1, x2, y2) => ({ id: uid(), x1, y1, x2, y2, photo: null });
    const it = (label, x, y, wd, d, h, rot, color) => ({ id: uid(), label, asset_id: null, x, y, w: wd, d, h, rot, color, photo: null });
    return {
      v: 1, height: 3,
      walls: [w(0, 0, 8, 0), w(8, 0, 8, 6), w(8, 6, 5, 6), w(3, 6, 0, 6), w(0, 6, 0, 0)],
      items: [it('Balcão do caixa', 6.2, 4.6, 2, 0.6, 1.05, 0, '#78716c'), it('Prateleira 1', 1.2, 0.35, 2, 0.4, 2, 0, '#60a5fa'),
        it('Prateleira 2', 3.6, 0.35, 2, 0.4, 2, 0, '#60a5fa'), it('Geladeira expositora', 7.6, 1.2, 0.7, 0.7, 2, 270, '#e2e8f0'),
        it('Mesa', 2.5, 3.4, 1.2, 0.8, 0.75, 0, '#fbbf24'), it('Computador do caixa', 6.2, 4.55, 0.5, 0.4, 0.45, 0, '#334155')],
    };
  }
  const emptyPlan = () => ({ v: 1, height: 3, walls: [], items: [] });
  const wallLen = w => Math.hypot(w.x2 - w.x1, w.y2 - w.y1);

  // ═════════════ MÓDULO ═════════════
  const M = window.ModImob3D = {
    store: null, tab: 'fotos', tagF: '', plan: null, media: [], assets: [], stores: [], urls: {}, _sqlMissing: false,

    open(storeId, tab) { this.store = storeId || null; if (tab) this.tab = tab; App.navigate('imob-3d'); },

    async render() {
      this._disposeViewers();
      const [{ data: stores }, { data: assets }] = await Promise.all([DB.get('projects'), DB.get('fixed_assets')]);
      this.stores = stores || []; this.assets = assets || [];
      if (this.store && !this.stores.some(s => s.id === this.store)) this.store = null;
      this._sqlMissing = false;
      if (!this.store) return this.renderList();
      try { [this.plan, this.media] = await Promise.all([Data.layout(this.store), Data.media(this.store)]); }
      catch (e) { if (!missing(e)) throw e; this._sqlMissing = true; this.plan = null; this.media = []; }
      this.plan = this.plan && Array.isArray(this.plan.walls) ? this.plan : emptyPlan();
      this.plan.items = this.plan.items || [];
      this.renderStore();
    },

    _sqlWarn() {
      return S.demoMode ? '' : `<div class="mb-4 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-3 text-sm">⚠️ O banco ainda não tem as tabelas do Imobilizado 3D. Rode <b>supabase/arf-1.8-imob3d.sql</b> no SQL Editor do Supabase (pode rodar de novo sem problema).</div>`;
    },

    async renderList() {
      let media = [], lays = [];
      try { [media, lays] = await Promise.all([Data.media(null), Data.layouts()]); } catch (e) { if (!missing(e)) throw e; this._sqlMissing = true; }
      const ym = S.period || AssetEngine.ym(new Date());
      const cards = this.stores.map(s => {
        const ms = media.filter(m => m.store_id === s.id);
        const as = this.assets.filter(a => a.store_id === s.id && a.status !== 'baixado');
        const book = as.reduce((t, a) => t + AssetEngine.calc(a, ym).book, 0);
        const hasPlan = lays.some(l => l.store_id === s.id);
        const n = k => ms.filter(m => m.kind === k).length;
        return `<button onclick="ModImob3D.open('${esc(s.id)}','${hasPlan ? '3d' : 'fotos'}')" class="text-left bg-white rounded-xl border border-slate-200 p-4 hover:border-brand-800 hover:shadow-md transition">
          <div class="flex items-start justify-between gap-2"><p class="font-bold text-slate-800">${esc(s.name)}</p><span class="text-[11px] px-2 py-0.5 rounded-full ${hasPlan ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}">${hasPlan ? '🧊 3D pronto' : 'sem planta'}</span></div>
          <p class="text-xs text-slate-400 mb-3">${esc(s.code || '')}</p>
          <div class="grid grid-cols-3 gap-2 text-center">
            <div class="bg-slate-50 rounded-lg py-2"><p class="text-lg font-bold text-slate-700">${n('foto')}</p><p class="text-[11px] text-slate-500">fotos</p></div>
            <div class="bg-slate-50 rounded-lg py-2"><p class="text-lg font-bold text-slate-700">${n('video')}</p><p class="text-[11px] text-slate-500">vídeos</p></div>
            <div class="bg-slate-50 rounded-lg py-2"><p class="text-lg font-bold text-slate-700">${as.length}</p><p class="text-[11px] text-slate-500">bens</p></div>
          </div>
          <p class="text-xs text-slate-500 mt-3">Valor contábil: <b class="text-emerald-700">${Fmt.money(book)}</b>${n('modelo3d') ? ` · 🛰️ ${n('modelo3d')} modelo(s)` : ''}</p>
        </button>`;
      }).join('');
      UI.render(`<div class="p-6 fade-in">
        <div class="flex items-center justify-between mb-5 flex-wrap gap-3">
          <div><h1 class="text-xl font-bold text-slate-800">Imobilizado 3D</h1><p class="text-sm text-slate-500 mt-0.5">Fotos, vídeos, planta e visão 3D de cada loja · escolha a loja</p></div>
          <button onclick="App.navigate('imobilizado')" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">🏭 Lista de bens</button>
        </div>
        ${this._sqlMissing ? this._sqlWarn() : ''}
        <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">${cards || UI.empty('Nenhuma loja cadastrada', '📁')}</div>
      </div>`);
    },

    renderStore() {
      const s = this.stores.find(x => x.id === this.store);
      const tabs = [['fotos', '📷 Fotos e vídeos'], ['planta', '📐 Planta'], ['3d', '🧊 3D'], ['scan', '🛰️ Modelo escaneado']];
      UI.render(`<div class="p-4 md:p-6 fade-in">
        <div class="flex items-center justify-between mb-4 flex-wrap gap-3">
          <div class="flex items-center gap-3 min-w-0"><button onclick="ModImob3D.open(null)" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">←</button>
            <div class="min-w-0"><h1 class="text-xl font-bold text-slate-800 truncate">${esc(s?.name || 'Loja')}</h1><p class="text-sm text-slate-500" id="i3-sub">Imobilizado 3D · ${this.media.length} arquivo(s) · ${this.plan.walls.length} parede(s) · ${this.plan.items.length} equipamento(s)</p></div></div>
          <div class="flex gap-1 bg-slate-100 p-1 rounded-xl flex-wrap">${tabs.map(([k, l]) => `<button onclick="ModImob3D.setTab('${k}')" class="px-3 py-1.5 rounded-lg text-sm font-semibold ${this.tab === k ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}">${l}</button>`).join('')}</div>
        </div>
        ${this._sqlMissing ? this._sqlWarn() : ''}
        <div id="i3-body"></div>
      </div>`);
      const b = document.getElementById('i3-body');
      if (this.tab === 'fotos') this.renderFotos(b);
      else if (this.tab === 'planta') Editor.mount(b);
      else if (this.tab === '3d') Viewer.mount(b);
      else this.renderScan(b);
    },
    setTab(t) { this._disposeViewers(); this.tab = t; this.renderStore(); },
    _disposeViewers() { Viewer.dispose(); ScanViewer.dispose(); Editor.unmount(); },

    storeAssets() { return this.assets.filter(a => a.store_id === this.store); },
    wallName(id) { const i = this.plan.walls.findIndex(w => w.id === id); return i < 0 ? '' : `Parede ${i + 1} (${fmtM(wallLen(this.plan.walls[i]))})`; },

    // ───────── Fotos e vídeos ─────────
    async renderFotos(b) {
      const list = this.media.filter(m => m.kind !== 'modelo3d' && (!this.tagF || m.tag === this.tagF));
      const ed = canEdit() && !this._sqlMissing;
      b.innerHTML = `
        ${ed ? `<div class="bg-white rounded-xl border border-slate-200 p-4 mb-4">
          <div class="flex gap-2 flex-wrap">
            <label class="brand-btn bg-brand-800 text-white hover:bg-brand-700 cursor-pointer">📷 Tirar foto<input type="file" accept="image/*" capture="environment" multiple class="hidden" onchange="ModImob3D.pick(this,'geral')"></label>
            <label class="brand-btn bg-brand-800 text-white hover:bg-brand-700 cursor-pointer">🎥 Filmar<input type="file" accept="video/*" capture="environment" class="hidden" onchange="ModImob3D.pick(this,'parede')"></label>
            <label class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50 cursor-pointer">⬆ Enviar arquivos<input type="file" accept="image/*,video/*,.glb,.gltf,.obj,.ply" multiple class="hidden" onchange="ModImob3D.pick(this,'geral')"></label>
          </div>
          <p class="text-xs text-slate-500 mt-2">Dica: filme cada parede devagar, de ponta a ponta. Depois abra o vídeo e use <b>📸 Usar este quadro</b> para virar a foto da parede no 3D. ${S.demoMode ? 'No modo demo os arquivos ficam só neste aparelho.' : 'Limite de 50 MB por arquivo.'}</p>
        </div>` : ''}
        <div class="flex gap-2 flex-wrap mb-3">${[['', 'Todos'], ...Object.entries(TAGS)].map(([k, l]) => `<button onclick="ModImob3D.tagF='${k}';ModImob3D.renderFotos(document.getElementById('i3-body'))" class="px-3 py-1 rounded-full text-xs font-semibold border ${this.tagF === k ? 'bg-brand-800 text-white border-brand-800' : 'border-slate-300 text-slate-600 hover:bg-slate-50'}">${l}</button>`).join('')}</div>
        <div id="i3-grid" class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">${list.length ? list.map(m => `
          <button onclick="ModImob3D.openMedia('${esc(m.id)}')" class="text-left bg-white rounded-xl border border-slate-200 overflow-hidden hover:shadow-md transition">
            <div class="relative aspect-video bg-slate-100" data-thumb="${esc(m.id)}"><div class="absolute inset-0 flex items-center justify-center text-2xl text-slate-300">${m.kind === 'video' ? '🎥' : '📷'}</div></div>
            <div class="p-2"><p class="text-[11px] font-semibold text-slate-600">${TAGS[m.tag] || m.tag}</p><p class="text-xs text-slate-500 truncate">${esc(m.caption || (m.wall_id ? this.wallName(m.wall_id) : '') || this.assets.find(a => a.id === m.asset_id)?.description || Fmt.date((m.created_at || '').slice(0, 10)))}</p></div>
          </button>`).join('') : `<div class="col-span-full">${UI.empty('Nenhuma foto ou vídeo ainda', '📷')}</div>`}</div>`;
      const urls = await Data.urls(list); Object.assign(this.urls, urls);
      list.forEach(m => {
        const box = b.querySelector(`[data-thumb="${CSS.escape(m.id)}"]`); const u = urls[m.id]; if (!box || !u) return;
        box.insertAdjacentHTML('beforeend', m.kind === 'video'
          ? `<video src="${esc(u)}#t=0.5" preload="metadata" muted playsinline class="absolute inset-0 w-full h-full object-cover"></video><span class="absolute inset-0 flex items-center justify-center text-3xl text-white drop-shadow">▶</span>`
          : `<img src="${esc(u)}" loading="lazy" class="absolute inset-0 w-full h-full object-cover" alt="">`);
      });
    },

    _fields(m, kind) {
      const walls = this.plan.walls.map((w, i) => `<option value="${esc(w.id)}" ${m.wall_id === w.id ? 'selected' : ''}>${esc(this.wallName(w.id))}</option>`).join('');
      const assets = this.storeAssets().map(a => `<option value="${esc(a.id)}" ${m.asset_id === a.id ? 'selected' : ''}>${esc(a.description)}${a.code ? ' · ' + esc(a.code) : ''}</option>`).join('');
      return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        ${kind === 'modelo3d' ? '' : `<div><label class="brand-label">Tipo</label><select id="i3-tag" class="brand-input">${Object.entries(TAGS).map(([k, l]) => `<option value="${k}" ${m.tag === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`}
        ${kind === 'modelo3d' ? '' : `<div><label class="brand-label">Parede da planta</label><select id="i3-wall" class="brand-input"><option value="">—</option>${walls}</select>${walls ? '' : '<p class="text-[11px] text-slate-400 mt-1">Desenhe a planta para ligar a uma parede.</p>'}</div>`}
        ${kind === 'modelo3d' ? '' : `<div><label class="brand-label">Bem do imobilizado</label><select id="i3-asset" class="brand-input"><option value="">—</option>${assets}</select></div>`}
        <div class="${kind === 'modelo3d' ? 'sm:col-span-2' : ''}"><label class="brand-label">Legenda</label><input id="i3-cap" class="brand-input" maxlength="200" value="${esc(m.caption || '')}" placeholder="Ex.: parede do caixa, geladeira 2…"></div>
      </div>`;
    },
    _readFields() {
      const v = id => document.getElementById(id)?.value || '';
      return { tag: v('i3-tag') || 'geral', wall_id: v('i3-wall') || null, asset_id: v('i3-asset') || null, caption: v('i3-cap').trim() || null };
    },

    async pick(input, defTag) {
      const files = [...(input.files || [])]; input.value = '';
      if (!files.length) return;
      const bad = files.filter(f => !kindOf(f));
      if (bad.length) UI.toast(`Ignorado(s): ${bad.map(f => f.name).join(', ')} (formato não suportado)`, 'warning', 6000);
      const ok = files.filter(f => kindOf(f)); if (!ok.length) return;
      const k0 = kindOf(ok[0]);
      const tag = k0 === 'video' ? 'parede' : defTag;
      const big = S.demoMode ? [] : ok.filter(f => f.size > MAX_REAL && kindOf(f) !== 'foto');
      UI.openModal({ title: `⬆ Enviar ${ok.length} arquivo(s)`, size: 'max-w-xl', body: `
        <div class="space-y-1 mb-4 max-h-40 overflow-y-auto">${ok.map(f => `<p class="text-xs text-slate-600">${KINDS[kindOf(f)]} · ${esc(f.name)} · ${fmtSize(f.size)}</p>`).join('')}</div>
        ${big.length ? `<p class="text-xs text-red-600 mb-3">⚠️ ${big.length} arquivo(s) passam de 50 MB e não vão subir. Grave em 720p ou em trechos menores.</p>` : ''}
        ${this._fields({ tag }, ok.every(f => kindOf(f) === 'modelo3d') ? 'modelo3d' : 'x')}
        <p id="i3-prog" class="text-sm text-brand-800 font-semibold mt-3"></p>`,
        footer: `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Cancelar</button><button id="i3-send" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Enviar</button>` });
      document.getElementById('i3-send').onclick = async () => {
        const meta = this._readFields(); const btn = document.getElementById('i3-send'); btn.disabled = true;
        let n = 0, fail = 0;
        for (const f0 of ok) {
          const prog = document.getElementById('i3-prog'); if (prog) prog.textContent = `Enviando ${n + fail + 1} de ${ok.length}…`;
          try { const kind = kindOf(f0); const f = kind === 'foto' ? await shrinkImage(f0) : f0; await Data.upload(this.store, f, { ...meta, kind, tag: kind === 'modelo3d' ? 'geral' : meta.tag }); n++; }
          catch (e) { fail++; console.error(e); UI.toast(missing(e) ? 'Rode supabase/arf-1.8-imob3d.sql no Supabase.' : (e.message || 'Falha no envio'), 'error', 7000); }
        }
        UI.closeModal(); if (n) UI.toast(`${n} arquivo(s) enviado(s)`, 'success');
        this.media = await Data.media(this.store); this.renderStore();
      };
    },

    async openMedia(id) {
      const m = this.media.find(x => x.id === id); if (!m) return;
      const u = this.urls[m.id] || await Data.url(m); const ed = canEdit();
      const viewer = m.kind === 'video'
        ? `<video id="i3-video" src="${esc(u)}" controls playsinline crossorigin="anonymous" class="w-full max-h-[55vh] bg-black rounded-lg"></video>`
        : `<img src="${esc(u)}" class="w-full max-h-[55vh] object-contain bg-slate-900 rounded-lg" alt="">`;
      UI.openModal({ title: `${KINDS[m.kind]} · ${esc(Fmt.date((m.created_at || '').slice(0, 10)))}`, size: 'max-w-3xl', body: `${viewer}
        ${m.kind === 'video' && ed ? `<div class="flex items-center gap-2 mt-2 flex-wrap"><button onclick="ModImob3D.grabFrame('${esc(m.id)}')" class="brand-btn bg-emerald-600 text-white hover:bg-emerald-700">📸 Usar este quadro</button><span class="text-xs text-slate-500">Pause no ponto que mostra a parede inteira e clique: vira uma foto ligada à mesma parede.</span></div>` : ''}
        <div class="mt-4">${ed ? this._fields(m, m.kind) : `<p class="text-sm text-slate-600">${TAGS[m.tag] || ''} ${m.wall_id ? '· ' + esc(this.wallName(m.wall_id)) : ''} ${m.caption ? '· ' + esc(m.caption) : ''}</p>`}</div>
        <p class="text-xs text-slate-400 mt-2">${m.size_bytes ? fmtSize(m.size_bytes) : ''} <a href="${esc(u)}" download target="_blank" rel="noopener" class="text-brand-800 underline ml-2">baixar original</a></p>`,
        footer: ed ? `<button onclick="ModImob3D.delMedia('${esc(m.id)}')" class="brand-btn border border-red-300 text-red-600 hover:bg-red-50 mr-auto">🗑️ Excluir</button><button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Fechar</button><button onclick="ModImob3D.saveMedia('${esc(m.id)}')" class="brand-btn bg-brand-800 text-white hover:bg-brand-700">Salvar</button>`
          : `<button onclick="UI.closeModal()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">Fechar</button>` });
    },
    async saveMedia(id) {
      try { await Data.update(id, this._readFields()); UI.closeModal(); UI.toast('Salvo', 'success'); this.media = await Data.media(this.store); this.renderStore(); }
      catch (e) { UI.toast(e.message, 'error'); }
    },
    delMedia(id) {
      const m = this.media.find(x => x.id === id); if (!m) return;
      UI.confirm('Excluir este arquivo? Ele some também do 3D.', async () => {
        try {
          await Data.remove(m);
          this.plan.walls.forEach(w => { if (w.photo === id) w.photo = null; }); this.plan.items.forEach(i => { if (i.photo === id) i.photo = null; });
          await Data.saveLayout(this.store, this.plan).catch(() => {});
          UI.toast('Arquivo excluído', 'info'); this.media = await Data.media(this.store); this.renderStore();
        } catch (e) { UI.toast(e.message, 'error'); }
      }, { danger: true });
    },
    async grabFrame(id) {
      const v = document.getElementById('i3-video'); const m = this.media.find(x => x.id === id); if (!v || !m) return;
      if (!v.videoWidth) { UI.toast('Dê play no vídeo e pause no quadro desejado.', 'warning'); return; }
      try {
        const c = document.createElement('canvas'); const k = Math.min(1, 2560 / Math.max(v.videoWidth, v.videoHeight));
        c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88)); if (!blob) throw new Error('não foi possível capturar o quadro');
        const f = new File([blob], `quadro-${Math.round(v.currentTime)}s.jpg`, { type: 'image/jpeg' });
        const meta = this._readFields();
        const n = await Data.upload(this.store, f, { ...meta, kind: 'foto', tag: meta.tag || m.tag, caption: meta.caption || `Quadro de ${Math.floor(v.currentTime / 60)}:${String(Math.floor(v.currentTime % 60)).padStart(2, '0')} do vídeo` });
        const wall = this.plan.walls.find(w => w.id === (meta.wall_id || m.wall_id));
        if (wall && !wall.photo) { wall.photo = n.id; await Data.saveLayout(this.store, this.plan); }
        UI.toast(wall ? `Foto criada e aplicada na ${this.wallName(wall.id)}` : 'Foto criada a partir do vídeo', 'success');
        this.media = await Data.media(this.store);
      } catch (e) { UI.toast('Não deu para capturar: ' + (e.message || e), 'error'); }
    },

    // ───────── modelo escaneado ─────────
    async renderScan(b) {
      const list = this.media.filter(m => m.kind === 'modelo3d'); const ed = canEdit() && !this._sqlMissing;
      b.innerHTML = `<div class="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div class="xl:col-span-2 bg-slate-900 rounded-xl overflow-hidden relative" style="height:min(70vh,640px)" id="i3-scan">${list.length ? '' : '<div class="absolute inset-0 flex items-center justify-center text-slate-400 text-sm p-6 text-center">Nenhum modelo escaneado ainda.<br>Envie um arquivo .glb, .gltf, .obj ou .ply.</div>'}</div>
        <div class="space-y-4">
          <div class="bg-white rounded-xl border border-slate-200 p-4"><h2 class="font-bold text-slate-700 text-sm mb-2">Modelos desta loja</h2>
            <div class="space-y-2">${list.map(m => `<div class="flex items-center gap-2"><button onclick="ModImob3D.showScan('${esc(m.id)}')" class="flex-1 text-left px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-sm"><b>🛰️ ${esc(m.caption || m.path.split('/').pop())}</b><span class="block text-xs text-slate-400">${esc(extOf(m.path).toUpperCase())} · ${m.size_bytes ? fmtSize(m.size_bytes) : ''} · ${Fmt.date((m.created_at || '').slice(0, 10))}</span></button>${ed ? `<button onclick="ModImob3D.delMedia('${esc(m.id)}')" class="text-xs px-2 py-1 rounded text-red-500 hover:bg-red-50" title="Excluir">🗑️</button>` : ''}</div>`).join('') || '<p class="text-xs text-slate-400">—</p>'}</div>
            ${ed ? `<label class="brand-btn bg-brand-800 text-white hover:bg-brand-700 cursor-pointer mt-3 inline-flex">⬆ Enviar modelo 3D<input type="file" accept=".glb,.gltf,.obj,.ply" class="hidden" onchange="ModImob3D.pick(this,'geral')"></label>` : ''}
          </div>
          <div class="bg-blue-50 border border-blue-100 rounded-xl p-4 text-sm text-slate-700">
            <h2 class="font-bold text-slate-800 mb-2">Como ter o 3D real, feito do vídeo</h2>
            <ol class="list-decimal ml-4 space-y-1 text-xs">
              <li>Filme o ambiente com um app de escaneamento 3D no celular, como <b>Scaniverse</b> ou <b>Polycam</b> (celular com LiDAR, como iPhone Pro, fica mais preciso).</li>
              <li>O app transforma o vídeo em um modelo 3D (fotogrametria).</li>
              <li>Exporte como <b>GLB</b> (melhor), OBJ ou PLY. Confira no app quais formatos seu plano exporta.</li>
              <li>Envie aqui. Ele fica guardado na loja e abre em qualquer aparelho.</li>
            </ol>
            <p class="text-xs text-slate-500 mt-2">Arquivos de “Gaussian splat” ainda não abrem aqui; use a exportação em malha (mesh). Limite: 50 MB.</p>
          </div>
        </div></div>`;
      if (list.length) this.showScan(list[0].id);
    },
    async showScan(id) { const m = this.media.find(x => x.id === id); if (m) ScanViewer.mount(document.getElementById('i3-scan'), m); },
  };

  // ═════════════ EDITOR DA PLANTA (canvas 2D) ═════════════
  const Editor = {
    el: null, cv: null, ctx: null, tool: 'sel', sel: null, chain: null, hover: null,
    scale: 50, ox: 60, oy: 60, drag: null, ptrs: new Map(), pinch: null, _saveT: null, _ro: null,
    get plan() { return M.plan; },

    mount(b) {
      const ed = canEdit() && !M._sqlMissing;
      if (!ed) this.tool = 'sel';
      b.innerHTML = `<div class="grid grid-cols-1 xl:grid-cols-4 gap-4">
        <div class="xl:col-span-3 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div class="flex items-center gap-1 p-2 border-b border-slate-200 flex-wrap" id="i3-tools">
            ${ed ? [['sel', '🖐️ Selecionar'], ['wall', '🧱 Parede'], ['item', '🧊 Equipamento'], ['del', '🗑️ Apagar']].map(([k, l]) => `<button data-tool="${k}" onclick="ModImob3D._ed.setTool('${k}')" class="px-3 py-1.5 rounded-lg text-sm font-semibold">${l}</button>`).join('') : '<span class="text-xs text-slate-500 px-2">Somente visualização</span>'}
            <span class="flex-1"></span>
            <button onclick="ModImob3D._ed.zoom(1.25)" class="px-2 py-1 rounded-lg text-sm border border-slate-200">＋</button>
            <button onclick="ModImob3D._ed.zoom(0.8)" class="px-2 py-1 rounded-lg text-sm border border-slate-200">－</button>
            <button onclick="ModImob3D._ed.fit()" class="px-2 py-1 rounded-lg text-sm border border-slate-200">⤢ Enquadrar</button>
            <span id="i3-save" class="text-xs text-slate-400 px-2"></span>
          </div>
          <div style="height:min(68vh,640px);touch-action:none" class="relative"><canvas id="i3-cv" class="absolute inset-0 w-full h-full"></canvas>
            <p id="i3-hint" class="absolute left-2 bottom-2 text-[11px] text-slate-500 bg-white/90 px-2 py-1 rounded pointer-events-none"></p></div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-sm" id="i3-props"></div>
      </div>`;
      this.el = b; this.cv = document.getElementById('i3-cv'); this.ctx = this.cv.getContext('2d');
      this.sel = null; this.chain = null;
      const cv = this.cv;
      cv.onpointerdown = e => this.down(e); cv.onpointermove = e => this.move(e); cv.onpointerup = cv.onpointercancel = e => this.up(e);
      cv.ondblclick = () => { this.chain = null; this.draw(); };
      cv.onwheel = e => { e.preventDefault(); const r = cv.getBoundingClientRect(); this.zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); };
      this._key = e => { if (!document.body.contains(this.cv)) return; if (e.key === 'Escape') { this.chain = null; this.sel = null; this.props(); this.draw(); } if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) this.removeSel(); };
      document.addEventListener('keydown', this._key);
      this._ro = new ResizeObserver(() => this.resize()); this._ro.observe(cv.parentElement);
      this.resize(); this.fit(); this.setTool(this.tool); this.props();
    },
    unmount() { if (this._ro) this._ro.disconnect(); this._ro = null; if (this._key) document.removeEventListener('keydown', this._key); this._key = null; if (this._saveT) { clearTimeout(this._saveT); this._saveT = null; this.saveNow(); } },
    resize() { const p = this.cv?.parentElement; if (!p) return; const d = devicePixelRatio || 1; this.cv.width = p.clientWidth * d; this.cv.height = p.clientHeight * d; this.ctx.setTransform(d, 0, 0, d, 0, 0); this.draw(); },
    setTool(t) {
      this.tool = t; this.chain = null;
      this.el?.querySelectorAll('[data-tool]').forEach(b => { const on = b.dataset.tool === t; b.className = `px-3 py-1.5 rounded-lg text-sm font-semibold ${on ? 'bg-brand-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`; });
      const h = { sel: 'Clique para selecionar · arraste para mover · arraste o fundo para navegar · roda do mouse = zoom', wall: 'Clique ponto a ponto para desenhar as paredes · duplo clique ou Esc termina · encosta sozinho nos cantos', item: 'Clique onde está o equipamento para colocá-lo', del: 'Clique numa parede ou equipamento para apagar' }[t];
      const el = document.getElementById('i3-hint'); if (el) el.textContent = h || ''; this.draw();
    },
    // coordenadas
    w2s(x, y) { return [this.ox + x * this.scale, this.oy + y * this.scale]; },
    s2w(px, py) { return [(px - this.ox) / this.scale, (py - this.oy) / this.scale]; },
    evPt(e) { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; },
    snap(x, y, skip) {
      const r = 12 / this.scale; let best = null, bd = r;
      for (const w of this.plan.walls) for (const [px, py, k] of [[w.x1, w.y1, 1], [w.x2, w.y2, 2]]) { if (skip && skip.w === w && skip.k === k) continue; const d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = [px, py]; } }
      if (best) return best;
      const g = 0.05; return [Math.round(x / g) * g, Math.round(y / g) * g];
    },
    zoom(k, cx, cy) {
      if (cx == null) { cx = this.cv.clientWidth / 2; cy = this.cv.clientHeight / 2; }
      const [wx, wy] = this.s2w(cx, cy); this.scale = Math.min(400, Math.max(8, this.scale * k));
      this.ox = cx - wx * this.scale; this.oy = cy - wy * this.scale; this.draw();
    },
    bounds() {
      const xs = [], ys = [];
      this.plan.walls.forEach(w => { xs.push(w.x1, w.x2); ys.push(w.y1, w.y2); });
      this.plan.items.forEach(i => { const r = Math.max(i.w, i.d) / 2; xs.push(i.x - r, i.x + r); ys.push(i.y - r, i.y + r); });
      if (!xs.length) return null; return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    },
    fit() {
      if (!this.cv) return; const W = this.cv.clientWidth, H = this.cv.clientHeight; const b = this.bounds() || { x0: 0, x1: 10, y0: 0, y1: 8 };
      const bw = Math.max(1, b.x1 - b.x0), bh = Math.max(1, b.y1 - b.y0);
      this.scale = Math.min(400, Math.max(8, Math.min((W - 80) / bw, (H - 80) / bh)));
      this.ox = (W - bw * this.scale) / 2 - b.x0 * this.scale; this.oy = (H - bh * this.scale) / 2 - b.y0 * this.scale; this.draw();
    },
    // seleção
    hit(px, py) {
      const [x, y] = this.s2w(px, py); const tol = 9 / this.scale;
      for (let i = this.plan.items.length - 1; i >= 0; i--) {
        const it = this.plan.items[i]; const a = -it.rot * Math.PI / 180; const dx = x - it.x, dy = y - it.y;
        const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
        if (Math.abs(lx) <= it.w / 2 + tol / 2 && Math.abs(ly) <= it.d / 2 + tol / 2) return { type: 'item', obj: it };
      }
      for (const w of this.plan.walls) {
        if (Math.hypot(w.x1 - x, w.y1 - y) < tol) return { type: 'end', obj: w, k: 1 };
        if (Math.hypot(w.x2 - x, w.y2 - y) < tol) return { type: 'end', obj: w, k: 2 };
      }
      for (const w of this.plan.walls) {
        const L2 = (w.x2 - w.x1) ** 2 + (w.y2 - w.y1) ** 2 || 1e-9; const t = Math.max(0, Math.min(1, ((x - w.x1) * (w.x2 - w.x1) + (y - w.y1) * (w.y2 - w.y1)) / L2));
        if (Math.hypot(x - (w.x1 + t * (w.x2 - w.x1)), y - (w.y1 + t * (w.y2 - w.y1))) < tol) return { type: 'wall', obj: w };
      }
      return null;
    },
    down(e) {
      this.cv.setPointerCapture(e.pointerId); this.ptrs.set(e.pointerId, this.evPt(e));
      if (this.ptrs.size === 2) { const [a, b] = [...this.ptrs.values()]; this.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: this.scale }; this.drag = null; return; }
      const [px, py] = this.evPt(e); const ed = canEdit() && !M._sqlMissing;
      if (this.tool === 'wall' && ed) {
        const p = this.snap(...this.s2w(px, py));
        if (this.chain && (Math.abs(p[0] - this.chain[0]) > 1e-6 || Math.abs(p[1] - this.chain[1]) > 1e-6)) {
          const w = { id: uid(), x1: this.chain[0], y1: this.chain[1], x2: p[0], y2: p[1], photo: null }; this.plan.walls.push(w); this.sel = { type: 'wall', obj: w }; this.changed();
          const first = this.plan.walls.find(x => x !== w && Math.abs(x.x1 - p[0]) < 1e-6 && Math.abs(x.y1 - p[1]) < 1e-6);
          this.chain = first ? null : p; // fechou o cômodo
        } else this.chain = p;
        this.props(); this.draw(); return;
      }
      if (this.tool === 'item' && ed) {
        const [x, y] = this.snap(...this.s2w(px, py));
        const it = { id: uid(), label: 'Equipamento ' + (this.plan.items.length + 1), asset_id: null, x, y, w: 1, d: 0.6, h: 1, rot: 0, color: ITEM_COLORS[this.plan.items.length % ITEM_COLORS.length], photo: null };
        this.plan.items.push(it); this.sel = { type: 'item', obj: it }; this.changed(); this.setTool('sel'); this.props(); return;
      }
      const h = this.hit(px, py);
      if (this.tool === 'del' && ed) { if (h) { this.sel = { type: h.type === 'end' ? 'wall' : h.type, obj: h.obj }; this.removeSel(); } return; }
      this.sel = h ? { type: h.type === 'end' ? 'wall' : h.type, obj: h.obj } : null; this.props();
      if (h && ed) {
        const [x, y] = this.s2w(px, py);
        if (h.type === 'end') { const w = h.obj, k = h.k; const ox = k === 1 ? w.x1 : w.x2, oy = k === 1 ? w.y1 : w.y2;
          const linked = []; this.plan.walls.forEach(o => { if (Math.abs(o.x1 - ox) < 1e-6 && Math.abs(o.y1 - oy) < 1e-6) linked.push([o, 1]); if (Math.abs(o.x2 - ox) < 1e-6 && Math.abs(o.y2 - oy) < 1e-6) linked.push([o, 2]); });
          this.drag = { mode: 'end', linked, w, k };
        } else if (h.type === 'wall') this.drag = { mode: 'wall', w: h.obj, sx: x, sy: y, o: { ...h.obj } };
        else this.drag = { mode: 'item', it: h.obj, sx: x, sy: y, o: { x: h.obj.x, y: h.obj.y } };
      } else this.drag = { mode: 'pan', sx: px, sy: py, ox: this.ox, oy: this.oy };
      this.draw();
    },
    move(e) {
      const [px, py] = this.evPt(e);
      if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, [px, py]);
      if (this.pinch && this.ptrs.size === 2) { const [a, b] = [...this.ptrs.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); const k = (this.pinch.s * d / this.pinch.d) / this.scale; this.zoom(k, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); return; }
      this.hover = this.s2w(px, py);
      const d = this.drag;
      if (d) {
        if (d.mode === 'pan') { this.ox = d.ox + px - d.sx; this.oy = d.oy + py - d.sy; }
        else if (d.mode === 'end') { const [x, y] = this.snap(...this.s2w(px, py), { w: d.w, k: d.k }); d.linked.forEach(([o, k]) => { if (k === 1) { o.x1 = x; o.y1 = y; } else { o.x2 = x; o.y2 = y; } }); d.moved = true; }
        else if (d.mode === 'wall') { const [x, y] = this.s2w(px, py); const g = 0.05; const dx = Math.round((x - d.sx) / g) * g, dy = Math.round((y - d.sy) / g) * g; Object.assign(d.w, { x1: d.o.x1 + dx, y1: d.o.y1 + dy, x2: d.o.x2 + dx, y2: d.o.y2 + dy }); d.moved = true; }
        else if (d.mode === 'item') { const [x, y] = this.s2w(px, py); const g = 0.05; d.it.x = Math.round((d.o.x + x - d.sx) / g) * g; d.it.y = Math.round((d.o.y + y - d.sy) / g) * g; d.moved = true; }
      }
      this.draw();
    },
    up(e) {
      this.ptrs.delete(e.pointerId); if (this.ptrs.size < 2) this.pinch = null;
      if (this.drag?.moved) { this.changed(); this.props(); }
      this.drag = null;
    },
    removeSel() {
      if (!this.sel) return; const o = this.sel.obj;
      this.plan.walls = this.plan.walls.filter(w => w !== o); this.plan.items = this.plan.items.filter(i => i !== o);
      this.sel = null; this.changed(); this.props(); this.draw();
    },
    changed() {
      if (!canEdit() || M._sqlMissing) return;
      const st = document.getElementById('i3-save'); if (st) st.textContent = 'salvando…';
      const sub = document.getElementById('i3-sub'); if (sub) sub.textContent = `Imobilizado 3D · ${M.media.length} arquivo(s) · ${this.plan.walls.length} parede(s) · ${this.plan.items.length} equipamento(s)`;
      clearTimeout(this._saveT); this._saveT = setTimeout(() => this.saveNow(), 700);
    },
    async saveNow() {
      this._saveT = null;
      try { await Data.saveLayout(M.store, M.plan); const st = document.getElementById('i3-save'); if (st) st.textContent = 'salvo ✓'; }
      catch (e) { UI.toast(missing(e) ? 'Rode supabase/arf-1.8-imob3d.sql no Supabase.' : 'Planta não salva: ' + (e.message || e), 'error', 7000); const st = document.getElementById('i3-save'); if (st) st.textContent = '⚠️ não salvo'; }
    },
    draw() {
      const c = this.ctx; if (!c) return; const W = this.cv.clientWidth, H = this.cv.clientHeight; const s = this.scale;
      c.clearRect(0, 0, W, H); c.fillStyle = '#f8fafc'; c.fillRect(0, 0, W, H);
      // grade: 0,5 m e 1 m
      const [x0, y0] = this.s2w(0, 0), [x1, y1] = this.s2w(W, H); const step = s < 25 ? 1 : 0.5;
      for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) { const [px] = this.w2s(x, 0); c.strokeStyle = Math.abs(x % 1) < 1e-6 ? '#e2e8f0' : '#f1f5f9'; c.lineWidth = 1; c.beginPath(); c.moveTo(px, 0); c.lineTo(px, H); c.stroke(); }
      for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) { const [, py] = this.w2s(0, y); c.strokeStyle = Math.abs(y % 1) < 1e-6 ? '#e2e8f0' : '#f1f5f9'; c.beginPath(); c.moveTo(0, py); c.lineTo(W, py); c.stroke(); }
      // escala
      c.fillStyle = '#64748b'; c.font = '11px system-ui'; c.fillRect(W - 20 - s, H - 18, s, 3); c.fillText('1 m', W - 20 - s, H - 22);
      // equipamentos
      this.plan.items.forEach(it => {
        const [px, py] = this.w2s(it.x, it.y); const sel = this.sel?.obj === it;
        c.save(); c.translate(px, py); c.rotate(it.rot * Math.PI / 180);
        c.fillStyle = (it.color || '#94a3b8') + 'cc'; c.strokeStyle = sel ? '#dc2626' : '#334155'; c.lineWidth = sel ? 2.5 : 1;
        c.fillRect(-it.w * s / 2, -it.d * s / 2, it.w * s, it.d * s); c.strokeRect(-it.w * s / 2, -it.d * s / 2, it.w * s, it.d * s);
        c.beginPath(); c.moveTo(-it.w * s / 4, it.d * s / 2); c.lineTo(0, it.d * s / 2 + 5); c.lineTo(it.w * s / 4, it.d * s / 2); c.stroke(); // frente
        c.restore();
        c.fillStyle = '#0f172a'; c.font = `${sel ? 'bold ' : ''}11px system-ui`; c.textAlign = 'center';
        c.fillText((it.asset_id ? '🏷 ' : '') + (it.label || ''), px, py + 4); c.textAlign = 'left';
      });
      // paredes
      const th = Math.max(4, 0.12 * s);
      this.plan.walls.forEach((w, i) => {
        const [a, b] = [this.w2s(w.x1, w.y1), this.w2s(w.x2, w.y2)]; const sel = this.sel?.obj === w;
        c.strokeStyle = sel ? '#dc2626' : (w.photo ? '#1e3a8a' : '#334155'); c.lineWidth = th; c.lineCap = 'round';
        c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke();
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        c.save(); c.translate(mx, my); c.rotate(ang > Math.PI / 2 || ang < -Math.PI / 2 ? ang + Math.PI : ang);
        c.fillStyle = sel ? '#dc2626' : '#475569'; c.font = '11px system-ui'; c.textAlign = 'center';
        c.fillText(`${w.photo ? '📷 ' : ''}P${i + 1} · ${fmtM(wallLen(w))}`, 0, -th / 2 - 4); c.restore(); c.textAlign = 'left';
      });
      this.plan.walls.forEach(w => [[w.x1, w.y1], [w.x2, w.y2]].forEach(p => { const [px, py] = this.w2s(...p); c.fillStyle = '#fff'; c.strokeStyle = '#334155'; c.lineWidth = 1.5; c.beginPath(); c.arc(px, py, 3.5, 0, 7); c.fill(); c.stroke(); }));
      // desenhando
      if (this.tool === 'wall' && this.chain && this.hover) {
        const p = this.snap(...this.hover); const [a, b] = [this.w2s(...this.chain), this.w2s(...p)];
        c.strokeStyle = '#dc2626'; c.setLineDash([6, 4]); c.lineWidth = 2; c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke(); c.setLineDash([]);
        c.fillStyle = '#dc2626'; c.font = 'bold 12px system-ui'; c.fillText(fmtM(Math.hypot(p[0] - this.chain[0], p[1] - this.chain[1])), b[0] + 8, b[1] - 8);
      }
      if (!this.plan.walls.length && !this.plan.items.length) { c.fillStyle = '#94a3b8'; c.font = '14px system-ui'; c.textAlign = 'center'; c.fillText('Planta vazia: use “Sala retangular” ao lado ou a ferramenta 🧱 Parede', W / 2, H / 2); c.textAlign = 'left'; }
    },
    // painel lateral
    photoOpts(cur, pref) {
      const ph = M.media.filter(m => m.kind === 'foto').sort((a, b) => (b.tag === pref) - (a.tag === pref));
      return `<option value="">— sem foto —</option>${ph.map(m => `<option value="${esc(m.id)}" ${cur === m.id ? 'selected' : ''}>${esc((TAGS[m.tag] || '') + ' · ' + (m.caption || Fmt.date((m.created_at || '').slice(0, 10))))}</option>`).join('')}`;
    },
    props() {
      const p = document.getElementById('i3-props'); if (!p) return; const ed = canEdit() && !M._sqlMissing; const dis = ed ? '' : 'disabled';
      const sel = this.sel;
      if (sel?.type === 'wall') {
        const w = sel.obj; const i = this.plan.walls.indexOf(w); const ph = M.media.find(m => m.id === w.photo);
        p.innerHTML = `<h2 class="font-bold text-slate-800">🧱 Parede ${i + 1}</h2>
          <div><label class="brand-label">Comprimento (m)</label><input type="number" step="0.01" min="0.1" class="brand-input" value="${wallLen(w).toFixed(2)}" ${dis} onchange="ModImob3D._ed.setLen(this.value)"></div>
          <div><label class="brand-label">Foto da parede (vai para o 3D)</label><select class="brand-input" ${dis} onchange="ModImob3D._ed.setProp('photo',this.value||null)">${this.photoOpts(w.photo, 'parede')}</select></div>
          <div id="i3-pph" class="rounded-lg overflow-hidden bg-slate-100 aspect-video ${ph ? '' : 'hidden'}"></div>
          <p class="text-xs text-slate-500">Fotos e vídeos ligados: ${M.media.filter(m => m.wall_id === w.id).length}. Para ligar, abra a foto em 📷 Fotos e escolha a parede.</p>
          ${ed ? `<button onclick="ModImob3D._ed.removeSel()" class="brand-btn border border-red-300 text-red-600 hover:bg-red-50 w-full">🗑️ Apagar parede</button>` : ''}`;
        if (ph) Data.url(ph).then(u => { const b = document.getElementById('i3-pph'); if (b && u) b.innerHTML = `<img src="${esc(u)}" class="w-full h-full object-cover" alt="">`; });
        return;
      }
      if (sel?.type === 'item') {
        const it = sel.obj; const as = M.storeAssets(); const a = as.find(x => x.id === it.asset_id);
        const n = (k, l, st = 0.05) => `<div><label class="brand-label">${l}</label><input type="number" step="${st}" min="0.05" class="brand-input" value="${it[k]}" ${dis} onchange="ModImob3D._ed.setProp('${k}',parseFloat(this.value)||${it[k]})"></div>`;
        p.innerHTML = `<h2 class="font-bold text-slate-800">🧊 Equipamento</h2>
          <div><label class="brand-label">Nome</label><input class="brand-input" maxlength="80" value="${esc(it.label)}" ${dis} onchange="ModImob3D._ed.setProp('label',this.value)"></div>
          <div><label class="brand-label">Bem do imobilizado</label><select class="brand-input" ${dis} onchange="ModImob3D._ed.linkAsset(this.value)"><option value="">— não ligado —</option>${as.map(x => `<option value="${esc(x.id)}" ${x.id === it.asset_id ? 'selected' : ''}>${esc(x.description)}${x.code ? ' · ' + esc(x.code) : ''}</option>`).join('')}</select>${as.length ? '' : '<p class="text-[11px] text-slate-400 mt-1">Esta loja não tem bens cadastrados em Imobilizado.</p>'}</div>
          ${a ? `<div class="bg-emerald-50 border border-emerald-100 rounded-lg p-2 text-xs">Valor contábil: <b>${Fmt.money(AssetEngine.calc(a, S.period || AssetEngine.ym(new Date())).book)}</b> <button onclick="ModImobilizado.openDetail('${esc(a.id)}')" class="underline text-brand-800 ml-1">ver bem</button></div>` : ''}
          <div class="grid grid-cols-3 gap-2">${n('w', 'Largura')}${n('d', 'Profund.')}${n('h', 'Altura')}</div>
          <div class="grid grid-cols-2 gap-2 items-end"><div><label class="brand-label">Giro (°)</label><input type="number" step="15" class="brand-input" value="${it.rot}" ${dis} onchange="ModImob3D._ed.setProp('rot',((parseFloat(this.value)||0)%360+360)%360)"></div>${ed ? `<button onclick="ModImob3D._ed.setProp('rot',(${it.rot}+90)%360)" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50">⟳ 90°</button>` : ''}</div>
          <div><label class="brand-label">Cor</label><div class="flex gap-1 flex-wrap">${ITEM_COLORS.concat(['#e2e8f0', '#334155']).map(cl => `<button ${dis} onclick="ModImob3D._ed.setProp('color','${cl}')" class="w-6 h-6 rounded border-2 ${it.color === cl ? 'border-slate-900' : 'border-white'}" style="background:${cl}"></button>`).join('')}</div></div>
          <div><label class="brand-label">Foto (frente do equipamento no 3D)</label><select class="brand-input" ${dis} onchange="ModImob3D._ed.setProp('photo',this.value||null)">${this.photoOpts(it.photo, 'equipamento')}</select></div>
          ${ed ? `<button onclick="ModImob3D._ed.removeSel()" class="brand-btn border border-red-300 text-red-600 hover:bg-red-50 w-full">🗑️ Apagar equipamento</button>` : ''}`;
        return;
      }
      p.innerHTML = `<h2 class="font-bold text-slate-800">📐 Planta da loja</h2>
        <div><label class="brand-label">Pé-direito (altura das paredes, m)</label><input type="number" step="0.05" min="2" max="12" class="brand-input" value="${this.plan.height || 3}" ${dis} onchange="ModImob3D._ed.setHeight(this.value)"></div>
        ${ed ? `<div class="border-t border-slate-100 pt-3"><p class="brand-label">Sala retangular rápida</p><div class="grid grid-cols-2 gap-2"><input id="i3-rw" type="number" step="0.1" min="1" class="brand-input" placeholder="Largura (m)" value="8"><input id="i3-rd" type="number" step="0.1" min="1" class="brand-input" placeholder="Fundo (m)" value="6"></div><button onclick="ModImob3D._ed.rect()" class="brand-btn bg-brand-800 text-white hover:bg-brand-700 w-full mt-2">Criar 4 paredes</button></div>
        <div class="flex gap-2"><button onclick="ModImob3D._ed.sample()" class="brand-btn border border-slate-300 text-slate-600 hover:bg-slate-50 flex-1">✨ Exemplo de loja</button><button onclick="ModImob3D._ed.clear()" class="brand-btn border border-red-300 text-red-600 hover:bg-red-50 flex-1">Limpar</button></div>` : ''}
        <div class="text-xs text-slate-500 space-y-1 border-t border-slate-100 pt-3"><p><b>Como fazer:</b></p><p>1. Meça as paredes (trena ou passos) e desenhe com 🧱 Parede, ou crie a sala retangular.</p><p>2. Coloque os equipamentos com 🧊 e ligue cada um ao bem do imobilizado.</p><p>3. Escolha a foto de cada parede e de cada equipamento.</p><p>4. Abra a aba 🧊 3D.</p></div>
        <p class="text-xs text-slate-400">${this.plan.walls.length} parede(s) · ${this.plan.items.length} equipamento(s) · ${this.plan.items.filter(i => i.asset_id).length} ligado(s) a bens</p>`;
    },
    setProp(k, v) { if (!this.sel) return; this.sel.obj[k] = v; this.changed(); this.props(); this.draw(); },
    setLen(v) {
      const w = this.sel?.obj; const L = parseFloat(v); if (!w || !(L > 0)) return; const L0 = wallLen(w) || 1;
      const nx = w.x1 + (w.x2 - w.x1) * L / L0, ny = w.y1 + (w.y2 - w.y1) * L / L0;
      this.plan.walls.forEach(o => { if (o === w) return; if (Math.abs(o.x1 - w.x2) < 1e-6 && Math.abs(o.y1 - w.y2) < 1e-6) { o.x1 = nx; o.y1 = ny; } if (Math.abs(o.x2 - w.x2) < 1e-6 && Math.abs(o.y2 - w.y2) < 1e-6) { o.x2 = nx; o.y2 = ny; } });
      w.x2 = nx; w.y2 = ny; this.changed(); this.props(); this.draw();
    },
    linkAsset(id) {
      const it = this.sel?.obj; if (!it) return; it.asset_id = id || null;
      const a = M.assets.find(x => x.id === id); if (a && (/^Equipamento \d+$/.test(it.label) || !it.label)) it.label = a.description.slice(0, 80);
      this.changed(); this.props(); this.draw();
    },
    setHeight(v) { const h = parseFloat(v); if (h >= 2 && h <= 12) { this.plan.height = h; this.changed(); } },
    rect() {
      const W = parseFloat(document.getElementById('i3-rw')?.value), D = parseFloat(document.getElementById('i3-rd')?.value);
      if (!(W > 0 && D > 0)) { UI.toast('Informe largura e fundo', 'warning'); return; }
      const go = () => { const w = (a, b, c, d) => ({ id: uid(), x1: a, y1: b, x2: c, y2: d, photo: null }); this.plan.walls = [w(0, 0, W, 0), w(W, 0, W, D), w(W, D, 0, D), w(0, D, 0, 0)]; this.sel = null; this.changed(); this.fit(); this.props(); };
      this.plan.walls.length ? UI.confirm('Trocar as paredes atuais pela sala retangular? Os equipamentos continuam.', go) : go();
    },
    sample() { const go = () => { const p = samplePlan(); M.plan.walls = p.walls; M.plan.items = p.items; M.plan.height = p.height; this.sel = null; this.changed(); this.fit(); this.props(); }; (this.plan.walls.length || this.plan.items.length) ? UI.confirm('Substituir a planta atual pelo exemplo?', go) : go(); },
    clear() { UI.confirm('Apagar todas as paredes e equipamentos da planta?', () => { M.plan.walls = []; M.plan.items = []; this.sel = null; this.changed(); this.props(); this.draw(); }, { danger: true }); },
  };
  M._ed = Editor;

  // ═════════════ VISÃO 3D (three.js) ═════════════
  function makeLabel(T, text) {
    const c = document.createElement('canvas'); const x = c.getContext('2d'); const fs = 44; x.font = `bold ${fs}px system-ui`;
    const w = Math.min(1000, x.measureText(text).width + 40); c.width = w; c.height = fs + 30;
    x.font = `bold ${fs}px system-ui`; x.fillStyle = 'rgba(15,23,42,.85)'; x.beginPath(); x.roundRect ? x.roundRect(0, 0, w, c.height, 18) : x.rect(0, 0, w, c.height); x.fill();
    x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText(text, 20, c.height / 2 + 2);
    const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace;
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, depthTest: false, transparent: true })); sp.renderOrder = 10;
    const k = 0.0045; sp.scale.set(w * k, c.height * k, 1); return sp;
  }
  function baseScene(T, host) {
    const r = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(2, devicePixelRatio || 1)); r.setSize(host.clientWidth, host.clientHeight); r.outputColorSpace = T.SRGBColorSpace;
    host.appendChild(r.domElement); r.domElement.style.display = 'block'; r.domElement.style.touchAction = 'none';
    const scene = new T.Scene();
    scene.add(new T.HemisphereLight(0xffffff, 0x94a3b8, 1.6));
    const dl = new T.DirectionalLight(0xffffff, 1.4); dl.position.set(6, 12, 8); scene.add(dl);
    return { r, scene };
  }
  function disposeScene(o) {
    o?.traverse?.(n => { n.geometry?.dispose?.(); const ms = Array.isArray(n.material) ? n.material : n.material ? [n.material] : []; ms.forEach(m => { m.map?.dispose?.(); m.dispose?.(); }); });
  }

  const Viewer = {
    st: null,
    dispose() {
      const s = this.st; if (!s) return; this.st = null; cancelAnimationFrame(s.raf); s.ro?.disconnect();
      document.removeEventListener('keydown', s.kd); document.removeEventListener('keyup', s.ku);
      disposeScene(s.scene); s.r.dispose(); s.r.domElement.remove();
    },
    async mount(b) {
      const P = M.plan;
      b.innerHTML = `<div class="relative bg-slate-900 rounded-xl overflow-hidden" id="i3-3d" style="height:min(72vh,680px)">
        <div class="absolute inset-0 flex items-center justify-center text-slate-400 text-sm" id="i3-3dmsg">Carregando o 3D…</div>
        <div class="absolute top-2 left-2 right-2 flex gap-1 flex-wrap z-10" id="i3-3dbar"></div>
        <div class="absolute bottom-2 left-2 z-10 hidden" id="i3-walkpad"></div>
        <div class="absolute bottom-2 right-2 z-10 max-w-xs w-[calc(100%-1rem)] sm:w-80 hidden" id="i3-info"></div>
      </div>
      <p class="text-xs text-slate-500 mt-2">Arraste para girar · roda do mouse ou pinça para zoom · botão direito ou dois dedos para mover · clique num equipamento para ver o bem. O 3D é montado com a planta e as fotos; para o 3D escaneado do vídeo, veja 🛰️ Modelo escaneado.</p>`;
      if (!P.walls.length && !P.items.length) { document.getElementById('i3-3dmsg').innerHTML = `<div class="text-center p-6"><p class="mb-3">A planta desta loja está vazia.</p><button onclick="ModImob3D.setTab('planta')" class="brand-btn bg-white text-slate-800">📐 Desenhar a planta</button></div>`; return; }
      let A; try { A = await loadThree(); } catch (e) { document.getElementById('i3-3dmsg').textContent = '⚠️ ' + e.message; return; }
      const host = document.getElementById('i3-3d'); if (!host || M.tab !== '3d') return;
      document.getElementById('i3-3dmsg').remove();
      const T = A.THREE; const { r, scene } = baseScene(T, host);
      const H = P.height || 3, TH = 0.12;
      // limites
      const xs = [], zs = []; P.walls.forEach(w => { xs.push(w.x1, w.x2); zs.push(w.y1, w.y2); }); P.items.forEach(i => { xs.push(i.x); zs.push(i.y); });
      const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
      const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2, span = Math.max(4, maxX - minX, maxZ - minZ);
      const root = new T.Group(); scene.add(root);
      const edges = new T.Group(); edges.visible = false; scene.add(edges);
      const pickables = [], walls3d = [];
      // piso e grade
      const floor = new T.Mesh(new T.PlaneGeometry(span + 4, span + 4), new T.MeshStandardMaterial({ color: 0xe7e5e4, roughness: 0.95 }));
      floor.rotation.x = -Math.PI / 2; floor.position.set(cx, 0, cz); root.add(floor);
      const grid = new T.GridHelper(Math.ceil(span + 4), Math.ceil(span + 4), 0x94a3b8, 0xcbd5e1); grid.position.set(cx, 0.002, cz); scene.add(grid);
      const urls = await Data.urls(M.media.filter(m => m.kind === 'foto' && (P.walls.some(w => w.photo === m.id) || P.items.some(i => i.photo === m.id))));
      const loader = new T.TextureLoader(); loader.setCrossOrigin('anonymous');
      const tex = id => { const u = urls[id]; if (!u) return null; const t = loader.load(u); t.colorSpace = T.SRGBColorSpace; return t; };
      const addEdges = mesh => { const e = new T.LineSegments(new T.EdgesGeometry(mesh.geometry), new T.LineBasicMaterial({ color: 0x22d3ee })); e.position.copy(mesh.position); e.rotation.copy(mesh.rotation); edges.add(e); };
      // paredes
      P.walls.forEach((w, i) => {
        const L = wallLen(w); if (L < 0.01) return;
        const plain = new T.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.9, transparent: true });
        const mx = (w.x1 + w.x2) / 2, mz = (w.y1 + w.y2) / 2, ang = Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
        // face +z local vira (−sen a, cos a) no mundo: a foto vai na face voltada para dentro da loja
        const nIn = new T.Vector3(-Math.sin(ang), 0, Math.cos(ang)); const inside = nIn.x * (cx - mx) + nIn.z * (cz - mz) >= 0;
        const t = w.photo ? tex(w.photo) : null; const face = t ? new T.MeshStandardMaterial({ map: t, roughness: 0.9, transparent: true }) : plain;
        const m = new T.Mesh(new T.BoxGeometry(L + TH, H, TH), [plain, plain, plain, plain, inside ? face : plain, inside ? plain : face]);
        m.position.set(mx, H / 2, mz); m.rotation.y = -ang;
        m.userData = { kind: 'wall', wall: w, idx: i, out: inside ? nIn.clone().negate() : nIn }; root.add(m); pickables.push(m); walls3d.push(m); addEdges(m);
      });
      // equipamentos
      P.items.forEach(it => {
        const col = new T.MeshStandardMaterial({ color: new T.Color(it.color || '#94a3b8'), roughness: 0.6 });
        const t = it.photo ? tex(it.photo) : null; const front = t ? new T.MeshStandardMaterial({ map: t, roughness: 0.6 }) : col;
        const m = new T.Mesh(new T.BoxGeometry(it.w, it.h, it.d), [col, col, col, col, front, col]);
        m.position.set(it.x, it.h / 2, it.y); m.rotation.y = -it.rot * Math.PI / 180;
        m.userData = { kind: 'item', item: it }; root.add(m); pickables.push(m); addEdges(m);
        const lb = makeLabel(T, (it.asset_id ? '🏷 ' : '') + (it.label || 'Equipamento')); lb.position.set(it.x, it.h + 0.35, it.y); scene.add(lb);
      });
      // câmeras
      const W = () => host.clientWidth, Hh = () => host.clientHeight;
      const persp = new T.PerspectiveCamera(55, W() / Hh(), 0.05, 500); persp.position.set(cx + span * 0.9, span * 0.9, cz + span * 1.1);
      const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 500);
      const setOrtho = () => { const a = W() / Hh(); const v = (span + 2) / 2; ortho.left = -v * a; ortho.right = v * a; ortho.top = v; ortho.bottom = -v; ortho.updateProjectionMatrix(); };
      ortho.position.set(cx, 50, cz); ortho.up.set(0, 0, -1); ortho.lookAt(cx, 0, cz); setOrtho();
      const ctlP = new A.OrbitControls(persp, r.domElement); ctlP.target.set(cx, 1, cz); ctlP.enableDamping = true; ctlP.maxPolarAngle = Math.PI / 2 - 0.02; ctlP.update();
      const ctlO = new A.OrbitControls(ortho, r.domElement); ctlO.target.set(cx, 0, cz); ctlO.enableRotate = false; ctlO.enabled = false; ctlO.screenSpacePanning = true; ctlO.update();
      const st = this.st = { r, scene, root, edges, grid, persp, ortho, ctlP, ctlO, cam: persp, mode: '3d', keys: new Set(), pickables, walls3d, cx, cz, span, H, T };
      // barra
      const bar = document.getElementById('i3-3dbar');
      const btn = (k, l) => `<button data-v="${k}" onclick="ModImob3D._vw.view('${k}')" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/90 text-slate-700 hover:bg-white shadow">${l}</button>`;
      bar.innerHTML = btn('3d', '🧊 3D') + btn('top', '📐 Planta') + btn('wire', '🕸️ Aramado (CAD)') + btn('walk', '🚶 Andar') +
        `<span class="flex-1"></span><button onclick="ModImob3D._vw.shot()" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/90 text-slate-700 shadow">📸 Imagem</button><button onclick="ModImob3D._vw.full()" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/90 text-slate-700 shadow">⛶</button>`;
      const pad = document.getElementById('i3-walkpad');
      const pb = (k, l) => `<button data-k="${k}" class="w-11 h-11 rounded-lg bg-white/90 text-slate-800 font-bold shadow select-none" style="touch-action:none">${l}</button>`;
      pad.innerHTML = `<div class="grid grid-cols-3 gap-1">${'<span></span>' + pb('w', '▲') + '<span></span>' + pb('a', '◀') + pb('s', '▼') + pb('d', '▶')}</div>`;
      pad.querySelectorAll('[data-k]').forEach(b => { b.onpointerdown = e => { e.preventDefault(); st.keys.add(b.dataset.k); }; b.onpointerup = b.onpointerleave = b.onpointercancel = () => st.keys.delete(b.dataset.k); });
      const map = { ArrowUp: 'w', ArrowDown: 's', ArrowLeft: 'a', ArrowRight: 'd', w: 'w', s: 's', a: 'a', d: 'd', W: 'w', S: 's', A: 'a', D: 'd' };
      st.kd = e => { if (st.mode === 'walk' && map[e.key] && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { st.keys.add(map[e.key]); e.preventDefault(); } };
      st.ku = e => { if (map[e.key]) st.keys.delete(map[e.key]); };
      document.addEventListener('keydown', st.kd); document.addEventListener('keyup', st.ku);
      // clique → informações
      const ray = new T.Raycaster(); let down = null;
      r.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
      r.domElement.addEventListener('pointerup', e => {
        if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
        const rc = r.domElement.getBoundingClientRect(); ray.setFromCamera(new T.Vector2(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1), st.cam);
        const hit = ray.intersectObjects(pickables.filter(o => !o.userData.faded), false)[0]; this.info(hit?.object?.userData);
      });
      // laço
      const clock = new T.Clock(); const fwd = new T.Vector3(), side = new T.Vector3();
      const loop = () => {
        if (!document.body.contains(r.domElement)) { this.dispose(); return; }
        st.raf = requestAnimationFrame(loop); const dt = Math.min(0.05, clock.getDelta());
        if (st.mode === 'walk' && st.keys.size) {
          persp.getWorldDirection(fwd); fwd.y = 0; fwd.normalize(); side.crossVectors(fwd, persp.up).normalize(); const v = 1.6 * dt; const mv = new T.Vector3();
          if (st.keys.has('w')) mv.add(fwd); if (st.keys.has('s')) mv.sub(fwd); if (st.keys.has('d')) mv.add(side); if (st.keys.has('a')) mv.sub(side);
          mv.multiplyScalar(v); persp.position.add(mv); ctlP.target.add(mv);
        }
        // paredes entre a câmera e o interior ficam transparentes (vista "casa de bonecas")
        const fade = st.mode === '3d';
        walls3d.forEach(m => { const o = fade && m.userData.out.x * (persp.position.x - m.position.x) + m.userData.out.z * (persp.position.z - m.position.z) > 0.3;
          const op = o ? 0.12 : 1; (Array.isArray(m.material) ? m.material : [m.material]).forEach(mt => { mt.opacity = op; mt.depthWrite = !o; }); m.userData.faded = o; });
        (st.cam === persp ? ctlP : ctlO).update(); r.render(scene, st.cam);
      };
      st.ro = new ResizeObserver(() => { r.setSize(W(), Hh()); persp.aspect = W() / Hh(); persp.updateProjectionMatrix(); setOrtho(); }); st.ro.observe(host);
      this.view('3d'); loop();
    },
    view(v) {
      const s = this.st; if (!s) return; const { T } = s; const prev = s.mode; s.mode = v;
      document.querySelectorAll('#i3-3dbar [data-v]').forEach(b => { b.classList.toggle('ring-2', b.dataset.v === v); b.classList.toggle('ring-red-500', b.dataset.v === v); });
      const wire = v === 'wire'; s.root.visible = !wire; s.edges.visible = wire;
      s.scene.background = new T.Color(wire ? 0x0b1220 : 0xdbeafe);
      s.grid.material.opacity = 1; s.grid.visible = true;
      document.getElementById('i3-walkpad')?.classList.toggle('hidden', v !== 'walk');
      if (v === 'top') { s.cam = s.ortho; s.ctlP.enabled = false; s.ctlO.enabled = true; return; }
      s.cam = s.persp; s.ctlO.enabled = false; s.ctlP.enabled = true;
      if (v === 'walk') {
        s.ctlP.enableZoom = false; s.ctlP.enablePan = false; s.ctlP.rotateSpeed = 0.5; s.ctlP.maxPolarAngle = Math.PI - 0.1;
        s.persp.position.set(s.cx, 1.6, s.cz + 0.01); s.ctlP.target.set(s.cx, 1.6, s.cz - 0.5); s.ctlP.minDistance = s.ctlP.maxDistance = 0.5;
      } else {
        s.ctlP.enableZoom = true; s.ctlP.enablePan = true; s.ctlP.rotateSpeed = 1; s.ctlP.minDistance = 0.3; s.ctlP.maxDistance = 200; s.ctlP.maxPolarAngle = Math.PI / 2 - 0.02;
        if (prev === 'walk') { s.persp.position.set(s.cx + s.span * 0.9, s.span * 0.9, s.cz + s.span * 1.1); s.ctlP.target.set(s.cx, 1, s.cz); }
      }
      s.ctlP.update();
    },
    info(ud) {
      const box = document.getElementById('i3-info'); if (!box) return;
      if (!ud || !ud.kind) { box.classList.add('hidden'); return; }
      const close = `<button onclick="document.getElementById('i3-info').classList.add('hidden')" class="text-slate-400 hover:text-slate-700">✕</button>`;
      if (ud.kind === 'wall') {
        const w = ud.wall; const ms = M.media.filter(m => m.wall_id === w.id);
        box.innerHTML = `<div class="bg-white rounded-xl shadow-xl p-3 text-sm"><div class="flex justify-between"><b>🧱 Parede ${ud.idx + 1} · ${fmtM(wallLen(w))}</b>${close}</div><p class="text-xs text-slate-500 mt-1">${ms.length} foto(s)/vídeo(s) ligados${w.photo ? ' · foto aplicada' : ''}.</p>${ms.length ? `<button onclick="ModImob3D.openMedia('${esc(ms[0].id)}')" class="text-xs underline text-brand-800 mt-1">ver arquivos</button>` : ''}</div>`;
      } else {
        const it = ud.item; const a = M.assets.find(x => x.id === it.asset_id); const ym = S.period || AssetEngine.ym(new Date()); const c = a ? AssetEngine.calc(a, ym) : null;
        const ms = M.media.filter(m => m.asset_id && m.asset_id === it.asset_id);
        box.innerHTML = `<div class="bg-white rounded-xl shadow-xl p-3 text-sm"><div class="flex justify-between gap-2"><b>🧊 ${esc(it.label)}</b>${close}</div>
          ${a ? `<p class="text-xs text-slate-500">${esc(a.code || '')} · ${esc(ASSET_CATEGORIES[a.category]?.label || a.category)}</p>
          <table class="w-full text-xs mt-2"><tr><td class="text-slate-500">Custo</td><td class="text-right font-mono">${Fmt.money(c.cost)}</td></tr><tr><td class="text-slate-500">Depreciação</td><td class="text-right font-mono text-red-600">– ${Fmt.money(c.accumulated)}</td></tr><tr><td class="font-semibold text-emerald-700">Valor contábil</td><td class="text-right font-mono font-bold text-emerald-700">${Fmt.money(c.book)}</td></tr></table>
          <div class="flex gap-3 mt-2"><button onclick="ModImobilizado.openDetail('${esc(a.id)}')" class="text-xs underline text-brand-800">ver bem</button>${ms.length ? `<button onclick="ModImob3D.openMedia('${esc(ms[0].id)}')" class="text-xs underline text-brand-800">${ms.length} foto(s)</button>` : ''}</div>`
          : `<p class="text-xs text-slate-500 mt-1">${fmtM(it.w)} × ${fmtM(it.d)} × ${fmtM(it.h)} · não ligado a um bem do imobilizado.</p>`}</div>`;
      }
      box.classList.remove('hidden');
    },
    shot() {
      const s = this.st; if (!s) return; s.r.render(s.scene, s.cam);
      const a = document.createElement('a'); a.href = s.r.domElement.toDataURL('image/png');
      a.download = `3d-${(M.stores.find(x => x.id === M.store)?.name || 'loja').replace(/[^\w-]+/g, '-')}.png`; document.body.appendChild(a); a.click(); a.remove();
    },
    full() { const h = document.getElementById('i3-3d') || document.getElementById('i3-scan'); if (!h) return; document.fullscreenElement ? document.exitFullscreen() : h.requestFullscreen?.().catch(() => {}); },
  };
  M._vw = Viewer;

  // ═════════════ MODELO ESCANEADO (GLB/GLTF/OBJ/PLY) ═════════════
  const ScanViewer = {
    st: null,
    dispose() { const s = this.st; if (!s) return; this.st = null; cancelAnimationFrame(s.raf); s.ro?.disconnect(); disposeScene(s.scene); s.r.dispose(); s.r.domElement.remove(); },
    async mount(host, m) {
      if (!host) return; this.dispose(); host.innerHTML = '<div class="absolute inset-0 flex items-center justify-center text-slate-400 text-sm" id="i3-smsg">Carregando o modelo…</div>';
      let A; try { A = await loadThree(); } catch (e) { host.querySelector('#i3-smsg').textContent = '⚠️ ' + e.message; return; }
      const url = await Data.url(m); if (!url) { host.querySelector('#i3-smsg').textContent = '⚠️ Arquivo não encontrado.'; return; }
      if (!document.body.contains(host)) return;
      const T = A.THREE; const { r, scene } = baseScene(T, host); scene.background = new T.Color(0x0f172a);
      const cam = new T.PerspectiveCamera(55, host.clientWidth / host.clientHeight, 0.01, 2000);
      const ctl = new A.OrbitControls(cam, r.domElement); ctl.enableDamping = true;
      const st = this.st = { r, scene }; const ext = extOf(m.path);
      const done = obj => {
        if (this.st !== st) return; host.querySelector('#i3-smsg')?.remove();
        scene.add(obj); const box = new T.Box3().setFromObject(obj); const size = box.getSize(new T.Vector3()); const c = box.getCenter(new T.Vector3());
        const d = Math.max(size.x, size.y, size.z) || 1; cam.position.set(c.x + d * 0.8, c.y + d * 0.6, c.z + d * 0.9); ctl.target.copy(c); cam.near = d / 500; cam.far = d * 50; cam.updateProjectionMatrix(); ctl.update();
        host.insertAdjacentHTML('beforeend', `<button onclick="ModImob3D._vw.full()" class="absolute top-2 right-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/90 text-slate-700 shadow z-10">⛶</button>`);
      };
      const fail = e => { console.error(e); const el = host.querySelector('#i3-smsg'); if (el) el.textContent = '⚠️ Não foi possível abrir este modelo (' + (e?.message || 'formato não suportado') + ').'; };
      try {
        if (ext === 'glb' || ext === 'gltf') new A.GLTFLoader().load(url, g => done(g.scene), undefined, fail);
        else if (ext === 'obj') new A.OBJLoader().load(url, o => { o.traverse(n => { if (n.isMesh && !n.material?.map) n.material = new T.MeshStandardMaterial({ color: 0xcbd5e1 }); }); done(o); }, undefined, fail);
        else if (ext === 'ply') new A.PLYLoader().load(url, g => {
          const vc = !!g.getAttribute('color'); let o;
          if (g.index) { g.computeVertexNormals(); o = new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: vc, color: vc ? 0xffffff : 0xcbd5e1 })); }
          else o = new T.Points(g, new T.PointsMaterial({ size: 0.01, vertexColors: vc, color: vc ? 0xffffff : 0xcbd5e1 }));
          done(o);
        }, undefined, fail);
        else fail(new Error('extensão .' + ext));
      } catch (e) { fail(e); }
      const loop = () => { if (!document.body.contains(r.domElement)) { this.dispose(); return; } st.raf = requestAnimationFrame(loop); ctl.update(); r.render(scene, cam); };
      st.ro = new ResizeObserver(() => { r.setSize(host.clientWidth, host.clientHeight); cam.aspect = host.clientWidth / host.clientHeight; cam.updateProjectionMatrix(); }); st.ro.observe(host);
      loop();
    },
  };

  // ═════════════ ligação com o resto do app ═════════════
  App.MODULE_MAP['imob-3d'] = { label: 'Imobilizado 3D', perm: 'canViewReports', mod: () => M.render() };

  const imbNav = document.querySelector('#sidebar .nav-item[data-module="imobilizado"]');
  if (imbNav && !document.querySelector('#sidebar .nav-item[data-module="imob-3d"]')) {
    imbNav.insertAdjacentHTML('afterend', `<a href="#" class="nav-item flex items-center gap-2 px-3 py-2 text-sm text-brand-100 rounded-lg" data-module="imob-3d" data-perm="canViewReports" onclick="ModImob3D.open(null);return false;"><span>🧊</span><span>Imobilizado 3D</span></a>`);
  }

  // botão na tela Imobilizado
  const _imbRender = ModImobilizado.render.bind(ModImobilizado);
  ModImobilizado.render = async function () {
    await _imbRender();
    if (S.module !== 'imobilizado') return;
    const bar = document.querySelector('#main-content h1')?.parentElement?.parentElement?.querySelector('.flex.gap-2');
    if (bar && !bar.querySelector('[data-i3-btn]')) bar.insertAdjacentHTML('afterbegin', `<button data-i3-btn onclick="ModImob3D.open(document.getElementById('imb-store')?.value||null)" class="brand-btn border border-brand-800 text-brand-800 hover:bg-brand-50">🧊 Ver em 3D</button>`);
  };

  // fotos do bem no detalhe do Imobilizado
  const _imbDetail = ModImobilizado.openDetail.bind(ModImobilizado);
  ModImobilizado.openDetail = async function (id) {
    await _imbDetail(id);
    try {
      const { data: a } = await DB.getById('fixed_assets', id); if (!a) return;
      const ms = (await Data.media(a.store_id)).filter(m => m.asset_id === id && m.kind !== 'modelo3d');
      const body = document.getElementById('modal-body'); if (!body) return;
      const urls = await Data.urls(ms.slice(0, 8));
      body.insertAdjacentHTML('beforeend', `<div class="mt-4 border-t border-slate-100 pt-4"><div class="flex items-center justify-between mb-2"><p class="text-xs font-bold text-slate-500 uppercase tracking-wide">📷 Fotos e vídeos (${ms.length})</p><button onclick="UI.closeModal();ModImob3D.open('${esc(a.store_id)}','3d')" class="text-xs underline text-brand-800">abrir a loja em 3D</button></div>
        ${ms.length ? `<div class="grid grid-cols-4 gap-2">${ms.slice(0, 8).map(m => urls[m.id] ? (m.kind === 'video' ? `<video src="${esc(urls[m.id])}#t=0.5" preload="metadata" muted playsinline controls class="w-full aspect-video object-cover rounded"></video>` : `<a href="${esc(urls[m.id])}" target="_blank" rel="noopener"><img src="${esc(urls[m.id])}" class="w-full aspect-video object-cover rounded" alt=""></a>`) : '').join('')}</div>` : '<p class="text-xs text-slate-400">Nenhuma ainda. Em Imobilizado 3D → Fotos, ligue fotos a este bem.</p>'}</div>`);
    } catch (e) { /* sem tabelas ainda: detalhe continua normal */ }
  };

  window.ARF_IMOB3D = { version: VERSION };
})();
