# claude.md — ARF Gestão Contábil (estado do projeto)

Atualizado em 2026-12-18 · app **1.7.2** · cache do SW `arf-v1.7.2` · SQL único **`supabase/arf-1.7.sql`** (idempotente; substitui os antigos `hardening-arf-3…-6`, que se perderam) · Edge Function **`manage-user`** em `supabase/functions/manage-user/index.ts`.

## 2-Q. Rodada 1.7.2 (2026-12-18) — GitHub sincronizado e sistema montado sobre o app.js do repositório
**Situação encontrada:** o GitHub (Lakes-ro/Portal-contabil) tinha só a 1.2.4: sem `extras.js`, sem `supabase/`, e com `icons/` e `vendor/` dentro de `icons-vendor/` (404 no Supabase JS e nos ícones). O `app.js` 1.4.0 e os SQL `-2…-6` não estavam disponíveis.
**Solução:** o `app.js` 1.2.4 continua intocado. Novo **`compat.js`** (carregado entre `info.js` e `extras.js`) fornece o que o `extras.js` esperava do app.js 1.4.0: `PERMS`, `DEFAULT_ROLES`, `RBAC.roles/_apply/load` (papéis lidos da tabela `roles`, com papéis padrão de reserva), carregamento dos papéis **antes** do login (senão papéis novos viravam "caixa"), `ModPapeis` (matriz editável; admin/dev sempre tudo; `canManageUsers` travado), `Custom` + `ModPersonalizar` (nome, nome curto, subtítulo, logo, cor do menu, esconder botão demo, renomear/ocultar itens do menu; tabela `app_settings`, chave `ui`, lida até antes do login), itens `papeis` e `personalizacao` no `App.MODULE_MAP`, `App.refreshNav()`.
**Pastas corrigidas:** `icons/` e `vendor/` na raiz. `index.html`/`sw.js` 1.7.2 incluem `compat.js` (cache e network-first); faixa vermelha também avisa se `compat.js` falhar. `extras.js` só teve textos de aviso apontando para `arf-1.7.sql` e versão 1.7.2.
**SQL `arf-1.7.sql`:** `roles` (+ seed de 8 papéis, `roles_guard`), `app_settings`, `sectors`, `profiles.sector_id/extra_perms/email`, remove CHECK fixo de `profiles.role` (e trata ENUM), funções `my_role`, `is_active_user`, `is_admin` (admin|desenvolvedor), `has_perm` (papel OU extra, nunca `canManageUsers`), `can_crud_users`, `extra_perms_check`; guardas `profiles_arf_guard` (papel tem que existir; não-admin não muda papel/ativo/setor/e-mail/extras; INSERT zera extras), `nf_launch_guard`; colunas de conferência em `notes_fiscal`; RPCs `mark_note_launched(text,text,text)` e `update_note_origin(text,uuid,uuid,text)` (id comparado como texto); políticas **adicionais** (somam às existentes) para notas, perfis, lojas e contas.
**Testes:** navegador (Chrome headless, demo): 12 telas abrem sem erro; Papéis grava permissão; Personalização renomeia/oculta menu; modal novo de edição; lançamento rápido com setores; troca de perfis (compras, assistente, dev, caixa) mostra os menus certos. Modo real **simulado** (respostas falsas do Supabase): login como desenvolvedor → Papéis e Personalização editáveis; editar e-mail e redefinir senha chamam `manage-user` com os dados certos. SQL em pglite com esquema stub: 36/36 (idempotente, guardas, RLS, RPCs). `manage-user` passa no `deno check`. **Não testado:** banco real (esquema original desconhecido) e Edge Function publicada.

**Aplicado em produção (2026-12-18, via conector Supabase):** `arf-1.7.sql` (reescrito para o banco real, que já tinha `roles`, `app_settings`, `extra_perms`, `has_perm`, `profiles_guard` v4; faltavam setores, conferência e desenvolvedor=admin; corrigiu também `profiles_guard` que referenciava `sector_id` inexistente) e Edge Function `manage-user` v1 com verify_jwt desligado. Teste no banco (transação desfeita): admin cria setor e edita papel; `canManageUsers` bloqueado em papel comum; nota nova nasce `a_lancar`; RPC marca `lancada`; update direto bloqueado; caixa não confere, não cria setor, não se promove; contador confere. A função publicada ainda não foi chamada de ponta a ponta pelo app.

## Próximos passos (ordem)
1. Supabase → SQL Editor → colar e rodar `supabase/arf-1.7.sql` (pode rodar de novo). Conferir o resultado final (`papeis`, `admins_ativos`).
2. Supabase → Edge Functions → criar `manage-user` com o conteúdo de `supabase/functions/manage-user/index.ts`, **Verify JWT desligado**.
3. Mesclar o PR no GitHub → Vercel publica → Ctrl+F5 (ou botão da faixa vermelha, se aparecer).
4. Testar no real: login admin/dev → Papéis, Personalização, Setores → criar usuário → ✏️ e-mail → 🔑 senha → lançar nota → Conferência.
5. Opcional: marcar como lançadas as notas antigas (linha comentada no fim do SQL).

