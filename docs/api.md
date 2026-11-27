# Contratos HTTP

As operações retornam `{data, traceId}` ou `{code, message, traceId}`. Listagens principais aceitam `page` a partir de zero, com até 30 linhas por página. Mutações usam JSON e origem do web estrita. Operações que enfileiram efeitos e gastos manuais recebem `Idempotency-Key` com 8–100 caracteres. O workspace corrente vem da sessão e sua associação é revalidada em cada operação. Status usuais: 200 leitura ou mudança, 201 inserção, 202 job aceito, 401 conta não autenticada, 403 sem permissão, 404 indisponível, 409 conflito/pré-condição, 413 payload, 415 conteúdo e 422 validação. Um editor autenticado tem limite de 60 mutações web por minuto.

| Recurso | Rotas |
|---|---|
| Auth | `POST /api/auth/{login,logout,confirm,password}`, `POST /api/workspace` |
| Disponibilidade | `GET /api/health` |
| Canais | `GET/POST /api/channels`, `GET/PATCH /api/channels/:id` |
| Mercado | `POST /api/market/search`, `GET /api/market/runs/:id` |
| Concorrentes | `GET/POST /api/competitors`, `GET /api/competitors/:id/data`, `POST /api/competitors/:id/refresh` |
| Pautas | `GET/POST /api/topics`, `GET/PATCH /api/topics/:id`, `POST /api/topics/import`, `POST /api/topics/:id/{assessments,transition}` |
| Produção | `POST /api/topics/:id/jobs`, `GET/POST /api/topics/:id/artifacts`, `POST /api/artifacts/:id/approve` |
| Fila | `GET /api/jobs`, `POST /api/jobs/:id/{pause,resume,cancel,retry}` |
| Finanças | `GET /api/finance`, `POST /api/finance/{manual-cost,reconcile,budget}` |
| Configurações | `PATCH /api/settings`, `POST /api/settings/price`, `POST /api/integrations/:provider/check` |
| Auditoria e exportação | `GET /api/audit`, `GET /api/topics/:id/export[?format=md]` |

A busca original aceita `q`, `regionCode` e `relevanceLanguage`. Para a próxima página, repita os filtros com `previous_run` enquanto o cache estiver vigente. O token do provedor fica no cache privado. O endpoint de confiabilidade relata disponibilidade do processo HTTP. O painel relata o sinal de processamento do worker.

Uma versão manual usa `kind`, `content`, `generation` e `predecessor`. Para aprovar, informe `hash`, `decision` e `reason`. Reabertura e alteração de brief invalidam a geração corrente e preservam o histórico.
