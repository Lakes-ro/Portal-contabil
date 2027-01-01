# claude.md — ARF Gestão Contábil (estado do projeto)

Atualizado em 2027-01-01 · app **1.16.0** · cache do SW `arf-v1.16.0` · SQL único **`supabase/arf-1.7.sql`** (idempotente; substitui os antigos `hardening-arf-3…-6`, que se perderam) · Edge Function **`manage-user`** em `supabase/functions/manage-user/index.ts`.

## Rodada 1.16.0 (2027-01-01) — cópia de segurança
**Pedido (Gama):** um botão que baixa todos os dados do banco num arquivo só, para guardar fora do sistema. Só baixa: **não criar botão de restaurar.**
- **`copia.js`** (novo): cartão em Configurações, só para Administrador e Desenvolvedor, fora do demo. Pede a senha, baixa `copia-ARF-AAAA-MM-DD-HHMM.json` e mostra os totais. No iPhone aparece "Salvar arquivo".
- **Quem decide é o banco:** `copia_seguranca()` exige perfil ativo admin/desenvolvedor e login com senha há no máximo 5 minutos (`amr` do token). A tela faz um login separado, só em memória, sem mexer na sessão aberta.
- **SQL `supabase/arf-1.16-copia.sql`** (idempotente): sem ele o botão avisa que falta rodar o arquivo.
- **Tabela nova entra sozinha na cópia. Se guardar senha, token ou chave, incluir em `colunas_secretas` ou `tabelas_secretas`** dessa função.
- **Fica de fora:** segredos, `auth.users` e os arquivos do Storage (só os endereços vão).
- **Recuperar:** `supabase/manutencao/recuperar-copia.sql`, sempre com o "sim" do Gama.
- **Limite:** uma chamada só. Se o banco crescer e der tempo esgotado (erro 57014), passar a baixar por tabela.

## Rodada 1.15.0 (2026-12-30) — áreas separadas e telas por cargo
**Pedido (Gama):** a parte contábil das lojas estava misturada com a de notas; separar os setores, ou pelo menos a visualização. Gerente e subgerente veem somente as lojas marcadas no cadastro do usuário.
- **`areas.js`** (novo, carregado por último): grupos `notas` (Notas, Conferência, Pix, Contas, Setores) e `lojas` (Lojas, Mapa, Balancete, Rel. de Lojas, Imobilizado, 3D, Tabelas RPA). Início e Pendências ficam fora dos grupos. `Areas.can(tela)` = permissão do papel **e** tela marcada para o cargo. **Tela nova no menu: incluir em `GROUPS`.**
- **Quadro "Telas por cargo"** em Papéis e Permissões. Grava em `Custom.cfg.screens` (`app_settings`, chave `ui`), sem SQL: `roles_guard` recusa chaves de permissão desconhecidas. `ModPersonalizar.save/reset` preservam a chave.
- **Padrão:** compras e caixa só a área de notas; DP só a contábil; tesouraria e contabilidade as duas; gerente e subgerente só Lojas (as marcadas) e Pendências.
- **Também respeitam a área:** Início, busca, sino, selos do menu e detalhe da loja (notas e contas bancárias só para quem tem a área de notas).
- **Cargo novo `subgerente`** (igual ao gerente): **`supabase/arf-1.13-subgerente.sql`** (idempotente). Sem ele, criar usuário com esse cargo dá "Papel inválido"; o resto funciona.
- **Limite:** o quadro organiza a visualização. A proteção dos dados continua nas permissões e no RLS.
- **Testes:** Playwright no demo com 10 cargos e SQL em pglite. **Não testado:** banco real.

## Rodada 1.14.0 (2026-12-28) — lançamento curto para compras
**Pedido (Gama):** quem lança, do setor de compras, só tira a foto, informa o setor e a data de emissão, "e pronto".
- **Quem vê a tela curta** (`X.shortLaunch`): quem lança mas não confere nem aprova (Compras e Caixa). Os demais seguem com o formulário completo.
- **Automático:** solicitante = quem lançou; competência = mês da emissão; loja só se o usuário estiver ligado a uma única loja.
- **Nota incompleta** (`X.incomplete`): sem emitente, valor ou loja. `DB.get/getById` devolvem `incompleta: true` e o nome "Nota a completar". No banco os campos ficam nulos.
- **Completar** (`NotaFix.open(id, true)`): na Conferência, olhando a foto, com "Salvar e marcar Lançada". Aprovar ou marcar como Lançada abre essa janela se faltar dado. Escolha de Claude, ainda não confirmada pelo Gama.
- **Devolvida:** quem lançou corrige os mesmos três campos (`fix_quick_note`).
- **Correção junto:** a foto de um lançamento cancelado ia para a nota seguinte.
- **SQL `supabase/arf-1.14-nota-rapida.sql`** (idempotente): **aplicar antes de publicar**; sem ele compras não consegue lançar.
- **Testes:** Playwright no demo (computador e celular) e SQL em pglite com esquema simulado. **Não testado:** banco real.

