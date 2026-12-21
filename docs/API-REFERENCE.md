# API do MultiAI Film Studio

## Estado e objetivo

O backend HTTP do projeto já disponibiliza uma API em `server/index.mjs`, com base em `/api`. Esta documentação organiza o contrato existente e define as regras para sua evolução. Ela não declara como implementadas rotas que ainda não foram verificadas.

- Runtime: Node.js (ES Modules).
- Servidor: HTTP nativo do Node.js.
- Porta padrão: `8787` (configurável por `PORT`).
- Origem do frontend: `APP_ORIGIN`.
- Respostas: JSON, salvo endpoints de mídia/streaming e redirecionamentos.
- Autenticação: sessão HTTP em cookie `HttpOnly`, `SameSite=Strict`; sessão com validade limitada.
- Proteção de origem: validação de Host/Origin e Fetch Metadata.
- Prefixo interno do workspace: `/api`.
- Fachada externa versionada: `/api/v1`, com Bearer Token para clientes externos.

## Arquitetura: núcleo completo e API de encapsulamento externo

**Regra obrigatória: o modo principal React + Node.js não deve ser simplificado, limitado, reestruturado ou obrigado a consumir a API externa.** O sistema React + Node.js continua sendo a aplicação principal e mantém acesso integral à complexidade, aos controles avançados, aos serviços internos, aos provedores, aos modelos, aos parâmetros, aos diagnósticos e às ferramentas de orquestração.

A API descrita neste documento tem como objetivo oferecer uma fachada de integração para outras interfaces e aplicações: mobile, desktop futuro, interfaces web alternativas e clientes de terceiros autorizados. Ela encapsula a complexidade interna em operações de alto nível e contratos estáveis. Não substitui o núcleo, não se torna a única porta de entrada do próprio React e não determina quais controles o sistema principal pode oferecer.

O núcleo interno pode continuar expondo serviços especializados e controles detalhados ao React. A fachada externa chama esses mesmos serviços por adaptadores/casos de uso, aplica autorização e validação, e apresenta contratos adequados ao cliente externo. Não duplicar lógica de negócio dentro dos controladores da API.

```text
React + Node.js (produto principal, acesso completo)
       │ acesso direto aos serviços internos
       ▼
Núcleo de domínio e serviços completos ◄── Fachada/API de integração
       │                                      │
       ▼                                      ▼
Provedores, modelos, jobs, banco,        Mobile / desktop futuro /
armazenamento, edição e IA local        interfaces alternativas / terceiros
```

A implementação da fachada não deve exigir migração do frontend React para consumir novos endpoints, nem remover funcionalidades, configurações ou opções avançadas já disponíveis no modo principal. Mudanças internas só podem ocorrer quando forem necessárias para reutilização segura de serviços e sem regressão funcional; devem preservar comportamento e contratos existentes.

## Princípios arquiteturais

1. **Backend como fronteira de confiança.** Chaves de OpenAI, Gemini, Claude, Kling, Veo, Runway, ElevenLabs, MiniMax e demais provedores permanecem no cofre do backend. O navegador recebe apenas metadados de configuração, nunca os segredos.
2. **Fachada externa independente de provedor.** Clientes externos enviam solicitações de alto nível; a fachada e os adaptadores internos traduzem o pedido para os serviços e provedores apropriados. O React principal conserva seus controles avançados e acesso integral à seleção/configuração.
3. **Jobs assíncronos.** Gerações e renderizações longas devem retornar um identificador de tarefa, estado e meios de consultar/cancelar. Não manter uma requisição HTTP aberta durante uma geração inteira.
4. **Persistência por projeto.** Cenas, personagens, eventos, conversas e configurações devem sempre carregar o identificador do projeto. Não criar conversas sem projeto.
5. **Continuidade opt-in.** Memória visual, continuidade de personagem/cenário e quadro anterior só entram no contexto quando habilitados no projeto ou na operação.
6. **Aprovação humana.** Operações de substituição de rosto/corpo, alterações de identidade e mudanças destrutivas devem suportar prévia e aprovação explícita.
7. **Idempotência e recuperação.** Operações de criação de jobs aceitam `Idempotency-Key` persistida por cliente; payloads de retry são mantidos no estado local protegido e jobs interrompidos podem ser reexecutados quando o payload original estiver disponível.
8. **Erros consistentes.** Evoluir respostas para `{ "error": { "code": "...", "message": "...", "details": {} } }`, preservando status HTTP correto.

