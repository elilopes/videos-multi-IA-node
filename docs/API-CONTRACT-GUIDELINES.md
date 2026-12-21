# OpenAPI 3.1 — contratos externos e versionamento

## Estado do contrato

A especificação `docs/openapi/openapi.yaml` define a versão `1.2.0` do contrato externo disponível sob `/api/v1`; a versão é aditiva e inclui as operações de criação e atualização de projetos, CRUD de cenas e personagens, busca lexical e contexto narrativo com opções explícitas de continuidade/imagens. O namespace está montado no listener Node.js. Configuração de provedores, credenciais, mídia, storage e pós-produção serão adicionadas nas etapas posteriores.

A aplicação principal continua sendo React + Node.js. Ela acessa diretamente os serviços internos completos e não é obrigada a consumir `/api/v1`. A fachada externa é um adaptador adicional para outras interfaces.

## Operações incluídas na versão 1.2.0

| Método e rota | Caso de uso interno | Scope | Autorização por projeto |
|---|---|---|---|
| GET `/health` | Liveness da API | Público | Não |
| GET `/projects` | Listagem de projetos filtrada pela ACL | `projects:read` | read por projeto |
| POST `/projects` | Criar projeto e conceder ACL read/write à aplicação criadora | `projects:write` | ACL concedida após criação |
| GET/PATCH `/projects/{projectId}` | Consultar/atualizar metadados e arquivar projeto | read / `projects:write` | read/write |
| GET/POST `/projects/{projectId}/scenes` | Listar/criar cenas | read / `projects:write` | read/write |
| GET/PUT/DELETE `/projects/{projectId}/scenes/{recordId}` | Consultar/atualizar/remover cenas | read / `projects:write` | read/write |
| GET/POST `/projects/{projectId}/characters` | Listar/criar personagens | read / `projects:write` | read/write |
| GET/PUT/DELETE `/projects/{projectId}/characters/{recordId}` | Consultar/atualizar/remover personagens | read / `projects:write` | read/write |
| GET `/projects/{projectId}/search` | Busca lexical limitada no conteúdo do projeto | `projects:read` | read |
| GET `/projects/{projectId}/snapshot` | `projectData.snapshot` | `projects:read` | read |
| GET `/projects/{projectId}/timeline` | `projectData.timeline` | `projects:read` | read |
| GET `/projects/{projectId}/search` | Busca lexical no conteúdo do projeto | `projects:read` | read |
| POST `/projects/{projectId}/context` | `buildContext` com continuidade e imagens opt-in | `context:read` | read |
| GET `/providers` | `listVideoModelCapabilities` | `providers:read` | Não |
| POST `/generation/estimates` | `estimateVideoGeneration` | `generation:estimate` | Não |
| POST `/generation/jobs` | `videoOrchestrator.enqueue` | `generation:create` | write |
| GET `/generation/jobs?projectId=...` | `videoOrchestrator.list` | `generation:read` | read |
| GET `/generation/jobs/{jobId}` | `videoOrchestrator.list` + lookup | `generation:read` | read |

As rotas administrativas de clientes externos (`/api/external-clients`) pertencem ao workspace autenticado e não são parte da API pública versionada. Elas não devem ser usadas como endpoints de integração por Bearer Token.

## Política de versionamento

1. O prefixo `/api/v1` identifica a versão major HTTP.
2. `info.version` identifica a versão do documento/contrato OpenAPI. A versão atual é `1.0.0`.
3. Mudanças aditivas compatíveis podem permanecer em v1, desde que os schemas declarem corretamente campos opcionais e extensões.
4. Remover/renomear campos, alterar semântica, tornar campo opcional em obrigatório ou mudar formatos incompatíveis exige nova versão major.
5. Não remover campos antigos sem período de depreciação e aviso de sunset.
6. Campos desconhecidos são aceitos somente nos schemas com `additionalProperties: true`. Requests fechados usam `additionalProperties: false`.
7. Erros HTTP são normalizados em `{ error: { code, message, requestId? } }`. Mensagens de falhas internas são sanitizadas.
8. Criação de geração responde `202 Accepted`; os clientes consultam o job por ID ou listam jobs dentro de projeto autorizado.
9. Autenticação externa usa Bearer Token individual por aplicação com scopes. O cookie de sessão do workspace não autentica aplicações externas.
10. Segredos de provedores não aparecem em respostas de leitura, logs de cliente ou schemas públicos.

## Regras dos schemas

- IDs de projeto/entidade usados em caminhos têm limites de tamanho e caracteres seguros.
- Datas de cursor e timestamps de saída seguem ISO 8601 quando gerados pelo serviço.
- Paginação da timeline tem limite de 1 a 200 e cursor `before`.
- Geração usa jobs assíncronos; o envelope externo não expõe payload interno nem credenciais.
- O catálogo de provedores expõe metadados de capacidades e preços quando disponíveis, não status de conta ou segredos.
- O schema de `GenerationJobRequest` documenta campos compartilhados do orquestrador e mantém extensibilidade explícita para campos específicos de adaptadores/provedores. O orquestrador e os adaptadores permanecem responsáveis pelas validações específicas.
- O schema de estimativa descreve tanto estimativas válidas quanto respostas de validação `valid=false`.
- O schema de contexto documenta a composição de cenas, personagens e ambientes; continuidade aprovada e imagens de referência são opcionais e desativadas por padrão na fachada externa.
- A API não oferece exclusão física de projetos: use `archived=true` para arquivar sem destruir conversas, mídias ou histórico.
- Cenas e personagens usam o armazenamento central do projeto, validação de IDs e referências de personagem em cenas; personagens referenciados por cenas não podem ser excluídos.
- Não publicar credenciais, conteúdo interno de jobs, payloads privados ou dados de outros projetos.

## Contratos de autenticação e autorização

- Esquema: HTTP Bearer, token opaco com prefixo `mfs_`.
- Scopes são declarados por operação via extensão `x-required-scopes`.
- Operações de projeto exigem ACL adicional no projeto solicitado.
- `read` permite leitura; `write` permite leitura e escrita.
- Projeto sem ACL retorna 404 para reduzir enumeração.
- 401: token ausente/inválido/expirado/revogado.
- 403: scope insuficiente.
- 404: recurso ausente ou projeto fora da ACL.
- 409: conflito de estado/orçamento.
- 413: body acima do limite.
- 429: limite de requisições ou capacidade de fila.
- 5xx: erro interno com mensagem sanitizada.

## Critérios de aprovação da etapa 2

- [x] OpenAPI 3.1 válido e versionado.
- [x] Todas as rotas externas atualmente montadas estão listadas.
- [x] Métodos, parâmetros, autenticação, scopes e ACL estão descritos.
- [x] Schemas de requests/responses e erros refletem os serviços reais, com extensibilidade explicitamente justificada.
- [x] Versionamento compatível e regras de breaking changes documentados.
- [x] Lint do OpenAPI executado no GitHub Actions.
- [x] React + Node.js principal permanece independente da fachada.

A cobertura de testes E2E pelo listener, o refinamento da implementação dos adaptadores e a validação completa da fachada pertencem à etapa 3 e à etapa 10; não são critérios para declarar a especificação contratual da etapa 2 concluída.