## Rodada 1.12.3 (2026-12-28) — criar categoria ao lançar nota
**Pedido (Gama):** o usuário de compras poder criar categorias para lançar.
- **Categoria = setor** (`sectors`). O campo "Setor / categoria da compra" tem a opção "➕ Criar nova categoria"; ela é gravada junto com a nota (`X.sectorFields`, `X.sectorErr`, `X.resolveSector`, em `extras.js`). Também em "Alterar origem".
- **Quem cria:** todo papel com "Lançar notas fiscais". Editar, desativar e excluir continuam só com "Gerir setores". Nome repetido reaproveita a categoria existente.
- **SQL `supabase/arf-1.12.3-categorias.sql`:** troca só a política `sectors_insert`. Sem ele, quem não gere setores recebe um aviso ao criar.

## Rodada 1.12.1 (2026-12-28) — janela não fecha ao selecionar texto
**Pedido (Gama):** ao selecionar o texto de um campo e soltar o mouse fora, a janela fechava e a edição se perdia.
- **Causa:** o navegador gera um `click` no fundo quando o botão é apertado dentro da janela e solto fora.
- **Correção** (`UI.trackPress` e `UI.closeModalOnBackdrop`, em `app.js`): o fundo só fecha se o clique começou e terminou nele. Vale para toda janela aberta por `UI.openModal`. A busca do topo também não some mais nesse caso.
- Clique simples no fundo, ✕, Cancelar e Esc continuam fechando.

## 2-AA. Rodada 1.11.0 (2026-12-28) — campos do cadastro de loja personalizáveis
**Pedido (Gama):** deixar o cadastro de loja personalizável; a maioria dos campos ficou desnecessária.
- **`StoreFields`** (`app.js`): mostrar ou ocultar, tornar obrigatório e renomear cada campo. Abre em ⚙️ Campos (tela Lojas, janela Nova/Editar Loja e Personalização). Só admin/desenvolvedor.
- **Gravação:** `Custom.cfg.storeFields` (`app_settings`, chave `ui`). Sem SQL novo. `ModPersonalizar.save/reset` preservam essa chave.
- **Padrão:** visíveis Nome (sempre), CNPJ, Gasto (só ao editar), Status e Observações. Ocultos: Código, Tipo, Orçamento, Início e Término.
- **Oculto não apaga:** ao editar, o campo oculto não vai no update. Loja nova grava Tipo `Livre`, Status `ativo` e Orçamento 0. Orçamento deixou de ser obrigatório.
- **Telas que seguem a configuração:** cartões e detalhe de Lojas, Balancete, busca e Mapa das Lojas.
- **Gasto editável** (Gama, 2026-12-28: "Não consigo mudar o quanto foi gasto"): no modo real o campo vinha bloqueado (`disabled`) de propósito. Agora aceita valor manual ao editar a loja; só é gravado se foi alterado, e o app avisa se o banco devolver outro valor. **A verificar:** se há trigger no banco que recalcula `projects.spent` ao pagar nota, o valor manual pode ser trocado.
- **Não testado:** gravação no banco real.


