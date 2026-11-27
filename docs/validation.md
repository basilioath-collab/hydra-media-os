# Relatório técnico da Foundation v0.1

## Arquitetura e estrutura

| Diretório | Responsabilidade |
|---|---|
| `apps/web` | Next.js 16 App Router, UI pt-BR, cookies SSR, autorização de sessão e API |
| `apps/worker` | Processo Node separado, com polling, heartbeat, leases e encerramento cooperativo |
| `packages/domain` | Schemas Zod, rubrica, CSV e validação do pipeline |
| `packages/integrations` | YouTube Data API v3 por fetch e OpenAI Responses API com SDK oficial e saída estruturada |
| `packages/db` | Cliente PostgreSQL do worker com papel dedicado |
| `supabase` | Migrations PostgreSQL, RLS, funções privadas, configuração CLI e carga editorial |
| `scripts`, `tests`, `fixtures` | Bootstrap, bancos e serviços efêmeros, testes e dados sintéticos isolados |
| `docs`, `.github/workflows` | Arquitetura, contratos, operação, evidências e CI |

As versões dos artefatos usam uma tabela imutável comum, com chave composta por workspace, hash, geração e vínculo ao predecessor. Fontes, alegações, evidências e cenas fazem parte dos documentos JSONB versionados. Aprovações apontam para uma versão exata. Mudanças no brief ou reabertura invalidam a geração ativa e preservam o histórico. A estrutura inicial mantém os mesmos vínculos entre pesquisa, roteiro e revisão e concentra a operação nas versões. Consultas relacionais independentes de fontes e claims exigiriam futura normalização.

O web usa credenciais públicas do Supabase para autenticar a sessão e aplicar RLS sob a identidade do usuário. O worker usa um papel SQL restrito a funções específicas. Operações privilegiadas ficam em schema privado com wrappers de API. As migrations e o seed se aplicam sem YouTube ou OpenAI. A fila global trabalha um job por vez. Processos e redes de teste são isolados.

## Aceitação

| Requisito | Status | Entrega e evidência |
|---|---|---|
| F01 Auth | DONE local | Login, logout, convite e senha, signup desativado e bloqueio de não membros. Entrega real de e-mail fica para o preview. |
| F02 Canais | DONE | Cadastro, edição, arquivo, filtros, identidade e limites. |
| F03 Concorrentes | PARTIAL | Contrato por ID/handle, persistência deduplicada e refresh do cache. Consulta real NOT RUN. |
| F04 Descoberta | PARTIAL | Fila, filtros, paginação, cache, cota e seleção humana. Pesquisa real e meta de 100 canais BLOCKED por configuração e credencial. |
| F05 Backlog | DONE | Cadastro, edição, arquivamento, filtros, importação CSV idempotente, histórico e 50 pautas seed. |
| F06 Avaliação | DONE | Rubrica v1 manual com sete justificativas, cálculo reproduzido em TypeScript e conferido no banco. |
| F07 Pesquisa | PARTIAL | Dossiê manual com evidências, fontes próprias, lacunas e aprovação. Pesquisa assistida gera plano quando não há busca autorizada. Busca externa e confirmação automatizada de fontes ficam pendentes. |
| F08 Roteiro | DONE local | Roteiro versionado, contagem de palavras, vínculos e nova versão em edição. Geração real OpenAI NOT RUN. |
| F09 Revisão factual | DONE local | Revisão distinta, bloqueio de alegações materiais sem veredito sustentado e verificação humana. |
| F10 Storyboard | DONE local | Cenas textuais, duração contínua, narração, visual e situação prevista de licença. |
| F11 Aprovação | DONE local | Decisão humana ancorada no hash. Alteração invalida a aprovação corrente. |
| F12 Fila | DONE local | Leases, fencing, retomada, cancelamento, pausa e tentativas. Worker executado contra banco isolado. |
| F13 Finanças | PARTIAL | Reserva atômica, gastos manuais, ledger, reconciliação, alertas e bloqueio testados. Projeção linear identificada como estimativa. Confronto com fatura real pendente. |
| F14 Configurações | PARTIAL | Chaves somente no worker, habilitação por workspace, estado de teste e pausa. Conexões reais NOT RUN. |
| F15 Auditoria | DONE local | Eventos append-only pelo cliente, ator e rastreio. Política de retenção operacional depende de aprovação. |
| F16 Exportação | DONE local | Markdown/JSON com versões, evidências, roteiro, storyboard e custos. Cache de provedor fica de fora. |

