# Etapa 6 — API de provedores, modelos e credenciais

## Estado

**Concluída e validada pelo CI web.** Commit validado: `129cdca56982c9ca007a52eea111f94464fb2d22`; execução [GitHub Actions #50852051517](https://github.com/elilopes/videos-multi-IA-node/actions/runs/50852051517). A fachada externa expõe catálogo, capacidades, estado de contas e ciclo de vida de credenciais. A API usa os serviços e o cofre do backend Node; a interface React mantém seu acesso interno direto.

## Auditoria do núcleo existente

- Catálogo de modelos: `server/video-capabilities.mjs`, via `listVideoModelCapabilities()`. Retorna capacidades registradas, restrições, áudio, extensão, preços quando disponíveis e prontidão do adaptador.
- Estado de contas: `server/provider-account-status.mjs`, usando `providerCall`. Kling e Runway possuem consultas oficiais implementadas. Veo, Replicate e fal indicam `not_supported` para saldo; nenhum saldo é estimado ou inventado.
- Cofre: `readVault()` / `writeVault()` em `server/index.mjs`, AES-256-GCM e arquivo privado. Os handlers internos de credenciais já tinham validação por provedor e GET write-only.
- Transporte: `providerCall` aplica allowlist de provedores, host oficial, política de autenticação, bloqueio de redirecionamento e timeout. A API externa reutiliza o transporte, sem retornar tokens ou corpos brutos do upstream.
- Catálogo de UI `src/lib/providers.ts` inclui provedores planejados; ele não é usado como fonte de prontidão. O catálogo externo usa capacidades reais do backend.

## Endpoints externos

Todos exigem Bearer token de aplicação:

| Método | Rota | Scope | Operação |
|---|---|---|---|
| GET | `/api/v1/providers` | `providers:read` | Catálogo e capacidades; mantém o campo `models` |
| GET | `/api/v1/providers/{providerId}/models` | `providers:read` | Modelos/capacidades do provedor |
| GET | `/api/v1/providers/accounts` | `providers:read` | Estado e saldos quando suportados |
| GET | `/api/v1/providers/credentials` | `credentials:read` | Metadados não secretos |
| PUT | `/api/v1/providers/{providerId}/credentials` | `credentials:write` | Cria ou substitui credencial |
| DELETE | `/api/v1/providers/{providerId}/credentials` | `credentials:write` | Remove credencial do cofre |
| POST | `/api/v1/providers/{providerId}/credentials/test` | `credentials:write` | Testa credencial salva ou candidata não persistida |

### Escopos e autoridade

- `credentials:read`: leitura apenas de providerId, estado configurado, tipo, modelo e região.
- `credentials:write`: escopo de alto privilégio. O cofre é compartilhado pelo workspace; quem o concede é o administrador do workspace ao criar/editar a aplicação externa. Uma aplicação com esse scope pode substituir ou remover credenciais globais usadas por integrações do workspace.
- O token da aplicação não é uma sessão do workspace. A API não usa cookie workspace como autenticação alternativa.
- `PUT` substitui a credencial armazenada. A rotação da chave no próprio painel do provedor continua sendo uma ação separada; `DELETE` remove apenas a cópia local e não revoga a chave remota.

## Tipos e validação de credenciais

`server/provider-credentials.mjs` centraliza a normalização e validação do payload da API:
- Kling API Key e Access Key + Secret Key.
- Google Service Account para Veo, com validação de estrutura, chave privada RSA e região.
- OpenAI-compatible, com HTTP permitido apenas para loopback e HTTPS para destinos remotos.
- API Key para os demais provedores registrados, com Base URL opcional restrita à origem oficial do provedor.

Campos inesperados são rejeitados. Limites de tamanho são aplicados antes da persistência. As credenciais são criptografadas no cofre; respostas de PUT/DELETE nunca devolvem o valor recebido. A gravação do cofre usa uma fila de mutação para evitar atualizações concorrentes perdidas, inclusive nos handlers internos que compartilham o arquivo.

## Teste de conexão

- Suporte de probe sem efeitos colaterais: Kling (consulta de custos/pacotes), Runway (organização), OpenAI e OpenAI-compatible (modelos), Gemini (modelos), Claude (modelos).
- Veo verifica emissão do token OAuth da Service Account. Isso **não** prova permissão de invocação do Vertex AI nem submete geração billable.
- Provedores sem endpoint seguro e documentado de verificação retornam `501 not_supported`; não é enviada uma geração de vídeo de teste nem se inventa um endpoint.
- Credencial candidata pode ser enviada no body de teste. Ela é validada e usada somente em memória, sem ser persistida.
- Estados retornados: `authenticated`, `invalid_credentials`, `error`, `not_supported`. Erros de upstream e headers de autenticação nunca são devolvidos.

## Estado de configuração, capacidades e saldo

- `configured` informa apenas se existe credencial local salva.
- `adapterReady` vem do catálogo real de capacidades e não equivale a conectividade.
- O resultado de teste informa se o probe de autenticação foi aceito; não garante disponibilidade do modelo, quota ou permissão de geração.
- Saldos são publicados apenas quando o serviço oficial retorna um valor verificável. Custo estimado por geração continua separado de saldo.
- Não há preço nem saldo inventado para provedores que não fornecem essa informação.

## Arquivos

- `server/provider-credentials.mjs` e `server/provider-credentials.test.mjs`
- `server/external-api-providers.mjs` e `server/external-api-providers.test.mjs`
- `server/external-api.mjs` e `server/external-api.test.mjs`
- `server/external-api-http.test.mjs`
- `server/external-api-security.mjs`
- `server/index.mjs`
- `docs/openapi/openapi.yaml` — OpenAPI 3.1.0, contrato 1.4.0.

## Critérios de conclusão

- [x] Auditoria dos serviços existentes e adaptação sem duplicar transporte de provedor.
- [x] Catálogo de provedores/modelos e status de conta com dados reais.
- [x] Metadados de credenciais sem segredos.
- [x] Criar/substituir/remover credenciais com scope de alto privilégio.
- [x] Testar credencial salva ou candidata com probes seguros e estados explícitos.
- [x] Validação de payloads por tipo e proteção contra host arbitrário.
- [x] Serialização de mutações do cofre compartilhado.
- [x] Testes de fachada e montagem HTTP real para o ciclo de credenciais.
- [x] Contrato OpenAPI atualizado para 1.4.0.
- [x] CI web: `npm run test:server` — 186 testes aprovados, 0 falhas.
- [x] Lint OpenAPI 3.1: `npx @redocly/cli lint docs/openapi/openapi.yaml` aprovado.
- [x] Build React: `npm run build` aprovado (`✓ built in 4.00s`).

O job desktop do mesmo workflow é uma verificação independente da camada Tauri/Rust; não é dependência da fachada externa Node.js. O job web acima concluiu com sucesso.