## Rodada 1.12.0 (2026-12-28) — relatório de pendências igual ao do sistema antigo
**Pedido (Gama):** relatório e PDF **iguais** aos do `pendencias-contabeis.html`, nítidos e de preferência escuros. Só `pendencias.js` (`PendDoc` monta o documento, `PendRel` é a janela); sem SQL. Uma versão "Para o gerente", com outro formato, foi feita e descartada: ele quer só o modelo do arquivo.
- **Documento:** CSS e estrutura copiados do arquivo antigo; não mudar o visual sem ele pedir. Fundo escuro por padrão (claro é opção). Configuração salva em `arf_pend_rel` com `v: 2`; o fundo salvo antes disso é ignorado.
- **1.12.2 (Gama):** a palavra "Acumulada" virou "Antiga" no relatório e na tela (pendência aberta em mês anterior e ainda sem solução). No código o filtro continua `acumuladas`. "Depreciação acumulada" do Imobilizado não mudou.
- **Só o que foi acrescentado:** nome da loja (no cabeçalho, se filtrada; senão em cada item; no lugar do departamento, quando ele está vazio), "itens" em vez de "items", mensagens com autor e data, e grupo com mais de 8 itens pode continuar na folha seguinte.
- **PDF:** `@page margin 0` + tabela com `thead/tfoot` repetindo a margem em cada folha. O nome do arquivo vem do `<title>`.
- **Janela:** prévia ao vivo em iframe com sandbox, seleção por item e por grupo, setas de mês.
- **Testes (Playwright, demo):** mesmos dados no arquivo antigo e aqui, PDFs escuro e claro comparados pixel a pixel (só muda "itens"); 49 itens, várias imagens, HTML malicioso, 390 px, gerente só com a própria loja. **Não testado:** Safari/iPhone e imagens do bucket real.

## Rodada 1.10.3 (2026-12-28) — Mapa das Lojas animado
Só `mapa.js` (e versão em `sw.js`/`index.html`). Entrada: contorno do estado se desenha, municípios aparecem, marcadores caem em sequência com quique e pulso contínuo; cartões e painel sobem em sequência. Passar o mouse: marcador sobe/cresce com sombra, município e cartão da cidade acendem juntos (nos dois sentidos), balão escuro com as unidades segue o mouse. Clique (marcador, município ou cartão): zoom animado do viewBox na cidade, marcadores com contra-escala, quadro de detalhe e textos de referência somem, botão "⤢ Ver o estado inteiro". Respeita "reduzir movimento". O SVG não mudou (pinos reestruturados em tempo de execução: pin-inner > pin-pulse + pin-drop > pin-body + pin-label).

## 2-Y. Rodada 1.10.2 (2026-12-22) — abertura sem piscar o login
**Pedido (Gama):** quem já está logado nunca pode ver o login ao abrir ou atualizar; falha de conexão não pode pedir senha nem apagar a sessão.
- **Telas:** `#boot-screen` ("Carregando..." e aviso com "Tentar de novo") está no HTML inicial, com estilo próprio, antes de qualquer script externo. `#login-page` nasce oculto. Quem troca de tela é só `Screen.show('loading'|'error'|'login'|'app')`, em `app.js`.
- **Decisão:** `Auth.restore()` usa só o resultado de `Auth.checkSession()`: sessão, `null` (login) ou `'conn'` (aviso). Sem sessão mas com a chave ainda guardada = o servidor não respondeu → aviso. O texto "A conexão está lenta" (12 s, CSS) é só ajuda, não troca de tela.
- **Painel:** montado por baixo da abertura e mostrado pronto. `Auth._run` descarta aberturas antigas (saiu ou trocou de usuário no meio).
- **Buscas:** perfil, papéis, personalização e lojas do usuário em paralelo. Nova busca necessária antes do painel: `Auth.preload.push(fn)`; lance erro se `isConnError(e)`. Favoritos e selos do menu vêm depois da primeira tela.
- **Scripts:** Tailwind (`arfStyles`), fonte e QR Code não bloqueiam mais a primeira pintura.
- **Sair sem internet** agora apaga a sessão do aparelho.
- **Testes:** Supabase simulado; Chromium em 4 tamanhos e WebKitGTK (motor do Safari). **Não testado:** Safari e aparelhos reais, conta real.

