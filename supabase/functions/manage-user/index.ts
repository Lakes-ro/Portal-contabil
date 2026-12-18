// ARF · Edge Function "manage-user" (substitui create-user) · app 1.7.2
// Publicar: Supabase → Edge Functions → Deploy new function → nome "manage-user" → colar este arquivo
//   e DESLIGAR "Verify JWT" (a autorização é feita aqui dentro). Ou pela CLI:
//   supabase functions deploy manage-user --project-ref wssgkqonuxgupxuyxtyv --no-verify-jwt
// Ações: create | update | set_perms | set_active | reset_password | delete
// Quem pode: administrador/desenvolvedor ativos, ou quem tem canCrudUsers (pelo papel ou por extra_perms).
// Limites para quem NÃO é admin/dev: não toca contas admin/desenvolvedor, não atribui esses papéis,
// não concede permissões (set_perms). Ninguém altera o próprio papel, se desativa ou se exclui.
// O último administrador/desenvolvedor ativo é protegido. Senhas nunca são registradas.
// Secret opcional ALLOWED_ORIGINS="https://lojacont.vercel.app,https://outro.app" (padrão: *.vercel.app e localhost).
import { createClient } from 'jsr:@supabase/supabase-js@2';

const PRIV = ['admin', 'desenvolvedor'];
const PERM_KEYS = ['canCreateNote', 'canApprove', 'canViewAllNotes', 'canManageBanks', 'canManageStores', 'canViewReports',
  'canSendPend', 'canManageAssets', 'canUseCnpj', 'canDelete', 'canCheckNotes', 'canManageSectors', 'canCrudUsers'];

const allowedOrigin = (o: string) => {
  const list = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (list.length) return list.includes(o);
  return /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
};
const corsFor = (req: Request) => {
  const o = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': allowedOrigin(o) ? o : 'https://lojacont.vercel.app',
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
  };
};

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const deny = (msg: string) => { throw new HttpError(403, msg); };
const bad = (msg: string) => { throw new HttpError(400, msg); };