## 2-P. Rodada 1.7.1 (2026-12-14) — "não consigo mudar e-mail/senha nem clicar em Papéis/Personalização"
**Diagnóstico:** a captura do usuário mostra o modal ANTIGO do `app.js` ("Editar — Esther": Nome/Departamento/Papel). O modal novo (✏️, com E-mail e Setor) e o botão 🔑 (redefinir senha) estão em `extras.js`; portanto `extras.js` não estava rodando no dispositivo (arquivo não enviado ao GitHub, ou Service Worker/cache antigo). Sem ele, `ModPapeis._isAdmin`/`ModPersonalizar._isAdmin` só aceitam `role==='admin'`, então um usuário **desenvolvedor** vê as telas com campos desabilitados (não consegue clicar/editar). Em demo e com `extras.js` ativo, os dois itens do menu abrem e editam normalmente (testado com clique real).
**Correção:** `index.html` ganhou um aviso vermelho fixo se `extras.js` não carregar ou der erro, com botão "Limpar cache e recarregar" (apaga caches + desregistra SW). SW `arf-v1.7.1` força renovação do cache. Nenhuma lógica de negócio mudou.
**Para o usuário:** enviar `extras.js`, `index.html`, `sw.js` ao GitHub (mesma pasta de `app.js`), aguardar o deploy e Ctrl+F5. E-mail: ✏️ Editar (só modo real, via `manage-user`). Senha: 🔑 na linha do usuário. Exige `manage-user` publicado.
**Pendência:** se mesmo com o aviso ausente algo falhar, enviar o texto do erro do console (F12).

## 2-O. Rodada 1.7.0 (2026-11-29) — o desenvolvedor libera a criação de usuários a quem precisar
**Dois caminhos (admin/desenvolvedor concedem; ninguém concede a si mesmo):**
1. **Por papel:** Papéis e Permissões → marcar **Criar e gerir usuários** (`canCrudUsers`) no papel (Tesoureiro, Tesoureiro Assistente, Compras, qualquer personalizado). Já existia desde 1.5.0.
2. **Por pessoa (novo):** Usuários → botão **🔐** da linha → *Permissões extras* (além do papel). `canCrudUsers` aparece no topo; também dá para liberar conferência, setores, aprovação etc. Selo roxo “+N extra” na tabela. Permissões que o papel já dá aparecem marcadas e travadas (“já vem do papel”). Admin/desenvolvedor não têm 🔐 (já têm tudo).
**Limites mantidos:** quem recebe `canCrudUsers` cria/edita/desativa/redefine/exclui usuários, **nunca** contas ou papéis admin/desenvolvedor, e **não** concede permissões (🔐 só para admin/dev). `canManageUsers` (papéis/personalização) nunca é concedível.
**Arquivos:** `supabase/hardening-arf-6.sql` (novo; rodar após o -5): `profiles.extra_perms jsonb`, `has_perm()` = papel OU extra, `extra_perms_check()` (só chaves conhecidas, valores booleanos, sem `canManageUsers`), `profiles_guard` v4 (só admin/dev alteram extra_perms), trigger de INSERT que zera extra_perms embutido por não-admin. `manage-user.ts`: autoriza também por extra_perms, nova ação `set_perms` (só admin/dev), `create` agora só envia `sector_id` quando há setor (criar usuário funciona mesmo antes do -5). `extras.js` 1.7.0: `RBAC.can` considera `S.user.extra_perms`; modal 🔐; demo atualizado; passo do tutorial de Usuários cita o 🔐.
**Testes:** SQL em pglite com esquema stub (13/13): admin concede; crud-holder não concede a outro nem a si; chave inválida/valor não booleano/array rejeitados; INSERT embutido zerado; service_role concede; revogar funciona; script idempotente. UI (Playwright demo): 🔐 em 6 usuários, grant canCrudUsers a um Caixa → ele passa a ver Usuários, não vê 🔐 nem papéis admin/dev, `canManageUsers` continua falso. **Não testado:** Supabase real (RLS completo, Edge Function publicada).

