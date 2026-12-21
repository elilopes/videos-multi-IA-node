# Etapa 5 — API de projetos, cenas, personagens e contexto

## Estado

**Concluída.** A etapa cobre operações de projeto, cenas, personagens, busca lexical e construção de contexto. A validação web do GitHub Actions (run 2055, commit bca4310) aprovou testes do backend, lint OpenAPI 3.1 e build React.

## Endpoints externos

| Método | Rota | Scope | ACL |
|---|---|---|---|
| GET | /api/v1/projects | projects:read | Filtra por read |
| POST | /api/v1/projects | projects:write | Concede read/write ao criador após persistir |
| GET | /api/v1/projects/{projectId} | projects:read | read |
| PATCH | /api/v1/projects/{projectId} | projects:write | write |
| GET | /api/v1/projects/{projectId}/snapshot | projects:read | read |
| GET | /api/v1/projects/{projectId}/timeline | projects:read | read |
| GET/POST | /api/v1/projects/{projectId}/scenes | projects:read / projects:write | read/write |
| GET/PUT/DELETE | /api/v1/projects/{projectId}/scenes/{recordId} | projects:read / projects:write | read/write |
| GET/POST | /api/v1/projects/{projectId}/characters | projects:read / projects:write | read/write |
| GET/PUT/DELETE | /api/v1/projects/{projectId}/characters/{recordId} | projects:read / projects:write | read/write |
| GET | /api/v1/projects/{projectId}/search?q=... | projects:read | read |
| POST | /api/v1/projects/{projectId}/context | context:read | read |

## Regras de projeto e ACL

- Projeto novo é persistido no armazenamento central antes da concessão da ACL.
- A aplicação criadora recebe read e write no projeto criado.
- Se a persistência da ACL falhar, a fachada tenta remover o projeto recém-criado para não deixar um recurso sem proprietário autorizado.
- A ACL é persistida no registro da aplicação externa; não há autorização implícita por ID.
- Metadados podem ser atualizados; arquivamento usa archived=true. Projetos arquivados ficam somente leitura para operações de escrita; a aplicação com ACL write pode restaurar com archived=false.
- Não existe exclusão física de projeto pela API externa. Isso evita apagar acidentalmente conversas, mensagens, mídia e histórico.

## Cenas e personagens

- CRUD reutiliza projectData.sync e projectData.snapshot.
- Listagens aceitam limit entre 1 e 200 e offset não negativo.
- POST cria um ID quando omitido; PUT exige registro existente.
- IDs são limitados a 128 caracteres seguros.
- Personagens precisam de nome; cenas precisam de título ou nome.
- characterIds de cenas é validado contra personagens existentes no mesmo projeto.
- Um personagem referenciado por cenas não pode ser excluído; a API responde 409 character_in_use.
- O ID e projectId são controlados pelo servidor, evitando mover registros entre projetos via payload.

## Busca e contexto

- A busca externa usa o mecanismo lexical existente projectData.retrieve, com query de até 500 caracteres e 1–30 resultados.
- A busca não liga memória nem continuidade.
- POST /context permite escolher cena, personagens e ambiente.
- includeContinuity e includeReferenceImages são false por padrão para clientes externos.
- Quando solicitados explicitamente, podem ser incluídos dados de evolução/continuidade aprovados e imagens de referência.
- Os callers internos do React mantêm os padrões anteriores (includeContinuity=true, includeReferenceImages=true), preservando o comportamento existente.

## Testes adicionados/atualizados

- Fachada: criação de projeto, rollback quando a ACL falha, atualização de metadados, ACL de leitura/escrita, CRUD de cenas/personagens, validação de nomes, paginação, integridade das referências e busca lexical.
- Segurança: concessão de ACL limitada a aplicações com projects:write e persistência após reload.
- Armazenamento: criação persistente de projeto e remoção de rollback.
- Contexto narrativo: continuidade e imagens opt-in na API externa, preservando defaults dos callers internos.
- Listener HTTP: fluxo real de criação de projeto, concessão ACL, atualização de projeto e CRUD de cena/personagem.

## Critérios de conclusão

- [x] Listar projetos filtrados por ACL.
- [x] Criar projetos e conceder ACL read/write ao criador.
- [x] Consultar/atualizar metadados e arquivar sem exclusão destrutiva.
- [x] CRUD de cenas e personagens.
- [x] Validar IDs, campos essenciais e referências entre cenas/personagens.
- [x] Bloquear exclusão de personagem em uso.
- [x] Paginação de cenas/personagens e timeline.
- [x] Busca lexical por projeto com limite.
- [x] Contexto narrativo com continuidade/imagens explicitamente opt-in para clientes externos.
- [x] Atualizar contrato OpenAPI 3.1 e referência da API.
- [x] Preservar React + Node.js como aplicação principal com acesso direto aos serviços internos.
- [x] Aprovar execução do CI: testes backend, build React e lint OpenAPI aprovados no run 2055. A verificação desktop do workflow segue independente e não bloqueia a fachada web Node.js.

## Limitações deliberadas

- A busca externa nesta etapa é lexical (lexical-bm25-lite); a busca híbrida/embeddings não é anunciada como endpoint pronto.
- Não há CRUD externo de conversas/mensagens isolado. Elas permanecem vinculadas ao projeto e acessíveis conforme as operações de snapshot/contexto já documentadas.
- Exclusão física de projeto não é exposta; arquivamento é reversível por metadado.
- Atualizações de cena/personagem são substituições completas do registro, não patches parciais.