Deno.serve(async (req) => {
  const cors = corsFor(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método não permitido' }, 405);

  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const auth = req.headers.get('Authorization');
    if (!auth) return json({ error: 'Não autenticado' }, 401);
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: u, error: ue } = await caller.auth.getUser();
    if (ue || !u?.user) return json({ error: 'Sessão inválida' }, 401);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

    // ── quem está chamando ──
    const { data: me } = await admin.from('profiles').select('id,role,is_active,extra_perms').eq('id', u.user.id).maybeSingle();
    if (!me || me.is_active === false) deny('Usuário sem perfil ativo.');
    const { data: roleRows } = await admin.from('roles').select('key,permissions');
    const roles = new Map<string, Record<string, boolean>>((roleRows ?? []).map((r: any) => [r.key, r.permissions ?? {}]));
    const actorPriv = PRIV.includes(me!.role);
    const canCrud = actorPriv || roles.get(me!.role)?.canCrudUsers === true || me!.extra_perms?.canCrudUsers === true;
    if (!canCrud) deny('Sem permissão para gerenciar usuários.');

    let b: any;
    try { b = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }
    const action = String(b.action ?? '');
    const id = b.id ? String(b.id) : '';

    const audit = async (act: string, row_id: string, new_data: Record<string, unknown>) => {
      const { error } = await admin.from('audit_log').insert({ actor: me!.id, table_name: 'profiles', row_id, action: act, new_data });
      if (error) console.error('[manage-user] audit_log:', error.message);   // não derruba a operação
    };
    const target = async () => {
      if (!id) bad('Usuário não informado.');
      const { data } = await admin.from('profiles').select('id,role,is_active,email,full_name').eq('id', id).maybeSingle();
      if (!data) throw new HttpError(404, 'Usuário não encontrado.');
      if (!actorPriv && PRIV.includes(data.role)) deny('Somente administrador/desenvolvedor gerencia esta conta.');
      return data;
    };
    const checkRole = (role: string) => {
      if (!roles.has(role)) bad('Papel inválido.');
      if (!actorPriv && PRIV.includes(role)) deny('Somente administrador/desenvolvedor atribui este papel.');
    };
    // impede ficar sem nenhum administrador/desenvolvedor ativo
    const guardLastPriv = async (t: { id: string; role: string; is_active: boolean }) => {
      if (!PRIV.includes(t.role) || t.is_active === false) return;
      const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true })
        .in('role', PRIV).neq('is_active', false).neq('id', t.id);
      if (!count) bad('Este é o último administrador/desenvolvedor ativo.');
    };
    const sectorOrNull = (v: unknown) => (v ? String(v) : null);
    const email = (v: unknown) => {
      const e = String(v ?? '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) bad('E-mail inválido.');
      return e;
    };
    const password = (v: unknown) => {
      const p = String(v ?? '');
      if (p.length < 8) bad('A senha deve ter ao menos 8 caracteres.');
      return p;
    };

    switch (action) {
      case 'create': {
        const em = email(b.email), pw = password(b.password);
        const full_name = String(b.full_name ?? '').trim();
        if (full_name.length < 2) bad('Nome obrigatório.');
        const role = String(b.role ?? 'caixa'); checkRole(role);
        const { data, error } = await admin.auth.admin.createUser({ email: em, password: pw, email_confirm: true, user_metadata: { full_name } });
        if (error) bad(error.message);
        const row: Record<string, unknown> = { id: data.user!.id, full_name, email: em, role, department: b.department ? String(b.department).trim() : null, is_active: true };
        if (b.sector_id) row.sector_id = String(b.sector_id);
        const { error: pe } = await admin.from('profiles').upsert(row);
        if (pe) { await admin.auth.admin.deleteUser(data.user!.id); bad(pe.message); }
        await audit('CREATE_USER', data.user!.id, { email: em, role });
        return json({ id: data.user!.id });
      }
      case 'update': {
        const t = await target();
        const f: Record<string, unknown> = {};
        if (b.full_name !== undefined) { const n = String(b.full_name).trim(); if (n.length < 2) bad('Informe o nome.'); f.full_name = n; }
        if (b.department !== undefined) f.department = b.department ? String(b.department).trim() : null;
        if (b.sector_id !== undefined) f.sector_id = sectorOrNull(b.sector_id);
        if (b.role !== undefined && b.role !== t.role) {
          if (id === me!.id) deny('Você não pode alterar o próprio papel.');
          checkRole(String(b.role));
          if (!PRIV.includes(String(b.role))) await guardLastPriv(t);
          f.role = String(b.role);
        }
        if (b.email !== undefined && String(b.email).toLowerCase() !== String(t.email ?? '').toLowerCase()) {
          const em = email(b.email);
          const { error } = await admin.auth.admin.updateUserById(id, { email: em, email_confirm: true });
          if (error) bad(/already/i.test(error.message) ? 'Este e-mail já está em uso.' : error.message);
          f.email = em;
        }
        if (Object.keys(f).length) {
          const { error } = await admin.from('profiles').update(f).eq('id', id);
          if (error) bad(error.message);
        }
        await audit('UPDATE_USER', id, { ...f });
        return json({ ok: true });
      }
      case 'set_perms': {
        if (!actorPriv) deny('Somente administrador/desenvolvedor concede permissões.');
        const t = await target();
        if (id === me!.id) deny('Você não pode alterar as próprias permissões.');
        if (PRIV.includes(t.role)) bad('Administrador/Desenvolvedor já tem todas as permissões.');
        const ep: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(b.extra_perms ?? {})) {
          if (!PERM_KEYS.includes(k) || typeof v !== 'boolean') bad('Permissão inválida: ' + k);
          if (v) ep[k] = true;
        }
        const { error } = await admin.from('profiles').update({ extra_perms: ep }).eq('id', id);
        if (error) bad(error.message);
        await audit('SET_PERMS', id, { extra_perms: ep });
        return json({ ok: true });
      }
      case 'set_active': {
        const t = await target();
        if (id === me!.id) deny('Você não pode desativar a si mesmo.');
        const on = b.is_active === true;
        if (!on) await guardLastPriv(t);
        const { error } = await admin.from('profiles').update({ is_active: on }).eq('id', id);
        if (error) bad(error.message);
        // desativado: derruba as sessões abertas (banimento longo); reativado: libera
        await admin.auth.admin.updateUserById(id, { ban_duration: on ? 'none' : '876000h' });
        await audit(on ? 'ACTIVATE_USER' : 'DEACTIVATE_USER', id, {});
        return json({ ok: true });
      }
      case 'reset_password': {
        await target();
        const pw = password(b.password);
        const { error } = await admin.auth.admin.updateUserById(id, { password: pw });
        if (error) bad(error.message);
        await audit('RESET_PASSWORD', id, {});   // a senha nunca é registrada
        return json({ ok: true });
      }
      case 'delete': {
        const t = await target();
        if (id === me!.id) deny('Você não pode excluir a própria conta.');
        await guardLastPriv(t);
        const { error: pe } = await admin.from('profiles').delete().eq('id', id);
        if (pe) bad(/foreign key|23503/i.test(pe.message + (pe as any).code) ? 'Usuário tem notas ou pendências vinculadas. Desative em vez de excluir.' : pe.message);
        const { error } = await admin.auth.admin.deleteUser(id);
        if (error) console.error('[manage-user] deleteUser:', error.message);
        await audit('DELETE_USER', id, { email: t.email });
        return json({ ok: true });
      }
      default:
        bad('Ação inválida.');
    }
    return json({ error: 'Ação inválida.' }, 400);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error('[manage-user]', e);
    return json({ error: 'Erro interno: ' + (e as Error).message }, 500);
  }
});