## 2-N. Rodada 1.6.0 (2026-11-28) — tutorial de primeiro acesso + demo atualizada
**Tutorial (popups):** `Tour` em `extras.js`. Abre sozinho no primeiro acesso de cada **usuário em cada dispositivo** (chave localStorage `arf_tour_<versão>_<userId>`; no demo `arf_tour_<versão>_demo_<papel>`; `arf_device_first_seen` registra o 1º acesso do aparelho). Passos adaptados às permissões (`RBAC.can`): boas-vindas, período, ⚡ lançar nota (setor + solicitante), conferência (confere × só acompanha), Pix/aprovação, pendências, relatórios, setores, usuários, papéis/personalização, busca, instalação. Spotlight no item do menu, cartão ao lado (desktop) ou folha inferior (celular, abre o menu lateral), setas ←/→, Esc ou “Pular” também marcam como visto. Reabrir: botão **❓** no topo ou Configurações → 🎓 Tutorial (▶ Rever / Reiniciar neste dispositivo). Para reexibir a todos após novidades: aumentar `TOUR_VER`. Posicionamento por estilos inline (não depende do Tailwind CDN).
**Demo atualizada:** seed ampliado (idempotente, não sobrescreve dados do usuário, aplicado também a dados antigos do localStorage): perfis Compras (Paulo), Tesoureiro Assistente (Juliana) e Desenvolvedor; setores nos usuários; notas de exemplo em todos os estados de conferência (lançada, em análise, a lançar, devolvida com motivo) com setor/solicitante. **Seletor 🧪 Perfil** no topo (só no demo) troca entre os 8 perfis para ver menus/permissões de cada um; cada perfil recebe seu tutorial uma vez.
**Correção:** detecção de modal aberto usava `classList.contains('flex')` (o overlay já tem `flex` e `hidden` na marcação) → agora `!contains('hidden')`.
**Testes (Playwright, demo, app.js original + extras.js, desktop 1280 e celular 390):** tutorial abre no 1º acesso; 13 passos para admin, 7 para Compras (sem conferência/pix), 8 para Assistente (conferência sem botão Lançada); concluir grava a chave e não reabre após recarregar; troca de perfil atualiza menu e abre tutorial do perfil; seed de conferência presente; sem erros JS. Não testado: modo real com Supabase.
**Arquivos desta rodada:** `extras.js` (1.6.0), `sw.js` (`arf-v1.6.0`), `index.html` (v1.6.0 no login), `claude.md`. SQL e Edge Function inalterados (1.5.0).

## 2-M. Rodada 1.5.0 (2026-11-28) — lançamento rápido, conferência "Lançada", setores, usuários delegáveis
**Pedido:** lançar notas fácil escolhendo de quem/qual setor é a compra; admin e desenvolvedor criam usuários facilmente (CRUD liberável a outros pelo desenvolvedor); outro usuário confere e marca "Lançada"; tesoureiro assistente acompanha; tudo personalizável.

**Fluxo:** Compras lança a nota (⚡ Lançar nota → Setor + Solicitante) → status de conferência `a_lancar` → usuário com `canCheckNotes` marca ✔ Lançada / 🔍 Em análise / ↩ Devolver (motivo) → tesoureiro assistente (`canViewAllNotes`) acompanha em **Conferência** (KPIs, andamento por setor, filtros, CSV). A conferência é um trilho **independente** do status de pagamento (pendente→…→pago).

**Arquivos novos/alterados**
- `extras.js` (novo, carregado após app.js/info.js; **app.js não foi alterado**): sobrescreve `ModNotasFiscais.openNew` (formulário rápido com setor/solicitante, "Salvar e lançar outra", Ctrl+Enter), decora lista e detalhe das notas (setor, solicitante, selo de conferência, alterar origem), módulos `ModConferencia` e `ModSetores`, `ModUsuarios` reescrito (busca/filtros, criar com senha gerada, editar, 🔑 redefinir senha, ativar/desativar, excluir, setor), papel **Desenvolvedor** (= admin: `RBAC.can`, `_isAdmin` de Papéis/Personalização), novas permissões em `PERMS`, papéis padrão `desenvolvedor`, `compras`, `tesoureiro_assistente`, badge ✔ no menu, seed de setores no demo.
- `supabase/hardening-arf-5.sql`: `sectors`; `is_admin()`/`has_perm()` aceitam desenvolvedor; `can_crud_users()`; `roles_guard` v2; papéis novos; `profiles.sector_id` + `profiles_guard` v3 + `profiles_delete_guard`; `notes_fiscal` (`sector_id`, `requester_id`, `requester_name`, `launch_status`, `checked_by`, `checked_at`, `launch_note`) com trigger `nf_launch_guard` (só RPC altera conferência); RPCs `mark_note_launched` e `update_note_origin`; `nf_select` inclui `canCheckNotes`.
- `supabase/manage-user.ts` (Edge Function): ações create/update/set_active/reset_password/delete; autoriza admin/desenvolvedor ou `canCrudUsers`; quem não é admin/dev não toca nem atribui contas admin/dev; ninguém altera papel/desativa/exclui a si mesmo; protege o último admin/dev ativo; papéis válidos lidos de `roles` (dinâmicos); auditoria via triggers de `profiles` (senha nunca registrada).
- `index.html`: item **Conferência** (`data-perm-any`), item **Setores**, Usuários com `data-perm-any="canManageUsers,canCrudUsers"`, `<script src="extras.js">`, v1.5.0. `sw.js`: `arf-v1.5.0` + `extras.js` em cache/network-first.