## Resultados reproduzidos

| Verificação | Resultado |
|---|---|
| Instalação congelada do pnpm | PASS |
| ESLint e TypeScript strict | PASS |
| Unitários e contratos de provedores | 7 passaram, sem chamadas externas |
| Integração PostgreSQL 17 | 5 cenários passaram, com sete migrations, seed reaplicado, isolamento, versionamento, fila, orçamento e purge |
| Playwright Chromium | 4 passaram em GoTrue e PostgREST reais com dados efêmeros. Inclui signup privado, login, convite, isolamento, CRUD, aprovação, exportação, viewport móvel e worker com credencial ausente. |
| Build web e bundle do worker | PASS |
| Builds Docker e usuário de execução | PASS, ambos executam como `node`. O proxy do ambiente exigiu CA confiável via BuildKit. |
| Verificação de dependências e padrões de segredo | Nenhuma vulnerabilidade conhecida reportada pelo `pnpm audit`. Nenhum padrão detectado no checkout pelo scanner. |
| Supabase CLI local | `migration up` registrou sete migrations. `pnpm db:seed` confirmou 2 canais, 50 pautas e 2 pilotos. Auth retornou HTTP 200 e a leitura REST anônima retornou HTTP 401. |
| Web local | `pnpm dev` iniciou e respondeu HTTP 200 em health e login. |
| Reset completo na instância de trabalho | Interrompido após o CLI baixar novamente imagens de serviços excluídos e esgotar o espaço. O banco foi recuperado com `migration up` e `db:seed`. A verificação interna de saúde do Auth sofreu interferência do proxy Docker. O endpoint Auth retornou HTTP 200 separadamente. |
| Serviços externos | YouTube e OpenAI reais, entrega de e-mail, preview hospedado e produção NOT RUN. |

## Configurações pendentes e riscos

- Web hospedado: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` e `HYDRA_WEB_ORIGIN`. Banco Supabase e Auth precisam ser dedicados ao HYDRA, com signup público desligado, usuário convidado, associação conferida e política de convites configurada.
- Worker hospedado: `DATABASE_URL` para papel próprio com TLS verificado. Para os provedores, `YOUTUBE_API_KEY`, `OPENAI_API_KEY` e `OPENAI_MODEL`. Habilite hostname de Supabase, `www.googleapis.com` e `api.openai.com` conforme o processo. A consulta pública dos documentos oficiais retornou bloqueio de egress neste ambiente. Confirme termos atuais, cotas e preço oficial no preview.
- Entrada em operação: política de retenção de dados próprios, exclusão do cache dos backups duráveis, limite do provedor, preço e câmbio verificáveis, teste de e-mail e revisão de acessibilidade WCAG AA. A interface usa navegação semântica, foco visível e verificação em viewport móvel. Auditoria WCAG formal permanece NOT RUN.
- Custo de chamadas externas executadas nesta entrega: R$0. Os valores R$500/mês e R$25/vídeo são limites iniciais configurados. Em um cenário de 16 vídeos no limite variável, restariam R$100 para custos fixos. O custo efetivo depende de infraestrutura, uso, preços e câmbio verificados.
- Integrações pagas, serviços hospedados, publicação e deploy ficam pendentes de autorização. Nenhuma conta externa ou concorrente verificado foi criado nesta entrega.
