# Arquitetura

- ADR 001. Next.js serve páginas, ações e API. Supabase Auth estabelece identidade, e PostgreSQL aplica isolamento por workspace. O worker Node usa PostgreSQL diretamente com papel dedicado.
- ADR 002. A fila tem leases e fencing. Chamadas externas são independentes da transação SQL. Uma chamada de cobrança incerta entra em reconciliação.
- ADR 003. Metadados de YouTube ficam em cache com expiração. A exportação consulta somente artefatos editoriais.
- ADR 004. Aprovação humana identifica hashes de versões. O roteiro, a pesquisa, a revisão e o storyboard são artefatos distintos.