**Novas permissões (aparecem na matriz de Papéis, o desenvolvedor liga/desliga por papel):** `canCheckNotes`, `canManageSectors`, `canCrudUsers`. `canManageUsers` continua só admin/desenvolvedor.

**Testes (Playwright headless, modo demo, app.js original + extras.js):** papéis/perms carregam; lançamento rápido grava setor+solicitante+`a_lancar`; chips na lista; Conferência lista e marca ✔ Lançada (KPI atualiza); bloco de origem no detalhe; Setores (5 seed); Usuários criar com papel compras+setor; assistente: vê (`canViewAllNotes`) mas não confere. Sem erros JS. **Não testado:** modo real com Supabase (depende de rodar `-5.sql` e publicar `manage-user`); `-5.sql` não foi rodado em pglite nesta rodada — rode em staging/SQL Editor e confira.

**Comportamento sem o SQL:** o app não quebra; setores aparecem vazios com aviso "Execute hardening-arf-5.sql"; conferência mostra aviso; lançar nota sem colunas novas exibe a mesma instrução.

## 2-L. Rodada 1.4.1 (2026-11-23)
`index.html`/`sw.js` alinhados ao app.js 1.4.0 (ids `brand-*`, `demo-btn`, menu Personalização); Modelos prontos na Personalização. Config do login vale para o modo real (`app_settings`, chave `ui`).

## 2-K/H/I. Rodadas anteriores
1.4.0 personalização total (`Custom`, `ModPersonalizar`, `-4.sql`) · 1.3.x papéis personalizáveis (`roles`, `ModPapeis`, `-3.sql`) · 1.2.4 auditoria completa (XSS, paginação 1000, integridade NF/Pix `-2.sql`, RBAC, SW network-first).

## 3. Arquivos
`index.html` · `app.js` · `info.js` · `extras.js` · `sw.js` · `manifest.json` · `vercel.json` · `icons/*` · `vendor/*` · `pendencias-*.html` · `supabase/schema.sql` · `hardening-arf.sql` … `-5.sql` · `create-user.ts` (legado) · `manage-user.ts` · `AUDITORIA.md` · `claude.md`

## 4. Pendências conhecidas
- Regras fiscais só no cliente (validar com contador). Tailwind Play CDN em produção (CSP só Report-Only).
- Demo: dados antigos do localStorage recebem automaticamente setores, perfis e campos de conferência (ensureDemo/applyDemoSeed, sem sobrescrever edições).
- `app.js` mantém textos "v1.4.0" (Sobre/log); `extras.js` expõe `ARF_EXTRAS.version`. Unificar na próxima mudança de app.js.
- Excluir usuário com notas/pendências vinculadas é bloqueado por FK → usar desativar.
- Personalização renomeia/oculta/recolore; construtor de módulos/campos personalizados = próxima rodada.
- ≥2 admins/desenvolvedores ativos recomendado; leaked-password protection (plano Pro).

## 5. (histórico 1.7.1 — substituído pelos próximos passos da rodada 2-Q)
1. **Supabase → SQL Editor:** `hardening-arf-2.sql` → `-3.sql` → `-4.sql` → `-5.sql` → `-6.sql`.
2. **Supabase → Edge Functions:** publicar `manage-user.ts` como função `manage-user` (`--no-verify-jwt`). (Opcional: `ALLOWED_ORIGINS=https://lojacont.vercel.app` nos secrets.)
3. **GitHub (site) → Upload files:** `index.html`, `sw.js`, `extras.js` (novo, 1.6.0), `app.js`/`info.js` (inalterados se já publicados), `supabase/hardening-arf-5.sql`, `supabase/manage-user.ts`, `claude.md`; Commit.
4. Ctrl+F5 (primeiro acesso mostra o tutorial). Testar no modo demo o seletor 🧪 Perfil; depois no real: login admin → Setores → Usuários (criar usuário "Compras", copiar senha) → Papéis (dar `canCheckNotes` a um papel; criar papel/liberar `canCrudUsers` a quem precisar) → entrar como Compras → ⚡ Lançar nota → entrar como conferente → Conferência → ✔ Lançada → entrar como Tesoureiro Assistente e acompanhar.
5. CSP: trocar Report-Only por enforce após console limpo. Auth: desligar sign-ups; Site URL = lojacont.vercel.app.
6. Próxima rodada sugerida: notificação ao solicitante quando a nota for devolvida; construtor de módulos/campos; alíquotas editáveis.