## Autenticação e segurança

### Rotas de sessão

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/api/session/status` | Verificar configuração inicial e estado da sessão |
| POST | `/api/session/setup` | Configurar a senha inicial quando ainda não existe |
| POST | `/api/session` | Autenticar |
| GET | `/api/session` | Consultar sessão |
| DELETE | `/api/session` | Encerrar sessão |
| PUT | `/api/session/password` | Alterar senha |
| POST | `/api/session/recovery/request` | Solicitar recuperação |
| POST | `/api/session/recovery/complete` | Concluir recuperação |
| GET | `/api/session/recovery/methods` | Consultar métodos de recuperação configurados |
| GET/PUT/DELETE | `/api/session/recovery/config` | Administrar recuperação |

### Login Google

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/api/auth/google/status` | Consultar configuração |
| GET | `/api/auth/google/start` | Iniciar OAuth |
| GET | `/api/auth/google/callback` | Callback OAuth |
| GET/PUT/DELETE | `/api/auth/google/config` | Configurar integração |

### Requisitos de segurança

- Manter cookies `HttpOnly`, `SameSite` e `Secure` quando HTTPS estiver ativo.
- Não habilitar CORS amplo por padrão.
- Validar autenticação, autorização, origem e tamanho de payload em toda rota protegida.
- Aplicar rate limit por IP/usuário também a endpoints caros, upload, prompt e criação de jobs.
- Nunca registrar tokens, senhas, chaves, JSON de Service Account ou conteúdo de credenciais nos logs.
- Validar caminhos de arquivos, MIME type, tamanho e extensão; impedir path traversal.
- Proteger operações destrutivas com confirmação/versão e registrar auditoria.
- Não retornar credenciais salvas em GET. Retornar somente `configured`, metadados não secretos e status de validação.
- Em implantação remota, exigir HTTPS e configuração explícita de origem confiável.

## Catálogo de rotas existentes

As rotas abaixo foram identificadas no roteador atual. As rotas delegadas a módulos especializados mantêm seus próprios contratos de método e payload; consulte o código do respectivo handler antes de integrar clientes.

### Saúde e sessão

- `GET /api/health`
- Rotas de sessão e OAuth listadas acima.

### Projetos, contexto e memória

- `GET /api/project-data/snapshot` — snapshot de dados do projeto.
- `POST /api/project-data/sync` — sincronização de dados.
- `GET /api/project-data/timeline` — timeline do projeto.
- `GET /api/project-data/search` — busca no contexto do projeto.
- `POST /api/project-data/events` — registrar evento.
- `POST /api/project-data/context/build` — construir contexto para uma operação.
- `GET /api/project-data/environments` — listar ambientes.
- `POST /api/project-data/environments/delete` — remover ambiente.
- `POST /api/project-data/narrative/detect` — detectar eventos narrativos.
- `GET /api/project-data/vector-index` — estatísticas do índice vetorial.
- `POST /api/project-data/vector-index/reindex` — reconstruir índice vetorial.
- `POST /api/context/count` — estimar tokens de contexto.
- Rotas dinâmicas de personagens: `/api/project-data/characters/{characterId}`.

### Prompts, roteiro e direção

- `POST /api/prompt-quality/review` — revisar e melhorar prompt.
- `POST /api/script-studio` — operações do estúdio de roteiro.
- `POST /api/edit-director/plan` — planejar edição.
- `POST /api/edit-director/shorts` — planejar cortes para vídeos curtos.

### Provedores e orquestração

