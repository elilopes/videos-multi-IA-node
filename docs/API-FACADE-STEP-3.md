# Etapa 3 — Fachada externa e adaptadores para o núcleo

## Estado

A fachada está implementada e montada no listener HTTP de produção. O módulo de montagem HTTP compartilhado com os testes é `server/external-api-http.mjs`; o listener principal em `server/index.mjs` usa exatamente esse adaptador. A aprovação final da etapa depende da execução da suíte de integração HTTP e do build no CI do commit atual.

## Arquitetura e isolamento

- `server/external-api.mjs` implementa a fachada `/api/v1`.
- `server/external-api-http.mjs` monta a fachada sobre o listener HTTP e injeta o leitor de JSON do backend.
- `server/index.mjs` conecta a fachada aos serviços de domínio e usa o adaptador HTTP compartilhado.
- A fábrica exige callbacks explícitos `authenticateClient(req)` e `authorizeProject(principal, projectId, action)`; sem eles, falha ao inicializar.
- A autorização de projeto concede acesso somente quando o callback retorna explicitamente `true`.
- O cookie de sessão do workspace não autentica clientes externos. O Bearer Token da etapa 4 é a única credencial de cliente nesta fachada.
- O React + Node.js continua acessando os serviços internos completos; não foi migrado para `/api/v1`.

## Adaptadores atualmente expostos

| Operação externa | Caso de uso interno reutilizado | Scope | ACL |
|---|---|---|---|
| `GET /api/v1/health` | Health da fachada | Público | Não |
| `GET /api/v1/projects/{id}/snapshot` | `projectData.snapshot` | `projects:read` | read |
| `GET /api/v1/projects/{id}/timeline` | `projectData.timeline` | `projects:read` | read |
| `POST /api/v1/projects/{id}/context` | `buildContext` | `context:read` | read |
| `GET /api/v1/providers` | `listVideoModelCapabilities` | `providers:read` | Não |
| `POST /api/v1/generation/estimates` | `estimateVideoGeneration` | `generation:estimate` | Não |
| `POST /api/v1/generation/jobs` | `videoOrchestrator.enqueue` | `generation:create` | write |
| `GET /api/v1/generation/jobs?projectId=...` | `videoOrchestrator.list` | `generation:read` | read |
| `GET /api/v1/generation/jobs/{jobId}` | `videoOrchestrator.list` | `generation:read` | read |

Os jobs são normalizados em um envelope externo que não inclui payload interno, segredos, plano completo ou dados privados do worker. O endpoint de cancelamento não é anunciado: o serviço atual não oferece uma operação uniforme e verificada para essa fachada.

## Contratos de erro e limites

- Erros seguem `{ error: { code, message, requestId? } }`.
- 401: credencial ausente/inválida.
- 403: scope insuficiente.
- 404: recurso ausente ou projeto sem ACL.
- 400: entrada inválida.
- 429: limite de requisições ou capacidade de fila.
- 5xx: mensagem sanitizada; detalhes técnicos permanecem no log do servidor.
- A leitura de body é injetada pelo listener principal e respeita os limites definidos por operação (64 KiB para contexto/estimativa e 12 MiB para criação de geração).
- Sem CORS amplo; clientes browser cross-origin não são habilitados por padrão.

## Testes

- `server/external-api.test.mjs`: testes de unidade/integração da fachada, autorização e normalização.
- `server/external-api-security.test.mjs`: tokens, expiração, rotação, revogação, scopes, ACL, persistência e rate limits.
- `server/external-api-http.test.mjs`: servidor HTTP Node real com o mesmo `createExternalApiHttpHandler` montado em produção. Verifica health, Bearer, rejeição de cookie workspace, 403, ACL 404, timeline, contexto, catálogo de modelos, estimativas, criação/listagem/consulta de jobs e rate limit 429.

## Fora do escopo desta etapa

- CRUD completo de projetos, cenas e personagens: etapa 5.
- Administração externa de provedores e credenciais: etapa 6.
- Retry, cancelamento, idempotência e eventos uniformes de jobs: etapa 7, conforme suporte do núcleo.
- Upload/download, biblioteca, storage e pós-produção: etapa 8.
- SDKs: etapa 9.
- Hardening, testes de carga, observabilidade, auditoria persistente e revisão de lançamento: etapa 10.

## Critérios de conclusão da etapa 3

1. [x] Fachada separada e fail-closed.
2. [x] Adaptadores reutilizam serviços do núcleo sem duplicar a lógica de negócio.
3. [x] Autenticação Bearer e ACL reais conectadas.
4. [x] Montagem HTTP compartilhada pelo listener de produção e pelos testes.
5. [x] Jobs e respostas normalizados sem payload interno.
6. [x] React + Node.js permanece independente e completo.
7. [ ] Suíte de integração HTTP e build aprovados no CI do commit final.
