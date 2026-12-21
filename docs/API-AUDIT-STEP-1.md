# Auditoria técnica da API — Etapa 1

**Escopo:** inventário estático do backend Node.js, roteador HTTP, módulos de serviço, persistência, autenticação e testes existentes no branch `main`.

**Regra arquitetural:** React + Node.js permanece o produto principal, com acesso completo ao núcleo. Esta auditoria não altera o frontend, não migra o React para consumir a fachada externa e não implementa ainda a API pública/versionada.

## 1. Resultado executivo

O repositório já contém um backend HTTP funcional e vários serviços especializados. O roteador principal está em `server/index.mjs` (1.264 linhas na revisão auditada), com 83 caminhos literais distintos identificados por comparações de rota, além de rotas dinâmicas, prefixos e handlers delegados. Esse número é um inventário estático de caminhos literais, não uma contagem de operações HTTP nem uma afirmação de que todos os fluxos estão completos.

A estrutura atual é adequada como backend do produto principal, mas ainda não constitui uma API externa pronta para terceiros: o contrato não está versionado, a autenticação é uma sessão de workspace compartilhada, não há escopos/tokens por aplicação nem isolamento multiusuário por projeto, e os formatos de erro e ciclo de vida dos jobs variam entre módulos.

### Classificação geral

| Domínio | Situação observada | Reutilização para fachada externa |
|---|---|---|
| Sessão e cofre | Implementação existente, sessão única de workspace | Reutilizar mecanismos de cofre; criar identidade/escopos externos |
| Dados de projeto | Serviço persistente e sincronização genérica | Reutilizar com validação de propriedade, schemas e filtros |
| Contexto e memória | Busca lexical, índice vetorial e detecção narrativa | Reutilizar casos de uso, formalizar limites e contratos |
| Provedores | Cofre, proxy de chamadas e status de contas | Reutilizar; nunca expor segredos nem permitir hosts arbitrários |
| Geração de vídeo | Jobs e orquestrador com adapters online e locais | Reutilizar; normalizar estados, idempotência e eventos |
| ComfyUI / IA local | Runtime, proxy, instalação e execução local | Exposição externa muito restrita; manter operações locais como capacidade privilegiada |
| Mídia e armazenamento | Object storage por projeto, upload/download/delete | Reutilizar após reforçar quota, autorização e validação de conteúdo |
| Pós-produção | Renderização FFmpeg e exportação | Reutilizar com limites de recursos e job assíncrono |
| Legendas / avatar / LIBRAS | Módulos especializados e jobs próprios | Reutilizar seletivamente; contratos e estados precisam ser uniformizados |
| Testes | Testes unitários e integração Node existentes | Ampliar para testes de contrato e autorização por escopo |

## 2. Inventário do roteador

### Sessão, autenticação e configuração
- `GET /api/health`
- `GET /api/session/status`, `POST /api/session/setup`
- `POST /api/session`, `GET /api/session`, `DELETE /api/session`
- `PUT /api/session/password`
- `GET /api/session/recovery/methods`, `GET|PUT|DELETE /api/session/recovery/config`
- `POST /api/session/recovery/request`, `POST /api/session/recovery/complete`
- `GET /api/auth/google/status`, `GET /api/auth/google/start`, `GET /api/auth/google/callback`, `GET|PUT|DELETE /api/auth/google/config`

### Provedores, credenciais e contexto
- `GET|PUT|DELETE /api/provider-credentials/:providerId` (rota dinâmica)
- `GET|PUT|DELETE /api/comfyui/credential`
- `POST /api/providers/request`
- `GET /api/provider-accounts/status`
- `POST /api/context/count`
- `POST /api/prompt-quality/review`
- `POST /api/script-studio`
- `POST /api/edit-director/plan`, `POST /api/edit-director/shorts`

### Projeto, timeline e memória
- `POST /api/project-data/context/build`
- `GET|POST /api/project-data/environments`, `POST /api/project-data/environments/delete`
- `GET /api/project-data/snapshot`, `POST /api/project-data/sync`
- `POST /api/project-data/events`, `GET /api/project-data/timeline`
- `GET /api/project-data/search`
- `GET /api/project-data/vector-index`, `POST /api/project-data/vector-index/reindex`
- `POST /api/project-data/narrative/detect`
- `POST /api/project-data/characters/:characterId/memory-suggestions` (rota dinâmica)

### Geração e orquestração
- `GET /api/video-orchestrator/capabilities`
- `POST /api/video-orchestrator/estimate`
- Handler delegado `/api/video-orchestrator`: plano, orçamento, criação/listagem de jobs e retry.
- Handler delegado `/api/video-jobs`: criação/listagem, consulta, cancelamento, extensão Veo e continuação Kling.
- `GET /api/local/hardware`
- `GET /api/local-ai/ollama`, `GET /api/local-ai/comfyui-detect`, `POST /api/local-ai/download-model`
- Handler delegado para prefixo `/api/local-ai/*`.
- `GET|POST|DELETE /api/storage/objects/:objectId` (upload via PUT no código: confirmar contrato exato na especificação; rota aceita PUT/GET/DELETE).