- `GET /api/provider-accounts/status` — estado das contas de provedores.
- `POST /api/providers/request` — solicitação encaminhada ao provedor.
- `/api/provider-credentials/{providerId}` — gerenciar credenciais criptografadas.
- `/api/video-orchestrator` e subrotas — orquestração de geração.
- `GET /api/video-orchestrator/capabilities` — capacidades de geração.
- `GET /api/video-orchestrator/estimate` — estimativa de geração.

### Jobs e geração de vídeo

- `/api/video-jobs` e subrotas — criação, consulta e controle de jobs.
- O contrato de cada job deve distinguir estados `queued`, `running`, `succeeded`, `failed` e `cancelled`, além de progresso, timestamps, provedor, modelo, custo estimado/real e artefatos.
- A API não deve baixar automaticamente resultados para o cliente. Deve disponibilizar metadados e ação explícita de download/exportação.

### Substituição de rosto e pessoa

- `GET /api/facefusion/status`
- `POST /api/facefusion/analyze-frame`
- `/api/facefusion/jobs`
- `/api/avatar-lipsync/catalog`
- `/api/avatar-lipsync/faces`
- `/api/avatar-lipsync/hardware`
- `/api/avatar-lipsync/preflight`
- `/api/avatar-lipsync/status`
- `/api/avatar-lipsync/install`
- `/api/avatar-lipsync/jobs` e subrotas por ID.

A evolução deste módulo deve permitir seleção manual do rosto/pessoa de origem e destino, múltiplas substituições no mesmo vídeo, máscaras e tracking por intervalo, prévia, aprovação e reversão. A existência de uma rota de análise/job não significa que todas essas capacidades já estejam concluídas.

### Pós-produção, restauração e mídia

- `POST /api/video-post-production/render`
- `/api/video-post-production/exports/{exportId}`
- `GET /api/video-restoration-dependencies/catalog`
- `GET /api/video-restoration-dependencies/status`
- `POST /api/video-restoration-dependencies/install`
- `POST /api/video-restoration-dependencies/validate-pipeline`
- `POST /api/video-restoration-dependencies/validate-workflow`
- `POST /api/video-restoration-dependencies/verify-weights`
- `/api/storage/objects/{objectId}`

### Áudio, avatar e legendas

- `GET /api/subtitles/catalog`
- `GET /api/subtitles/status`
- `POST /api/subtitles/install`
- `/api/subtitles/jobs`
- Rotas `/api/avatar-lipsync/*` listadas na seção de substituição e avatar.

### LIBRAS

- `/api/libras/status`
- `/api/libras/translate`
- `/api/libras/central`
- `/api/libras/library`
- `/api/libras/corpus`
- `/api/libras/animation-manifest`
- `/api/libras/mms`
- `/api/libras/neural/status`
- `/api/libras/neural/translate`
- `/api/libras/neural/review`
- `/api/libras/visual/status`
- `/api/libras/visual/recognize`
- `/api/libras/segments/extract`
- `/api/libras/segments/propose`
- `/api/libras/rig/inspect`
- `/api/libras/blender/diagnostic-preview`
- `/api/libras/blender/render`

### IA local e ComfyUI

- `GET /api/local/hardware`
- `GET /api/local-ai/ollama`
- `GET /api/local-ai/comfyui-detect`
- `POST /api/local-ai/download-model`
- `GET /api/comfyui/runtime`
- `POST /api/comfyui/runtime/install`
- `POST /api/comfyui/runtime/cancel`
- `POST /api/comfyui/runtime/start`
- `POST /api/comfyui/runtime/stop`
- `/api/comfyui/credential`
- `/api/comfyui/proxy/{path}`
- `/api/local-ai/*` — rotas delegadas ao runtime local.
- `GET /api/local/videos/{filename}` — servir artefato local validado.

## Convenções recomendadas para novos endpoints

### Criação de job

Requisição ilustrativa:

```http
POST /api/video-jobs
Content-Type: application/json
Idempotency-Key: <uuid>
```

