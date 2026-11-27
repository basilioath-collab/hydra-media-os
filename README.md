# HYDRA Foundation v0.1

Aplicação privada de inteligência editorial e produção textual para Empire Files e Beyond Scale. A carga inicial contém os dois canais e 50 pautas próprias em inglês. Operações e chamadas externas começam desabilitadas. O orçamento é registrado em centavos BRL e o mês de operação segue America/Sao_Paulo.

## Execução local

Pré-requisitos: Node 24, pnpm 11.25.0, Docker e Supabase CLI 3.4.0, instalado pelo lockfile. Use um banco dedicado ao HYDRA. O comando de reset apaga os dados da instância **local**.

```bash
pnpm install --frozen-lockfile
pnpm exec supabase start -x studio,imgproxy,mailpit,storage-api,realtime,edge-runtime,logflare,vector,supavisor,postgres-meta
pnpm db:reset
pnpm dev
```

Entre o start do Supabase e o início do web, configure **apps/web/.env.local** com `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (ou a chave anon do ambiente local) e `HYDRA_WEB_ORIGIN=http://localhost:3000`. Obtenha a configuração local com `pnpm exec supabase status` em terminal privado. Para desenvolvimento com convites por e-mail, mantenha `mailpit` habilitado ou configure um serviço SMTP apropriado para o ambiente.

Em máquinas gerenciadas com diretório padrão do CLI somente leitura, defina `SUPABASE_HOME` e `XDG_CONFIG_HOME` em diretórios graváveis de trabalho. A pilha reduzida usa PostgreSQL, GoTrue, PostgREST e o gateway. Se o reset completo ficar limitado pelo espaço de Docker, com o banco local já iniciado use `pnpm exec supabase migration up` e `pnpm db:seed` após configurar a URL administrativa local. Se o proxy do host impedir a verificação interna de saúde, confirme separadamente o retorno HTTP 200 de Auth e o acesso ao banco antes de iniciar o web. O comando `pnpm test:e2e` pode usar sua pilha Docker efêmera com PostgreSQL 17, GoTrue e PostgREST.

### Primeiro responsável e convidados

1. Crie ou convide a pessoa no Auth do projeto Supabase dedicado. Mantenha signup público desabilitado também na configuração do projeto hospedado.
2. Confira e-mail, identidade e UUID. Em terminal administrativo protegido, defina `HYDRA_ADMIN_DATABASE_URL` e, para o workspace principal, execute `pnpm db:owner <UUID-verificado>`. Para outro workspace já criado no HYDRA, informe também `HYDRA_WORKSPACE_ID`. Em destino remoto, o script exige `HYDRA_CONFIRM_DEDICATED_DB=true`.
3. Para convite ou recuperação, configure no Auth um template com `{{ .SiteURL }}/set-password?token_hash={{ .TokenHash }}&type=invite` ou `type=recovery` conforme o template. A pessoa confirma o link e define a senha pela interface. Associe membros com `editor` ou `viewer` no SQL administrativo conforme o acesso concedido. Controle o acesso a URLs que contenham token no coletor de logs e desabilite registros de query string nesse caminho.
4. Em ambiente de teste também é possível criar usuário confirmado pelo Admin Auth SDK. O teste de navegador faz isso em um banco efêmero próprio.

`pnpm db:seed` reaplica a carga idempotente com `HYDRA_ADMIN_DATABASE_URL`. A migration do banco e o seed são arquivos separados.

### Worker

Crie um login PostgreSQL dedicado, sem privilégios de administração, membro de `hydra_worker`. Defina sua senha no gerenciador de segredos ou em sessão segura de administração do PostgreSQL. Use `DATABASE_URL` com esse login somente no processo worker. Para conexão remota, configure TLS com verificação do certificado e uma rota de banco suportada pelo host. A identidade do worker precisa de uma conexão que aceite seu papel dedicado.

```sql
CREATE ROLE hydra_worker_login LOGIN IN ROLE hydra_worker;
```

```bash
pnpm worker
```

O worker consulta a fila de forma persistente e sinaliza a última atividade. A concorrência do banco é um job por vez. A variável `HYDRA_WORKER_CONCURRENCY` documenta esse limite na v0.1. Nenhuma rotina externa é agendada. Status ambíguo de cobrança retém a reserva e impede retentativa automática. Os envs `HYDRA_ENABLE_YOUTUBE` e `HYDRA_ENABLE_PAID_CALLS` permanecem `false` por padrão. Ative cada provider também no workspace e retome a fila explicitamente. O painel aceita revisão humana integral do pipeline mesmo com chamadas externas desabilitadas.

## Testes

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
pnpm build:worker
pnpm exec playwright install chromium
pnpm test:e2e
pnpm audit --audit-level high
node scripts/scan-secrets.mjs
```

Com Chromium disponível em `/usr/bin/chromium`, o Playwright pode usar o navegador instalado no sistema. A integração SQL usa container PostgreSQL efêmero com assinatura de identidade de teste. A suíte Chromium usa GoTrue e PostgREST em uma rede Docker própria e fixtures isoladas. Ela não precisa de chaves de provedores e não verifica chamadas reais. Os procedimentos reproduzíveis e os resultados desta entrega estão em [docs/validation.md](docs/validation.md).

## Hospedagem

O web pode ser construído com `pnpm build` no monorepo. Para Vercel, mantenha o workspace completo no build, defina o diretório do projeto como `apps/web`, selecione o preset Next.js, configure Node 24, use `pnpm -w build` como comando de build e escolha um plano cujos termos permitam a operação comercial. Configure a origem HTTPS exata e as duas variáveis de conexão web do Supabase. Separe preview e produção com bancos e credenciais próprios. O worker precisa de execução persistente separada e pode usar `Dockerfile.worker`. `Dockerfile.web` oferece a alternativa standalone para um host comercial compatível.

```bash
docker build -f Dockerfile.web -t hydra-web:0.1 .
docker build -f Dockerfile.worker -t hydra-worker:0.1 .
```

Se a rede exigir uma CA corporativa confiável, forneça sua cadeia ao BuildKit com `--secret id=hydra_build_ca,src=/caminho/ca-bundle.crt`. O certificado é usado na instalação e não é incorporado à imagem.

Antes de publicar, valide convites, migração, políticas, preços, quotas, retenção e backup no ambiente de preview próprio. A conta e contratação da hospedagem ficam sujeitas à autorização explícita. Consulte [docs/runbook.md](docs/runbook.md) para operação, restauração, incidentes e integração com provedores.