## 2-X. Rodada 1.10.1 (2026-12-21) — pendência por loja, novos papéis e lojas isoladas
**Pedido (Gama):** contabilidade direciona a pendência a uma loja; o gerente da loja vê, comenta ou marca como resolvida; o gerente também abre pendência; "as lojas não se veem, nenhuma informação".
- **Papéis novos:** `gerente` (Gerente de Loja), `controller`, `gerente_contabilidade` (mesmas permissões do contador). Definidos no cadastro do usuário.
- **Usuário ligado à loja** (`UserStores` em `pendencias.js`, tabela `profile_stores`): obrigatório para gerente, opcional para os demais fora da contabilidade. Quem está ligado a uma loja só vê os dados dela, em todo o sistema; Mapa das Lojas some para ele.
- **Destino da pendência** (`internal_pendencies.target`): `loja`, `contabilidade` ou `pessoal`. Gerente só envia à contabilidade, pela própria loja. Contador, controller, gerente da contabilidade e admin veem todas, menos as pessoais dos outros.
- **SQL `supabase/arf-1.10.1-pend-lojas.sql`** (idempotente, em transação; **aplicar antes de publicar**): políticas RESTRICTIVE `loja_*` nas tabelas e no storage, trigger `nf_store_guard_trg` (as RPCs de nota ignoram RLS), `pend_guard` reescrito (quem abriu edita os dados; quem recebe só marca resolvida ou reabre) e remoção de `arf_profiles_sel`, que mostrava nomes e e-mails a qualquer logado.
- **Atenção:** não dar "Criar usuários" a quem é ligado a uma loja: a Edge Function `manage-user` usa service_role e não limita por loja.
- **Testes:** SQL em pglite; Playwright no modo demo (perfis Renata Dias = Loja Norte, Tiago Rocha = Loja Sul). **Não testado:** gerente real no banco de produção.

## 2-W. Rodada 1.10.0 (2026-12-21) — pendências completas
**Pedido:** levar para a tela Pendências as funções do arquivo `pendencias-contabeis.html` (valor etc.), com imagem e zoom.
- **`pendencias.js`** (novo, carregado por último; estende `ModPendencias`, app.js intocado): valor (aceita soma, ex. `1.200 + 350,50`, no lugar da calculadora), conta, subconta, departamento, área, previsão e mês de encerramento; editar e excluir (quem abriu ou admin/dev); "Eu mesmo (só acompanhar)" como destinatário; rascunho automático no aparelho.
- **Imagens/arquivos** (`PendAnexos`): câmera, seletor, Ctrl+V, arrastar; até 20 por mensagem, 20 MB cada. `pendency_messages.attachments` guarda `{path,name,type,size}`; arquivo no bucket privado `pendencias`, em `<pendência>/<usuário>/<arquivo>`. **Zoom** (`PendZoom`): roda, pinça, arrastar, duplo clique, 1:1, setas, baixar.
- **Lista:** visão do mês, do mês, acumuladas, encerradas, histórico; busca, ordenação, totais. Pendência aberta continua aparecendo nos meses seguintes.
- **Relatório** (`PendRel`), nomes de contas/departamentos (`pendency_codes`), anotações pessoais do mês (`period_notes`), backup e importação do .json do sistema antigo (`import_ref` evita repetir).
- **Fora:** cadastro de funcionários do arquivo antigo (não tem ligação com pendências).
- **SQL `supabase/arf-1.10-pendencias.sql`** (idempotente), aplicado em 2026-12-21. Sem ele a tela abre, avisa, e só os campos antigos são salvos.
- **Testes:** Playwright no modo demo e com Supabase simulado; SQL em pglite com as colunas, políticas e trigger do banco real (conferidos em 2026-12-21).

## 2-V. Rodada 1.9.1 (2026-12-21) — correções da auditoria de uso
- **Conferência:** notas a lançar, em análise e devolvidas aparecem sempre, de qualquer competência; o período só filtra as lançadas (caixa "Lançadas de todos os meses").
- **Corrigir e reenviar** (`NotaFix` em `extras.js`): quem lançou corrige emitente, CPF/CNPJ, valor, nº, loja, descrição, competência, emissão e foto de nota pendente (a lançar ou devolvida); volta para "a lançar". Botão no detalhe e lista de devolvidas com motivo no Início. Real: RPC `resubmit_note(text, jsonb)`.
- **Anexar foto depois:** botão no detalhe ("📷 Anexar foto"), na Conferência (📷+) e no KPI "Sem foto" do Início. Quem lançou (antes de lançada) ou quem confere/aprova. Real: RPC `set_note_photo(text, text)`.
- **Lançar nota:** solicitante já vem com o próprio usuário; campo **Descrição** visível (textarea, `service_description`), mostrado também na Conferência.
- **SQL `supabase/arf-1.9.1.sql`** (idempotente): as 2 funções, política `notas_obj_select_autor` (autor vê a foto anexada por outro), lojas com acento (Macaé, Niterói, Campos Centro/Escola) e "Loja Itaboraí" encerrada (duplicata, sem notas). Testado em pglite com esquema stub.
- **Testes (Playwright, demo, 390 px):** lançar com descrição e solicitante padrão, Conferência mostra nota de outro mês, devolver, corrigir e reenviar com foto, anexar foto pelo KPI; sem erros JS.