### ComfyUI, processamento e mídia
- `GET /api/comfyui/runtime`
- `POST /api/comfyui/runtime/install|cancel|start|stop`
- Proxy `/api/comfyui/proxy/*` com validação de destino/caminho
- `GET /api/local/videos/:filename`
- `POST /api/video-post-production/render`, `GET /api/video-post-production/exports/:exportId`
- `GET /api/video-restoration-dependencies/catalog|status`
- `POST /api/video-restoration-dependencies/install|verify-weights|validate-workflow|validate-pipeline`

### FaceFusion, avatar, legendas e LIBRAS
- FaceFusion: `GET /api/facefusion/status`, `POST /api/facefusion/analyze-frame`, `POST /api/facefusion/jobs`, `GET|DELETE /api/facefusion/jobs/:id`.
- Avatar/Lip Sync: catálogo, hardware, faces, status, install, jobs, output e preflight sob `/api/avatar-lipsync/*`.
- Legendas: `GET /api/subtitles/catalog|status`, `POST /api/subtitles/install|jobs`, `GET|DELETE /api/subtitles/jobs/:id`.
- LIBRAS: central, library, rig inspection, visual status/recognition, segment proposal/extraction, corpus, translation, neural status/translation/review, animation manifest, MMS e Blender preview/render sob `/api/libras/*`.

> O inventário foi extraído do roteador e dos handlers delegados. Os contratos completos de cada payload e resposta ainda precisam ser extraídos dos módulos antes de gerar o OpenAPI. A presença de uma rota não comprova disponibilidade de modelo, runtime, workflow, licença ou hardware para executar a operação.

## 3. Serviços internos identificados

| Serviço/módulo | Responsabilidade identificada | Observações |
|---|---|---|
| `server/project-data.mjs` | Sincronização de coleções, snapshots, eventos, timeline, recuperação lexical | Serviço independente do HTTP; persistência versionada e criptografia opcional via callbacks |
| `server/character-memory.mjs` | Sugestões de memória de personagem | Chama provedor por interface injetada |
| `server/narrative-context.mjs`, `narrative-detection.mjs` | Contexto narrativo e detecção | Separar análise de persistência/aprovação |
| `server/vector-index.mjs`, `context-tokens.mjs` | Índice e contagem de contexto | Confirmar contrato e política de retenção |
| `server/video-jobs.mjs` | Adaptação de provedores, polling, cancelamento, extensão e continuação | Jobs persistidos; cancelamento depende do provedor |
| `server/video-orchestrator.mjs` | Seleção de provedor, fallback, fila, concorrência e orçamento | Estado persistido; há fila global e limites por projeto |
| `server/object-storage.mjs` | Upload, leitura e remoção de objetos por projeto | Limite padrão de 250 MiB; hash SHA-256; metadata inclui projectId |
| `server/video-post-production.mjs` | Renderização e validação de exportação | Operação potencialmente longa; atualmente exposta por chamada de render |
| `server/provider-account-status.mjs` | Consulta de saldo/cota quando o provedor oferece endpoint | Não há saldo uniforme para todos os provedores |
| `server/local-video-runtime.mjs`, `local-model-manager.mjs`, `comfyui-runtime.mjs` | Runtime local, modelos e ComfyUI | Recursos dependem da máquina local e configuração |
| `server/facefusion-runtime.mjs`, `avatar-lipsync.mjs`, `subtitle-runtime.mjs` | Processamento de face, avatar e legendas | Ciclos de jobs próprios; devem ser normalizados sem perder capacidades |
| `server/libras-*.mjs` | Corpus, pipeline neural, Blender/MMS e validação | Alguns recursos dependem de dados, modelos e direitos externos |
| `server/edit-director.mjs`, `script-studio.mjs` | Planejamento de edição e roteiro assistidos por IA | Serviços recebem dependência de chamada de provedor |

## 4. Segurança e identidade — estado encontrado

### Controles existentes
- Sessão por cookie assinado, com atributos HttpOnly e SameSite; validade limitada.
- Verificação de origem/Fetch Metadata antes do roteamento e autenticação para a maior parte das rotas.
- Login com senha armazenada por hash scrypt e limitação básica de tentativas.
- Cofre Node criptografado com AES-256-GCM para credenciais.
- Proxy de provedor com lista de hosts oficiais, restrição de métodos e bloqueio de redirects.
- Proxy ComfyUI com validação de host/caminho e exceção local controlada.
- Storage valida identificadores de projeto/objeto e confere o projectId no acesso ao objeto.
- Testes de segurança verificam sessão, segredo cifrado, rejeição de host arbitrário e configurações de credenciais.

