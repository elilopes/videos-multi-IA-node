# Etapa 6 — API de provedores, modelos e credenciais

## Estado

**Em andamento — primeira fatia funcional integrada.** Esta entrega inicia a exposição externa do catálogo real de capacidades, do estado de conta já disponível no núcleo e de metadados não secretos do cofre. Não declara a etapa concluída: operações externas de escrita/rotação/teste de credenciais ainda precisam ser implementadas e validadas.

## Auditoria do núcleo existente

- Catálogo efetivo de modelos de vídeo: `server/video-capabilities.mjs`, por meio de `listVideoModelCapabilities()`. O catálogo contém limites, resoluções, modos, áudio, extensão, prontidão do adaptador e, quando cadastrados, dados de preço.
- Estado de contas: `server/provider-account-status.mjs`, reutilizado com o transporte autenticado `providerCall`. Kling e Runway possuem consultas de saldo implementadas; Veo, Replicate e fal retornam explicitamente `not_supported`, sem saldo inventado.
- Cofre: `readVault()` / `writeVault()` no backend Node, com AES-256-GCM e arquivo privado. A rota interna `/api/provider-credentials/{providerId}` já oferece GET/PUT/DELETE sob a sessão do workspace. GET retorna apenas configuração e metadados; os valores secretos não são devolvidos.
- Adaptadores de transporte: `/api/providers/request` usa políticas fixas de host e credenciais recuperadas no servidor. O navegador não recebe chaves, JWTs ou Service Account JSON.
- `src/lib/providers.ts` é um catálogo informativo de UI que mistura provedores ativos e planejados. Ele não é usado como fonte de prontidão externa: a fachada usa capacidades do backend e os provedores configurados no cofre.

## Endpoints externos adicionados

Todos exigem Bearer token de aplicação:

| Método | Rota | Scope | Conteúdo |
|---|---|---|---|
| GET | `/api/v1/providers` | `providers:read` | Catálogo de provedores configurados e capacidades reais; mantém `models` para compatibilidade |
| GET | `/api/v1/providers/{providerId}/models` | `providers:read` | Capacidades dos modelos de um provedor |
| GET | `/api/v1/providers/accounts` | `providers:read` | Estado e saldo somente quando suportado pelo adaptador |
| GET | `/api/v1/providers/credentials` | `credentials:read` | Metadados seguros do cofre, sem conteúdo secreto |

O scope `credentials:read` foi adicionado à allowlist de aplicações externas. Não concede escrita no cofre.

## Segurança e limites

- Os metadados de credenciais passam por allowlist: providerId, configured, tipo de credencial, modelo e região. API keys, secrets, private keys, Service Account JSON, JWTs, access tokens e headers não são serializados.
- Respostas de erro de consulta de saldo são normalizadas; corpo bruto do provedor não é repassado.
- O catálogo não transforma provedores planejados da UI em adaptadores prontos. Um provedor sem capacidades efetivas aparece somente quando sua configuração está presente no backend, e sem inventar modelos.
- Os novos endpoints não modificam a UI React nem os handlers internos de credenciais.

## Próximos incrementos obrigatórios antes de concluir a etapa

1. Definir e implementar o limite de autoridade para escrita externa de credenciais. O cofre atual é compartilhado pelo workspace; não permitir que uma aplicação externa sobrescreva credenciais globais sem autorização administrativa explícita e testes de isolamento.
2. Adicionar operações de criação/atualização/remoção com segredo write-only, rotação e validação de payload por tipo (Kling API Key e AK/SK, Veo Service Account, provedores API Key e OpenAI-compatible).
3. Adicionar teste de conexão por provedor usando os adaptadores existentes, com timeout, allowlist e resposta sanitizada.
4. Distinguir configuração salva, adaptador pronto, conectividade verificada e disponibilidade de modelo. Não usar um único booleano para representar esses estados.
5. Revisar preços e créditos para indicar fonte, unidade, timestamp e defasagem; nunca confundir saldo com custo estimado.
6. Cobrir integração HTTP real, scopes, ausência de vazamento de segredos, falhas de upstream, regressão React e CI completo.

## Arquivos desta fatia

- `server/external-api-providers.mjs`
- `server/external-api-providers.test.mjs`
- `server/external-api.mjs`
- `server/external-api-security.mjs`
- `server/index.mjs`
- `server/external-api.test.mjs`
- `docs/openapi/openapi.yaml` (OpenAPI 3.1.0, contrato 1.3.0)

## Critério de conclusão

A etapa só poderá ser marcada como concluída após CRUD seguro de credenciais autorizado, teste de conexão, integração com serviços internos, OpenAPI validado, suíte backend, build React e CI aprovados.