## 2-U. Rodada 1.9.0 (2026-12-20) — limpeza para o lançamento + foto da nota
Fluxo real (Gama): **uma pessoa fotografa e lança a nota → outra recebe e lança no sistema contábil externo (Conferência) → uma terceira fiscaliza.** O app só centraliza.
- **Retenções desligadas:** `FiscalEngine.calculate` devolve tudo zerado e `renderBreakdown` mostra só "Valor da nota"; `DB.computeNote` → `net_amount = gross_amount`. Saíram as colunas/KPIs Retido/Líquido/Regime das Notas, do Balancete e da Conferência; o formulário rápido não pede mais regime (grava `pessoa_fisica` p/ CPF, `simples` p/ CNPJ só por compatibilidade). `TAX_RULES`/`IRRF_TABLE` ficaram no app.js sem uso. Tabelas RPA (Info) mantidas.
- **Dashboard → "Início"** (`ModDashboard.render` substituído em `extras.js`): botão 📷 Lançar nota, aviso de devolvidas, KPIs A lançar / Em análise / Lançadas no mês / Devolvidas, total do mês, notas sem foto, últimas notas (com 📷 e status de conferência) e pendências abertas. Quem não tem `canViewAllNotes/canCheckNotes/canApprove` vê só as próprias notas. Saíram Lojas Ativas, Total Retenções, A pagar líquido e Pago conciliado.
- **Foto da nota** (`NotaFoto` em `extras.js`): "📷 Tirar foto" (câmera) ou "📁 Escolher arquivo" (imagem/PDF) no topo do Lançar nota; foto reduzida a 1800 px JPEG 82%. Modo real: bucket privado **`notas`**, caminho `<uid>/<aaaa-mm>/<uuid>.<ext>` gravado em `notes_fiscal.fiscal_note_url` (coluna já existia); URL assinada de 1 h. Demo: data URL (1000 px). Detalhe da nota mostra a foto no topo; Conferência tem botão 📷 ou "sem foto". A foto é opcional.
- **SQL `supabase/arf-1.9.sql`** (idempotente): bucket `notas` (20 MB, imagens/PDF) + políticas de storage (ver: canViewAllNotes/canCheckNotes/canApprove, quem enviou ou solicitante; enviar: canCreateNote na própria pasta; apagar: autor ou admin) + apaga as **3 pendências de teste** de out/2026 (por id).
- **Testes (Playwright, demo, 390 px e 1280 px):** lançar nota com foto, valor sem retenção, Início, detalhe com foto, Conferência, Notas, Balancete, Pix; sem erros JS. **Não testado:** modo real (bucket `notas`) e câmera de celular de verdade.

