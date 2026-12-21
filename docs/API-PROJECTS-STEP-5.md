# Etapa 5 — API de projetos, cenas, personagens e contexto

## Estado

**Em andamento.** A primeira fatia de leitura foi adicionada à fachada externa /api/v1. Ainda não é um CRUD completo.

## Operações já expostas

| Método | Rota | Scope | ACL |
|---|---|---|---|
| GET | /api/v1/projects | projects:read | Lista somente projetos com ACL read |
| GET | /api/v1/projects/{projectId}/snapshot | projects:read | read |
| GET | /api/v1/projects/{projectId}/timeline | projects:read | read |
| POST | /api/v1/projects/{projectId}/context | context:read | read |
| GET | /api/v1/projects/{projectId}/scenes | projects:read | read |
| GET | /api/v1/projects/{projectId}/characters | projects:read | read |

A listagem retorna somente identificadores, data de atualização e contagens por coleção. Projetos fora da ACL são omitidos. As rotas de cenas e personagens reutilizam projectData.snapshot, sem criar outro armazenamento.

## Regras preservadas

- A fachada reutiliza projectData e buildContext existentes.
- Toda leitura por projeto valida o ID, scope e ACL antes de acessar os dados.
- A API não retorna projetos fora da ACL.
- O React continua acessando o serviço interno completo, sem migrar para /api/v1.
- Conversas e mensagens continuam vinculadas a um projeto; não há endpoint de chat independente.
- Contexto visual e memória continuam opt-in; esta fatia não ativa continuidade automaticamente.

## Próximas entregas

1. CRUD de projetos, após definir criação/remoção e concessão de ACL sem criar projetos órfãos ou bloquear o proprietário.
2. CRUD de cenas e personagens com schemas específicos, validação de referências e proteção contra sobrescrita concorrente.
3. Operações de conversas e mensagens vinculadas a projeto, com paginação e limites.
4. Busca lexical/híbrida por projeto, com filtros de coleção e limites de contexto.
5. Memórias e continuidade com flags explícitas, seleção de personagens/ambientes e aprovação humana para mudanças narrativas.
6. Contratos OpenAPI, testes HTTP reais e regressão do React para cada operação de escrita.

## Critérios de conclusão

- [ ] CRUD de projetos com propriedade/ACL consistente e operações destrutivas protegidas.
- [ ] CRUD de cenas e personagens validado por schemas e isolamento de projeto.
- [ ] Conversas e mensagens sempre vinculadas a projeto.
- [ ] Busca, timeline e contexto com paginação/limites documentados.
- [ ] Continuidade e memória estritamente opt-in; alterações de identidade/evolução exigem aprovação quando aplicável.
- [ ] Testes unitários e HTTP cobrindo 401/403/404, ACL cruzada, validação, conflitos e payload excessivo.
- [ ] OpenAPI e documentação correspondem aos handlers reais.
- [ ] React + Node.js permanece funcional e com acesso integral aos serviços internos.

## Limitações conhecidas

- Não há ainda criação ou exclusão de projetos na fachada.
- Não há endpoints externos de escrita para cenas ou personagens.
- Os registros de cenas/personagens usam o formato já armazenado pelo núcleo; schemas de escrita serão definidos após auditoria dos validadores e consumidores internos.
- Limites distribuídos e auditoria persistente pertencem ao hardening da etapa 10.
