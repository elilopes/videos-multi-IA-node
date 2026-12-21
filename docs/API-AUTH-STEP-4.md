# Etapa 4 — autenticação, autorização, tokens e permissões

## Implementação

A autenticação externa está implementada em `server/external-api-security.mjs` e foi conectada ao listener HTTP em `server/index.mjs`. O namespace `/api/v1/*` agora encaminha para a fachada com autenticação bearer real; não utiliza o cookie de sessão do workspace.

## Tokens

- Prefixo: `mfs_`.
- Entropia: 32 bytes aleatórios criptograficamente seguros, codificados em base64url.
- Persistência: somente SHA-256 do token; o segredo em texto puro é retornado uma única vez na criação/rotação.
- Identificador público da aplicação: `cli_` + 96 bits aleatórios.
- Revogação e rotação invalidam imediatamente o token anterior.
- Expiração opcional, com validação de data futura.
- Arquivo: `data/external-api-clients.json` (configurável por `MULTIAI_EXTERNAL_CLIENTS_PATH`), diretório e arquivo com permissões restritas quando suportadas pelo sistema operacional.

Como os tokens têm alta entropia aleatória, SHA-256 é usado para indexação/validação sem armazenar o segredo. O arquivo não contém tokens em texto puro.

## Scopes suportados

- `projects:read`
- `projects:write`
- `context:read`
- `providers:read`
- `generation:estimate`
- `generation:create`
- `generation:read`
- `media:read`
- `media:write`
- `postproduction:run`

Scopes de mídia e pós-produção estão reservados para as operações da etapa 8; concedê-los agora não cria endpoints correspondentes. Não há scope wildcard nem `admin:*` para clientes externos.

## ACL por projeto

Cada aplicação recebe um mapa explícito `projectAccess`, por exemplo:

```json
{
  "project_alpha": ["read"],
  "project_beta": ["read", "write"]
}
```

- Sem entrada para um projeto, o acesso é negado.
- `write` também concede `read`.
- `read` não concede `write`.
- A criação administrativa valida os IDs contra os projetos existentes no serviço de projetos.
- A fachada retorna 404 quando o cliente não tem acesso, evitando revelar a existência de projetos.

## Administração local protegida

Rotas do workspace (não fazem parte da API externa):
- `GET /api/external-clients`: lista aplicações e scopes, sem hashes nem tokens.
- `POST /api/external-clients`: cria uma aplicação, retorna o token uma única vez.
- `POST /api/external-clients/{clientId}/rotate`: rotaciona o token e retorna o novo segredo uma única vez.
- `DELETE /api/external-clients/{clientId}`: revoga a aplicação.

Todas exigem sessão administrativa válida e validação de origem do workspace. A criação recebe `name`, `scopes`, `projectAccess` e `expiresAt` opcional.

## Rate limiting

O padrão é 120 requisições por minuto por aplicação, configurável por:
- `MULTIAI_EXTERNAL_API_RATE_LIMIT`
- `MULTIAI_EXTERNAL_API_RATE_WINDOW_MS`

A janela é em memória por processo; reiniciar o Node reinicia os contadores. Para execução multi-instância, será necessário mover o contador para um armazenamento compartilhado. Limites de custo/quota por provedor e projeto permanecem nas etapas de orquestração e lançamento.

## Isolamento e compatibilidade

- O cookie `multiai_session` não autentica chamadas externas.
- Credenciais inválidas recebem 401; scopes insuficientes recebem 403; ACL negativa recebe 404; excesso de chamadas recebe 429.
- O React continua usando os endpoints internos existentes, sem migrar para `/api/v1`.
- O gerenciamento de clientes externos é separado da administração de credenciais dos provedores.
- Tokens e hashes nunca são incluídos na listagem administrativa.

## Reforços aplicados na revisão de conclusão\n\n- Validação fail-closed dos registros persistidos: formato do identificador, hash SHA-256, nome, scopes, ACL, datas e duplicidade. Arquivo inválido é preservado e impede a autenticação, em vez de ser aceito parcialmente.\n- Configuração de rate limit inválida é rejeitada na inicialização.\n- A autorização `generation:create` ocorre antes da leitura do corpo de até 12 MiB, evitando que clientes sem scope consumam o parser de payloads grandes.\n- Teste de integração da fachada com o módulo real de tokens comprova Bearer, ACL, scopes e rejeição do cookie da sessão workspace.\n\n## Limitações ainda abertas

1. Rate limit distribuído para múltiplas instâncias.
2. Auditoria persistente de cada chamada externa e de alterações administrativas.
3. Interface visual de gerenciamento de clientes no React; nesta etapa há endpoints administrativos protegidos para permitir integração posterior.
4. CORS explícito por aplicação/origem. A API não concede CORS amplo; chamadas browser cross-origin não são habilitadas nesta entrega.
5. Testes end-to-end pelo listener HTTP e validação da suíte completa no ambiente do projeto.

A fachada foi conectada ao servidor, mas o lançamento público permanece bloqueado até as etapas de testes, auditoria e revisão final.