## 2-T. Rodada 1.8.0 (2026-12-19) — Imobilizado 3D (vistoria das lojas)
Novo **`imob3d.js`** (depois do `mapa.js`; `app.js` intocado) cria a tela **🧊 Imobilizado 3D** (menu, abaixo de Imobilizado; botão "🧊 Ver em 3D" na tela Imobilizado). Ver = `canViewReports`; editar = `canManageAssets`.
- **Lista de lojas:** fotos, vídeos, bens, valor contábil e se já tem planta.
- **📷 Fotos e vídeos:** "Tirar foto" / "Filmar" (`<input capture="environment">`, abre a câmera do celular) e "Enviar arquivos" (foto, vídeo, .glb/.gltf/.obj/.ply). Cada arquivo tem tipo (parede, equipamento, geral, fachada, piso/teto), parede da planta, bem do imobilizado e legenda. Fotos são reduzidas a 2560 px (JPEG 85%). No vídeo, **📸 Usar este quadro** vira foto ligada à mesma parede (e já aplica na parede se ela não tinha foto). Detalhe do bem (Imobilizado) mostra as fotos ligadas a ele.
- **📐 Planta:** editor em canvas (metros, grade 0,5 m, ímã nos cantos, zoom/pinça). Ferramentas Parede (clique ponto a ponto; fecha o cômodo sozinho), Equipamento, Apagar; sala retangular rápida; exemplo de loja; pé-direito. Equipamento: nome, bem ligado (mostra valor contábil), medidas, giro, cor, foto da frente. Parede: comprimento editável e foto. Salva sozinho (700 ms).
- **🧊 3D:** three.js r187 em **`vendor/three-arf.min.js`** (bundle IIFE com OrbitControls, GLTFLoader, PLYLoader, OBJLoader → `window.ARF3D`; baixado só ao abrir o 3D). Paredes com a foto na face de dentro, equipamentos com foto na frente e etiqueta; paredes da frente ficam transparentes ("casa de bonecas"). Vistas: 3D, Planta (ortográfica de cima), Aramado (CAD, fundo escuro), Andar (1,6 m, WASD/setas ou botões na tela). Clique no equipamento = custo, depreciação e valor contábil do bem. 📸 Imagem baixa PNG; ⛶ tela cheia.
- **🛰️ Modelo escaneado:** abre GLB/GLTF/OBJ/PLY feitos por apps de fotogrametria/LiDAR (Scaniverse, Polycam) a partir do vídeo. Gaussian splat não suportado.
- **Banco:** `supabase/arf-1.8-imob3d.sql` (idempotente): `store_layouts` (planta jsonb por loja), `asset_media`, bucket privado `imobilizado` (50 MB/arquivo, URLs assinadas de 1 h), RLS e políticas de storage por `has_perm`. Sem o SQL a tela avisa e não quebra. **Demo:** arquivos no IndexedDB (`arf_imob3d`), dados no localStorage.
- `vercel.json`: `camera=(self)`, CSP report-only com `media-src`/`img-src` do Supabase e `blob:`. SW `arf-v1.8.0` com `imob3d.js`.
- **Testes (Playwright, demo, Tailwind compilado localmente):** menu, lista, planta (exemplo, desenhar parede, selecionar e ligar bem, autosave), envio de foto, vídeo webm → "Usar este quadro" (foto criada e aplicada à parede), 3D (4 vistas, andar, clique mostra valor contábil), modelo OBJ, botão na tela Imobilizado, fotos no detalhe do bem, celular 390 px; sem erros JS. **Não testado:** modo real (Supabase Storage) e câmera de celular de verdade.

## 2-S. Rodada 1.7.4 (2026-12-19) — lojas Aporte Store com local real
As 6 lojas são **Aporte Store** (rede da ARF) nos Colégios Adventistas: Campos (Colégio Prof. Enoch Cardinot, R. Dr. Beda 112, Pq. Rosário; e perto da Igreja Central, Centro), Macaé (R. do Ipê 200, Granja dos Cavaleiros), Itaboraí (R. Des. Ferreira Pinto 721, Centro), São Gonçalo (R. Jornalista Roberto Marinho 232, Colubandê), Niterói (R. Des. Lima Castro 36, Fonseca). `mapa.js` lista nome e endereço de cada unidade; marcadores reposicionados pelo bairro (posição aproximada, sem geocodificação). SW `arf-v1.7.4`.

## 2-R. Rodada 1.7.3 (2026-12-18) — Mapa das Lojas (RJ)
Novo **`mapa.js`** (carregado depois do `extras.js`; `app.js` intocado) cria a tela **🗺️ Mapa das Lojas** (menu, abaixo de Lojas; botão "Ver no mapa" na tela Lojas). Mostra **`mapa-rj.svg`**: estado do RJ com limites municipais (IBGE via tbrugz/geodata-br, simplificados), 6 lojas em 5 cidades (Campos 2, Macaé, Itaboraí, São Gonçalo, Niterói) e quadro de detalhe para Niterói/SG/Itaboraí. Clicar num marcador ou cidade lista as lojas cadastradas cujo nome contém a cidade (sem acento), com notas e gasto. O SVG é editável no **Inkscape**: manter os ids `loja-<cidade>`, `loja-<cidade>-detalhe` e `mun-<cidade>`. Para regerar do zero: `tools/gerar-mapa-rj.py` (precisa de shapely e do GeoJSON `geojs-33-mun.json`). SW `arf-v1.7.3` com `mapa.js`/`mapa-rj.svg`.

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
`index.html` · `app.js` · `info.js` · `extras.js` · `mapa.js` · `imob3d.js` · `pendencias.js` · `areas.js` · `copia.js` · `vendor/three-arf.min.js` · `sw.js` · `manifest.json` · `vercel.json` · `icons/*` · `vendor/*` · `pendencias-*.html` · `supabase/schema.sql` · `hardening-arf.sql` … `-5.sql` · `create-user.ts` (legado) · `manage-user.ts` · `AUDITORIA.md` · `claude.md`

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
