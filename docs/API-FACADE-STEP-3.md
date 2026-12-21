# Etapa 3 — Fachada externa e adaptadores para o núcleo

## Implementação inicial

Foi criado `server/external-api.mjs`, uma fachada independente para o namespace planejado `/api/v1`. Ela adapta serviços de domínio já existentes, sem duplicar a lógica de negócio e sem obrigar o React a consumir a API externa.

O módulo foi deliberadamente mantido desacoplado do listener HTTP até a etapa 4 fornecer autenticação por cliente e autorização de projeto. **Não se deve montar esta fachada usando o cookie de sessão do workspace nem disponibilizá-la sem os callbacks de segurança.**

## Dependências obrigatórias (fail closed)

A fábrica `createExternalApiFacade` exige:
- `authenticateClient(req)`: autentica credencial externa e retorna principal com `clientId` e `scopes`.
- `authorizeProject(principal, projectId, action)`: confirma acesso ao projeto para a ação solicitada.
- Serviços existentes: `projectData`, `buildContext`, `videoOrchestrator`, catálogo de modelos e estimador.

A criação falha se os callbacks de autenticação/autorização não forem fornecidos. A autorização de projeto também nega por padrão: somente retorno explícito `true` concede acesso. O serviço de autenticação da etapa 4 será responsável por resolver os scopes e ACL reais; não há fallback para sessão administrativa do React.

## Adaptadores implementados

| Operação externa | Serviço interno reutilizado | Escopo |
|---|---|---|
| `GET /api/v1/health` | Health da fachada | Público |
| `GET /api/v1/projects/{id}/snapshot` | `projectData.snapshot` | `projects:read` + ACL |
| `GET /api/v1/projects/{id}/timeline` | `projectData.timeline` | `projects:read` + ACL |
| `POST /api/v1/projects/{id}/context` | `buildContext` | `context:read` + ACL |
| `GET /api/v1/providers` | `listVideoModelCapabilities` | `providers:read` |
| `POST /api/v1/generation/estimates` | `estimateVideoGeneration` | `generation:estimate` |
| `POST /api/v1/generation/jobs` | `videoOrchestrator.enqueue` | `generation:create` + ACL |
| `GET /api/v1/generation/jobs?projectId=...` | `videoOrchestrator.list` | `generation:read` + ACL |
| `GET /api/v1/generation/jobs/{jobId}` | `videoOrchestrator.list` | `generation:read` + ACL |

Os jobs são normalizados em um envelope externo que não inclui payload interno, plano completo, credenciais ou dados privados do worker. A fachada não anuncia cancelamento enquanto o serviço do orquestrador não fornecer uma operação de cancelamento verificável.

## Contratos de erro

A fachada responde com `{ error: { code, message, requestId? } }`. Erros internos 5xx são sanitizados para o cliente; detalhes ficam apenas no log do servidor. Acesso a projeto não autorizado retorna 404 para não revelar sua existência. Scopes insuficientes retornam 403.

## Limites desta entrega

- A fachada ainda não está montada no servidor HTTP.
- Ainda não existe autenticação de bearer token por cliente nem ACL multi-tenant; isso pertence à etapa 4.
- Upload/download, mídia e pós-produção permanecem para os adaptadores da etapa 8.
- Cancelamento de jobs ainda não é oferecido pela fachada porque o serviço atual não expõe esse caso de uso de forma uniforme.
- O OpenAPI deve ser refinado conforme os contratos reais forem confirmados.
- Os testes de unidade foram adicionados em `server/external-api.test.mjs`, mas precisam ser executados no ambiente do projeto.

## Compatibilidade com React + Node.js

A única extensão no orquestrador foi expor métodos de caso de uso `estimate` e `enqueue` junto dos métodos existentes. O handler HTTP interno e as rotas atuais continuam presentes. O React não foi migrado para `/api/v1`; a fachada é um adaptador adicional.
