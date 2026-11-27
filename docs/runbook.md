# Operação e recuperação

## YouTube

Em projeto dedicado do Google Cloud, habilite YouTube Data API v3. Restrinja a chave ao serviço, aplique restrições de rede compatíveis com o egress e verifique a quota efetiva do projeto no console. Defina `YOUTUBE_API_KEY` e libere acesso HTTPS a `www.googleapis.com` no ambiente worker. Após autorizar a configuração, defina `HYDRA_ENABLE_YOUTUBE=true`, habilite YouTube no workspace, retome a fila e solicite o teste de conexão. A pesquisa usa cotas SQL conservadoras de 20 buscas e 1000 unidades dos demais endpoints por dia do Pacífico, com reserva antes da chamada. Ajuste os limites na tabela privada `hydra_private.youtube_policy` após confirmar a quota do projeto. A identificação de canal persistida é separada dos metadados em cache. O cache expira em 7 dias e o worker faz purge e registra remoções. O status de formato de vídeo fica como desconhecido quando a API não o fornece.

Antes de liberar uso real, confira o regime de quota, termos, auditoria de conformidade e ciclo de eliminação de dados. Use as consultas sugeridas por segmento e selecione manualmente candidatos com pertinência e evidência de formato. Não deduza daí renda, retenção ou elegibilidade a monetização.

Referências oficiais: [Data API v3](https://developers.google.com/youtube/v3/docs), [cotas](https://developers.google.com/youtube/data/determine_quota_cost), [políticas](https://developers.google.com/youtube/terms/developer-policies), [métricas derivadas](https://developers.google.com/youtube/terms/derived-metrics-policy) e [guia de políticas](https://developers.google.com/youtube/terms/developer-policies-guide).

## OpenAI

Crie chave de projeto dedicada, configure limites do provedor e libere o domínio `api.openai.com` para o worker. Informe `OPENAI_API_KEY` e `OPENAI_MODEL`. Em Configurações, registre preço vigente por milhão de tokens de entrada e saída, data de expiração, fonte oficial e câmbio manual documentado. Após autorização de custo, habilite o provider nos dois níveis, defina `HYDRA_ENABLE_PAID_CALLS=true` e confirme expressamente o teste. O orçamento local reserva uma estimativa com margem de 20% antes da chamada e concilia o uso retornado. O ledger registra os centavos e a versão de preço. Um valor realizado acima da reserva pausa o workspace. Monitore limites reais do provedor e reconcilie a fatura separadamente.

As etapas textuais recebem apenas dados editoriais próprios. A pesquisa assistida sem acesso de busca produz um plano com lacunas. A equipe preenche evidências e aprova a pesquisa antes da redação. Fonte indicada por um modelo exige verificação humana de conteúdo, referência e direitos.

Referências oficiais: [Structured Outputs](https://platform.openai.com/docs/guides/structured-outputs) e [preços](https://openai.com/api/pricing/).

## Banco, backup e retenção

- Faça backups dos metadados e artefatos próprios com criptografia, privilégio mínimo e teste de restauração em instância isolada. Exclua dados do cache usando `pg_dump --exclude-table-data=hydra_private.youtube_cache` ou host com cache efêmero independente. Em provedor com snapshots integrais obrigatórios, valide contratualmente a retenção antes de habilitar YouTube. A aplicação não controla a retenção de snapshots do provedor.
- Sugestão inicial sujeita à política do operador: retenha auditoria própria por 90 dias e backups próprios por 30 dias. O purge automático implementado cobre cache externo, sinais do worker, buckets de requisição e cotas antigas. Agenda e execução de retenção de auditoria própria dependem de política aprovada.
- Valide migrations de maneira incremental em preview. Faça rollback do web e worker pelo artefato anterior compatível, mantendo migrations já aplicadas. Se uma migration não for compatível com a versão anterior, pause a fila e aplique correção progressiva ou restaure uma cópia aprovada em ambiente isolado antes de promover.
- Em falha de integração ou discrepância financeira, pause em Configurações, compare traço do job e tentativa com a fatura do provedor, e registre o valor real na conciliação. Jobs de cobrança incerta ficam bloqueados para repetição. Em incidente com segredo, revogue e gire a credencial e reavalie auditoria com acesso restrito.

Referências oficiais: [Supabase Changelog](https://supabase.com/changelog.md), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [API](https://supabase.com/docs/guides/api/securing-your-api), [Vercel Hobby](https://vercel.com/docs/plans/hobby) e [política de uso Vercel](https://vercel.com/docs/limits/fair-use-guidelines).
