# Etapa 8 — API de mídia, armazenamento e pós-produção

## Estado
**Concluída.** As rotas externas foram implementadas com Bearer Token, scopes e ACL por projeto. A validação de CI específica da API passou.

## Rotas
| Método | Rota | Scope | Finalidade |
|---|---|---|---|
| GET | `/projects/{projectId}/media` | `media:read` | Inventário paginado |
| GET | `/projects/{projectId}/media/{assetId}` | `media:read` | Metadados e disponibilidade |
| PUT | `/projects/{projectId}/media/{assetId}/content` | `media:write` | Upload binário em streaming |
| GET | `/projects/{projectId}/media/{assetId}/content` | `media:read` | Download autenticado |
| DELETE | `/projects/{projectId}/media/{assetId}` | `media:write` | Exclusão segura |
| POST | `/projects/{projectId}/post-production/renders` | `postproduction:run` | Renderização síncrona |
| GET | `/projects/{projectId}/post-production/exports/{exportId}` | `media:read` | Metadados de exportação |
| GET | `/projects/{projectId}/post-production/exports/{exportId}/content` | `media:read` | Download MP4 |

## Auditoria e limites
- Metadados do armazenamento são segregados por projeto; leitura de metadados legados é mantida.
- A coleção `assets` é o índice dos ativos. A fachada confere a existência dos bytes antes de informar disponibilidade.
- Upload por streaming com limite configurado e hash SHA-256. MIME type é declarado pelo cliente, não detecção de conteúdo.
- A exclusão verifica referências em outras coleções antes de apagar os bytes.
- O renderizador interno suporta até 100 clipes, áudio, transições, overlays, máscaras, estabilização e melhoria de imagem.
- Renderização permanece síncrona, sem fila persistente, progresso ou cancelamento.
- Exportações são vinculadas ao projeto e protegidas pela ACL no download.
- O React + Node.js mantém acesso direto ao serviço interno e seus controles avançados.

## Critérios de conclusão
1. Rotas, scopes e ACL descritos no OpenAPI 3.1.
2. Upload/download binário, hash, limites e isolamento por projeto testados.
3. Exclusão segura e sincronização dos ativos testadas.
4. Renderização e exportação vinculadas ao projeto e download autorizado.
5. Testes backend, validação OpenAPI e build aprovados no CI.

## Validação concluída
- GitHub Actions #50865815457 — job `web-build` concluído com sucesso.
- 197 testes passaram; 0 falhas; 0 ignorados.
- Validação do OpenAPI 3.1 aprovada.
- Build web aprovado.
- Execução: https://github.com/elilopes/videos-multi-IA-node/actions/runs/50865815457.

**Etapa 8 concluída.** A etapa 9 permanece não iniciada.