```json
{
  "projectId": "project-id",
  "sceneId": "scene-id",
  "providerId": "auto",
  "modelId": "selected-model",
  "prompt": {
    "mode": "natural-language",
    "content": "Descrição da cena"
  },
  "durationSeconds": 8,
  "continuity": {
    "enabled": false,
    "characterMemory": false,
    "environmentMemory": false,
    "usePreviousLastFrame": false
  }
}
```

Resposta recomendada: `202 Accepted`, com `jobId`, `status`, `statusUrl` e `createdAt`. Este exemplo descreve o contrato-alvo; os campos efetivamente aceitos devem ser confirmados no handler atual.

### Consulta e cancelamento

- `GET /api/video-jobs/{jobId}` — estado, progresso e resultado.
- `POST /api/video-jobs/{jobId}/cancel` — solicitar cancelamento.
- `GET /api/video-jobs/{jobId}/events` — eventos de progresso, preferencialmente SSE ou WebSocket quando suportado.

### Envelope de resposta recomendado

Sucesso:

```json
{
  "data": {},
  "meta": {
    "requestId": "uuid",
    "timestamp": "ISO-8601"
  }
}
```

Erro:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "A solicitação contém campos inválidos.",
    "details": {}
  },
  "meta": {
    "requestId": "uuid",
    "timestamp": "ISO-8601"
  }
}
```

## Plano de evolução

1. Congelar e documentar o contrato real de cada handler, incluindo métodos, schemas, códigos HTTP e autenticação.
2. Criar especificação OpenAPI 3.1 para a fachada externa, validada contra os serviços reais e sem inventar capacidades.
3. Implementar adaptadores/casos de uso reutilizáveis sobre o núcleo existente, sem duplicar regras de negócio.
4. Expor na fachada somente as operações, parâmetros e permissões apropriados para clientes externos; preservar controles avançados no React principal.
5. Adicionar validação de schemas, limites, rate limiting, auditoria e testes de contrato e integração.
6. Criar clientes/SDKs para interfaces externas. **Não migrar nem restringir o React + Node.js para consumir a fachada externa.**
7. Publicar uma versão `/api/v1` da fachada com política de compatibilidade e migração documentada.

## Garantia de não regressão do sistema principal

- O React + Node.js permanece o produto principal e a referência funcional do sistema.
- A fachada/API é uma camada adicional de integração para outros clientes, não uma substituição do fluxo interno.
- Nenhum recurso, parâmetro avançado, painel, configuração ou diagnóstico do React deve ser removido ou ocultado para caber no contrato externo.
- Não introduzir uma dependência obrigatória do frontend principal em SDK, gateway ou versão pública da API.
- Compartilhar serviços internos entre React e fachada quando apropriado, mantendo os níveis de acesso distintos: completo no produto principal e explicitamente autorizado/limitado nos clientes externos.
- Testes de regressão devem verificar que as funcionalidades do modo React + Node.js continuam disponíveis após cada alteração na API.

## Observação de implementação

Este catálogo foi levantado do roteador e dos nomes dos handlers atuais. Rotas delegadas (por exemplo, `video-jobs`, `video-orchestrator`, `local-ai`, `subtitles`, `facefusion` e `avatar-lipsync`) precisam de inspeção individual para documentar com precisão métodos, parâmetros, payloads e estados. Não considerar um nome listado como prova de que todo o fluxo de negócio está implementado.

## Etapa 2 — contratos OpenAPI 3.1 (concluída)

- Especificação: [docs/openapi/openapi.yaml](./openapi/openapi.yaml), OpenAPI 3.1.0, contrato `1.3.0`.
- Diretrizes e critérios: [docs/API-CONTRACT-GUIDELINES.md](./API-CONTRACT-GUIDELINES.md).
- A especificação descreve todas as operações atualmente montadas em `/api/v1`, métodos, parâmetros, Bearer auth, scopes, ACL por projeto, limites, erros, schemas de request/response e versionamento.
- Schemas detalhados cobrem snapshot e timeline de projeto, contexto narrativo, catálogo de capacidades dos modelos, estimativas válidas/inválidas e jobs normalizados.
- O request de geração mantém extensibilidade documentada para parâmetros específicos de adaptadores; a validação final desses parâmetros é responsabilidade do orquestrador e dos adaptadores.
- O workflow do GitHub Actions executa lint do OpenAPI com Redocly CLI.
- O contrato externo não descreve rotas ainda não implementadas. Recursos adicionais de projetos, credenciais, mídia e pós-produção serão contratados nas etapas correspondentes.
- O React + Node.js permanece independente da fachada externa e não foi migrado para `/api/v1`.


## Auditoria da etapa 1

O inventário estático inicial de rotas, handlers, serviços, segurança, testes e lacunas está em [docs/API-AUDIT-STEP-1.md](./API-AUDIT-STEP-1.md). A auditoria confirma que o backend existente deve ser reutilizado, mas não deve ser exposto diretamente a terceiros antes da definição de contratos, identidade de clientes, scopes e isolamento por projeto.

## Plano de implementação completa da API externa — 10 etapas

A API HTTP já possui rotas internas e recursos em diferentes níveis de maturidade. Isso não significa que a fachada externa esteja pronta como produto de integração. A conclusão será acompanhada pelas dez etapas abaixo; uma etapa só será considerada concluída após implementação, testes e documentação do contrato real.

1. **Inventário e auditoria do núcleo existente.** Mapear todas as rotas, handlers delegados, serviços, dependências, payloads, efeitos colaterais e lacunas. Distinguir recursos funcionais, parciais, experimentais e apenas documentados.
2. **Contratos e versionamento.** Definir OpenAPI 3.1 a partir dos handlers reais, schemas de entrada/saída, erros, paginação, limites, compatibilidade e estratégia de versão externa (por exemplo, `/api/v1`). Não inventar contratos para rotas ainda não verificadas.
3. **Fachada externa e camada de casos de uso.** Criar adaptadores/controllers externos que chamem os mesmos serviços do núcleo. Preservar o acesso direto do React aos serviços completos; não migrar o React para a API externa.
4. **Identidade, autenticação e autorização de clientes.** Definir credenciais/tokens por aplicação, escopos, permissões por projeto, revogação, expiração, auditoria e isolamento entre usuários/tenants quando aplicável.
5. **Projetos, dados e contexto.** Formalizar operações externas para projetos, cenas, personagens, conversas vinculadas a projetos, timeline, memória, busca e contexto, respeitando permissões e continuidade opt-in.
6. **Provedores, modelos e credenciais.** Expor catálogo/capacidades e operações autorizadas de configuração sem revelar segredos; manter o cofre Node como fronteira de confiança e preservar no React todos os controles avançados.
7. **Geração, orquestração e jobs.** Padronizar criação, estimativa, consulta, progresso, cancelamento, idempotência, retry, fallback, recuperação e eventos de jobs de vídeo, áudio e tarefas auxiliares.
8. **Mídia, armazenamento e pós-produção.** Formalizar upload/download, biblioteca, referências, exportações, renderização, legendas, restauração e operações de edição com limites, streaming seguro e URLs temporárias quando aplicável.
9. **SDKs, exemplos e integração de clientes.** Gerar/validar SDKs tipados e exemplos para clientes externos (web alternativa, mobile e desktop futuro), sem duplicar o motor de IA nem acoplar o React principal à fachada.
10. **Qualidade, segurança e lançamento.** Cobertura unitária/integração/contrato, testes de autorização e abuso, rate limits, observabilidade, métricas, documentação operacional, migrações compatíveis, testes de carga e verificação de não regressão do React + Node.js.

### Critérios globais de conclusão

- OpenAPI corresponde ao comportamento real e é validado em CI.
- Nenhum segredo de provedor é retornado aos clientes.
- Jobs longos são assíncronos, consultáveis, canceláveis e recuperáveis conforme o tipo de tarefa.
- Escopos e permissões são verificados no servidor em todas as operações protegidas.
- Clientes externos usam contratos estáveis e não precisam conhecer detalhes internos dos provedores.
- O React + Node.js continua sendo a aplicação principal, com todos os recursos e controles avançados; a fachada externa é adicional.
- Testes de regressão comprovam que a implementação da API não remove, simplifica nem quebra funcionalidades do produto principal.

**Estimativa de planejamento:** são 10 etapas macro. Algumas podem ser desenvolvidas em paralelo após a auditoria, mas as etapas 1–4 estabelecem a base necessária para liberar uma API externa segura e estável. O número de etapas não significa que todas as funcionalidades internas já estejam implementadas: o inventário da etapa 1 determinará o que existe, o que precisa ser adaptado e o que ainda precisa ser construído.

## Etapa 3 — fachada externa e adaptadores (concluída)

- Implementação da fachada: [server/external-api.mjs](../server/external-api.mjs); montagem HTTP compartilhada: [server/external-api-http.mjs](../server/external-api-http.mjs).
- Testes da fachada: [server/external-api.test.mjs](../server/external-api.test.mjs); testes HTTP reais: [server/external-api-http.test.mjs](../server/external-api-http.test.mjs).
- Relatório: [docs/API-FACADE-STEP-3.md](./API-FACADE-STEP-3.md).
- O módulo adapta projetos, timeline, contexto, catálogo de modelos, estimativas e jobs aos serviços internos existentes.
- O módulo exige callbacks explícitos de autenticação por cliente e autorização de projeto; sem eles, a fábrica falha. ACL de projeto concede acesso somente quando o callback retorna `true`.
- A fachada está montada no listener HTTP de produção por um adaptador compartilhado com testes de integração HTTP. Os endpoints expostos estão listados no OpenAPI; mídia/pós-produção permanecem fora do escopo atual.
- A fachada normaliza erros e jobs e não expõe payloads internos. Mídia/pós-produção permanecem para a etapa 8; operações de jobs foram ampliadas na etapa 7.
- O orquestrador agora expõe `estimate` e `enqueue` como casos de uso reutilizáveis, preservando o handler HTTP interno e o acesso direto do React.


## Etapa 4 — autenticação, tokens e permissões (concluída tecnicamente)

- Segurança externa: [server/external-api-security.mjs](../server/external-api-security.mjs).
- Testes: [server/external-api-security.test.mjs](../server/external-api-security.test.mjs).
- Relatório: [docs/API-AUTH-STEP-4.md](./API-AUTH-STEP-4.md).
- O listener HTTP conecta a fachada `/api/v1/*` ao autenticador de bearer token; a sessão cookie do workspace não é aceita como credencial externa.
- Tokens `mfs_` com 256 bits aleatórios são armazenados somente como SHA-256; segredo em texto puro aparece uma vez na criação/rotação.
- Scopes permitidos são explícitos; ACL por projeto nega por padrão e distingue leitura/escrita.
- Administração de clientes externos ocorre por rotas locais protegidas por sessão administrativa: GET/POST `/api/external-clients`, POST `/api/external-clients/{clientId}/rotate` e DELETE `/api/external-clients/{clientId}`.
- Rate limit padrão de 120 chamadas/minuto/cliente e 300 chamadas/minuto por IP e rota, incluindo tentativas sem token válido. Os contadores são locais ao processo; distribuição entre instâncias permanece para etapa 10.
- A fachada não concede CORS amplo. Interface browser cross-origin e painel React de gerenciamento ficam para incrementos posteriores.
- Testes unitários e de integração da fachada cobrem token, hash, expiração, rotação, revogação, scopes, ACL, isolamento do cookie workspace, armazenamento inválido e limites por cliente/origem. O commit final foi validado pelo CI; testes E2E adicionais do deployment permanecem na etapa 10.



## Etapa 5 — projetos, cenas, personagens e contexto (concluída)

- Relatório de escopo e critérios: [docs/API-PROJECTS-STEP-5.md](./API-PROJECTS-STEP-5.md).
- Contrato OpenAPI 3.1 atualizado para a versão documental 1.2.0: [docs/openapi/openapi.yaml](./openapi/openapi.yaml).
- Projetos: GET/POST `/api/v1/projects`, GET/PATCH `/api/v1/projects/{projectId}`. A criação concede ACL read/write à aplicação criadora; arquivamento usa `archived=true`, sem exclusão física.
- Cenas: GET/POST `/api/v1/projects/{projectId}/scenes`, GET/PUT/DELETE `/api/v1/projects/{projectId}/scenes/{recordId}`.
- Personagens: GET/POST `/api/v1/projects/{projectId}/characters`, GET/PUT/DELETE `/api/v1/projects/{projectId}/characters/{recordId}`.
- Coleções de cenas/personagens usam paginação `limit` (1–200) e `offset`. IDs e campos essenciais são validados; cenas não podem referenciar personagens inexistentes e personagens em uso por cenas não podem ser excluídos.
- Busca contextual lexical: GET `/api/v1/projects/{projectId}/search?q=...`, com limite de 1–30 resultados.
- Contexto narrativo: POST `/api/v1/projects/{projectId}/context`. Continuidade aprovada e imagens de referência são explicitamente opt-in e desativadas por padrão na API externa. Chamadas internas existentes mantêm os padrões anteriores.
- Criação e escrita exigem `projects:write` e ACL write; leitura exige scope e ACL read. Projetos fora da ACL permanecem indistinguíveis de recursos inexistentes.
- React + Node.js continua usando diretamente os serviços internos completos; não foi migrado para a fachada externa.


## Etapa 6 — provedores, modelos e credenciais (concluída)

- Auditoria e estado atual: [docs/API-PROVIDERS-STEP-6.md](./API-PROVIDERS-STEP-6.md).
- OpenAPI 3.1.0 atualizado para 1.4.0: [docs/openapi/openapi.yaml](./openapi/openapi.yaml).
- CI web validado no commit `129cdca56982c9ca007a52eea111f94464fb2d22`: 186 testes backend aprovados, lint OpenAPI aprovado e build React aprovado. [Execução #50852051517](https://github.com/elilopes/videos-multi-IA-node/actions/runs/50852051517).
- A fachada já expõe catálogo de provedores/modelos, modelos por provedor, estado de conta e metadados seguros de credenciais.
- `credentials:read` autoriza somente metadados. `credentials:write` é alto privilégio e deve ser concedido pelo administrador do workspace; permite substituir/remover credenciais globais do cofre compartilhado. PUT/DELETE nunca retornam segredos.
- PUT/DELETE e POST `/api/v1/providers/{providerId}/credentials/test` completam o ciclo externo. Testes usam probes sem efeitos colaterais; provedores sem probe seguro retornam `501 not_supported`. Veo valida OAuth da Service Account, sem garantir permissão de geração no Vertex AI.
- Relatório detalhado e limites: [docs/API-PROVIDERS-STEP-6.md](./API-PROVIDERS-STEP-6.md).
- O React + Node.js mantém acesso direto ao cofre e aos adaptadores internos; nenhum fluxo do frontend foi migrado para a fachada.

## Etapa 8 — mídia, armazenamento e pós-produção (iniciada)

- Auditoria inicial e plano de integração: [docs/API-MEDIA-STEP-8.md](./API-MEDIA-STEP-8.md).
- Serviços internos existentes: `server/object-storage.mjs` e `server/video-post-production.mjs`; ambos já possuem testes próprios.
- A fachada externa ainda não expõe rotas de mídia/armazenamento/pós-produção. Os scopes `media:read`, `media:write` e `postproduction:run` já estão cadastrados, mas ainda não autorizam operações não implementadas.
- O armazenamento oferece upload por stream, hash SHA-256 e isolamento de leitura por projeto; ainda não oferece listagem de objetos nem sincronização automática de exclusões com a coleção `assets`.
- O renderizador FFmpeg suporta composição, transições, áudio, overlays, máscaras, estabilização e melhoria de imagem; atualmente a execução é síncrona e a consulta de exportação não associa o ID ao projeto. A fachada deverá acrescentar ACL e vínculo projeto/exportação antes de expor downloads.
- A etapa permanece em auditoria/planejamento; endpoints externos, contrato OpenAPI e testes HTTP ainda serão implementados.



## Etapa 7 — geração, orquestração e gerenciamento de jobs (concluída)

- A fachada externa cria jobs de geração, consulta jobs individuais e lista jobs por projeto com paginação `limit`/`offset`.
- `Idempotency-Key` é persistida por cliente, vinculada ao hash do payload e limitada às 5.000 chaves mais recentes. Repetições idênticas retornam os jobs existentes; payload divergente com a mesma chave retorna HTTP 409.
- `POST /generation/jobs/{jobId}/retry` permite reexecutar jobs `failed` ou `interrupted` quando o payload original está disponível. O orquestrador persiste payloads localmente com permissões restritas para permitir recuperação.
- `DELETE /generation/jobs/{jobId}` exige `generation:cancel` e cancela apenas jobs ainda em fila. Jobs já submetidos ao provedor ou em execução retornam HTTP 409; não se promete cancelamento remoto.
- A resposta normalizada informa `cancellable`; payloads internos do provedor continuam fora da resposta externa.
- OpenAPI 3.1 atualizado para 1.5.0 e testes específicos adicionados. GitHub Actions: [execução #6 — 186 testes aprovados, build TypeScript aprovado e compilação Python aprovada](https://github.com/elilopes/videos-multi-IA-node/actions/runs/50859883498). Seis testes condicionais de mídia foram ignorados porque FFmpeg/ffprobe não estão instalados no runner.

## Etapa 9 — SDKs e integração com interfaces externas (iniciada)

- SDK TypeScript/JavaScript: `sdks/typescript`, baseado em Fetch e sem dependência de runtime adicional.
- Cliente Python: `sdks/python`, baseado exclusivamente na biblioteca padrão.
- Ambos cobrem saúde, projetos, criação/listagem/consulta de jobs, retry e cancelamento de jobs enfileirados.
- O SDK aceita URL base versionada e token de aplicação. Tokens privilegiados não devem ser embutidos em aplicações web públicas; interfaces web/mobile devem intermediar operações privilegiadas por backend seguro.
- A etapa permanece em evolução: exemplos de integração por plataforma, geração automatizada a partir do OpenAPI, publicação versionada e validação em ambientes reais ainda serão feitos.

## SDKs e integração externa

A API externa `/api/v1` possui SDK inicial para TypeScript/JavaScript em `sdks/typescript` e cliente Python de biblioteca padrão em `sdks/python`. Os clientes recebem a URL raiz versionada e um token de aplicação; tokens privilegiados devem permanecer no backend ou em um gerenciador de segredos, nunca em bundles públicos de navegador.

### Jobs de geração

- `POST /generation/jobs`: enfileira geração.
- `GET /generation/jobs?projectId=...&limit=50&offset=0`: lista jobs com paginação.
- `GET /generation/jobs/{jobId}`: consulta estado.
- `POST /generation/jobs/{jobId}/retry`: reenvia jobs com falha ou interrompidos, usando o payload preservado.
- `DELETE /generation/jobs/{jobId}`: cancela somente enquanto o job está na fila.
- O cancelamento exige o escopo `generation:cancel`. Jobs já submetidos ao provedor ou em execução retornam HTTP 409; não há promessa de cancelamento remoto.
- A listagem retorna `page.limit`, `page.offset`, `page.total` e `page.hasMore`.

O backend persiste a chave `Idempotency-Key` por cliente, vinculada ao hash do payload. Repetir a mesma chave e o mesmo payload retorna os jobs originais; reutilizar a chave com payload diferente retorna HTTP 409. O histórico mantém até 5.000 chaves mais recentes.

### Limites da implementação

Os SDKs cobrem a superfície estável disponível nesta etapa e não substituem o acesso completo do React + Node.js aos serviços internos. Operações de mídia, armazenamento e pós-produção permanecem na etapa 8.