### Lacunas para clientes externos
1. **Sessão compartilhada de workspace:** não existe identidade individual de usuário/cliente nem API keys/tokens de aplicação com scopes.
2. **Autorização por projeto:** os serviços operam em contexto de workspace; não há ACL por usuário/tenant/projeto demonstrada no fluxo auditado.
3. **CORS e origens:** a proteção atual foi desenhada para a aplicação local/origem configurada, não para uma política de múltiplos clientes externos.
4. **Rate limit:** há limites pontuais de login/recuperação e alguns limites de fila/payload; falta política transversal por cliente, rota, custo e concorrência.
5. **Auditoria de operações:** não foi identificado um log de auditoria uniforme com principal, escopo, projeto, operação e resultado.
6. **Erros:** predomina `{ error: string }`; os módulos variam em códigos/status e envelopes. Padronizar sem quebrar consumidores atuais.
7. **Idempotência:** não foi identificado suporte transversal a `Idempotency-Key` para criação de jobs e uploads.
8. **Contratos:** não foi identificado arquivo OpenAPI nem validação sistemática de schemas no roteador; há validações manuais locais.
9. **Exposição de recursos locais:** hardware, instalação de runtime, downloads, ComfyUI e inferência local exigem scopes privilegiados e, em alguns casos, devem permanecer disponíveis somente para clientes locais confiáveis.

**Conclusão de segurança:** a sessão atual pode proteger o uso do workspace principal, mas não deve ser reaproveitada como mecanismo de autenticação de terceiros. A etapa 4 precisa criar credenciais de cliente e autorização granular antes de liberar a fachada em ambientes externos.

## 5. Contratos e consistência observados

- Prefixo atual é `/api`; não existe namespace externo `/api/v1`.
- O roteamento é manual em um único servidor HTTP; módulos especializados recebem `req`, `res`, `URL` e callbacks de leitura/envio.
- Limites de corpo variam por endpoint (de poucos KiB até 12 MiB; upload binário tem limite próprio de 250 MiB).
- Jobs têm estados e semânticas específicas por serviço; por exemplo, video-jobs usa consulta/cancelamento próprios, enquanto o orquestrador tem fila e retry. Não unificar nomes de estado sem tabela de mapeamento.
- Alguns endpoints respondem 200 mesmo quando iniciam tarefas, outros usam 202; renderização de pós-produção atualmente é síncrona na interface HTTP.
- O cancelamento de jobs não é uniforme: alguns módulos usam POST, outros DELETE; provedores podem não suportar cancelamento remoto.
- O formato de resposta de sucesso varia (`job`, `jobs`, `result`, objetos diretos e streams de mídia).
- `project-data.sync` aceita coleções e registros genéricos do conjunto permitido; a fachada externa deverá impor schemas por coleção, limites de campos e política de escrita, em vez de expor a sincronização interna sem filtro.

## 6. Testes existentes e limites desta auditoria

Foram identificados testes dedicados para segurança, project-data, storage, jobs, orquestrador, provedores, runtime local, ComfyUI, FaceFusion, pós-produção, legendas, LIBRAS, contexto e outros serviços. O script `npm run test:server` executa `node --test server/*.test.mjs src/lib/*.test.mjs`.

Esta etapa foi uma auditoria estática dos arquivos disponíveis no branch `main`. Não foi executada uma cópia local do projeto nem a suíte completa nesta sessão; portanto, este documento não declara que o build ou os testes passaram nesta revisão. A execução integral da suíte e a medição de cobertura devem ser registradas antes de mudanças estruturais.

## 7. Riscos e prioridades para as próximas etapas

| Prioridade | Lacuna | Tratamento |
|---|---|---|
| P0 | Ausência de identidade de cliente e scopes | Resolver na etapa 4 antes de acesso externo |
| P0 | Ausência de ACL/isolamento por projeto para múltiplos clientes | Definir modelo de ownership e enforcement no serviço |
| P0 | Rotas administrativas/locais não distinguem cliente externo privilegiado | Negar por padrão e conceder scopes explícitos |
| P1 | Ausência de OpenAPI e schemas compartilhados | Etapa 2: contratos derivados dos handlers reais |
| P1 | Erros, jobs e códigos HTTP heterogêneos | Definir adaptadores de compatibilidade na fachada |
| P1 | Sem idempotência e auditoria transversal | Adicionar ao limite externo sem alterar o fluxo React |
| P2 | Roteador monolítico e módulos com contratos variados | Criar fachada/registry externo gradualmente; não fazer refactor disruptivo |
| P2 | Operações longas síncronas | Expor jobs assíncronos externos apoiados nos serviços existentes |

## 8. Critério de encerramento da etapa 1

A etapa 1 está concluída como **inventário estático inicial**: rotas, módulos, mecanismos de segurança, contratos heterogêneos e principais lacunas foram registrados. A auditoria detalhada de payloads/retornos de cada handler delegado poderá ser aprofundada durante a etapa 2, quando cada operação externa for selecionada para especificação. Nenhum endpoint externo novo foi publicado nesta etapa.

## 9. Arquivos de referência

- `server/index.mjs`
- `server/project-data.mjs`
- `server/video-jobs.mjs`
- `server/video-orchestrator.mjs`
- `server/object-storage.mjs`
- `server/provider-account-status.mjs`
- `server/video-post-production.mjs`
- `server/security.test.mjs`
- `package.json`
