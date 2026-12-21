# Etapa 4 — autenticação, autorização, tokens e permissões

## Status

A implementação da autenticação e autorização da API externa está integrada ao listener Node.js e coberta por testes unitários e de integração da fachada. O lançamento público continua sujeito à etapa 10; isso não impede considerar concluído o escopo técnico desta etapa.

## Tokens e aplicações

- Prefixo dos tokens: `mfs_`.
- Entropia: 32 bytes gerados por CSPRNG (256 bits), codificados em base64url.
- Identificador da aplicação: `cli_` + 96 bits aleatórios.
- Somente SHA-256 do token é persistido; o token em texto puro aparece uma única vez na criação/rotação.
- Expiração opcional, rotação e revogação imediata.
- Arquivo padrão: `data/external-api-clients.json`, configurável por `MULTIAI_EXTERNAL_CLIENTS_PATH`.
- Diretório/arquivo são criados com permissões restritas quando o sistema operacional suporta POSIX modes; arquivo temporário é renomeado para persistência atômica no mesmo volume.
- Registros carregados são validados estritamente; arquivo corrompido ou incompatível causa falha fechada e não é sobrescrito.

SHA-256 é adequado neste caso porque os tokens têm alta entropia aleatória e não são senhas escolhidas por pessoas.

## Scopes

Scopes atualmente reconhecidos:
- `projects:read`
- `projects:write`
- `context:read`
- `providers:read`
- `generation:estimate`
- `generation:create`
- `generation:read`
- `media:read` (reservado para etapa 8)
- `media:write` (reservado para etapa 8)
- `postproduction:run` (reservado para etapa 8)

Não existe wildcard ou `admin:*` para clientes externos. Scopes reservados não habilitam rotas que ainda não foram implementadas.

## ACL por projeto

Cada aplicação recebe uma ACL explícita, por exemplo:

```json
{
  "project_alpha": ["read"],
  "project_beta": ["read", "write"]
}
```

- Ausência do projeto na ACL significa negar acesso.
- `write` também concede leitura.
- `read` não concede escrita.
- A rota administrativa valida os IDs contra `projectData.projectIds()`.
- A fachada responde 404 para projetos sem acesso, reduzindo enumeração de recursos.
- A autorização de escrita é exigida antes de enfileirar uma geração.

## Administração protegida pelo workspace

Estas rotas são administrativas e não fazem parte da API externa. Exigem sessão válida do workspace e validação de origem:

| Método | Rota | Ação |
|---|---|---|
| GET | `/api/external-clients` | Listar aplicações sem tokens/hashes |
| POST | `/api/external-clients` | Criar aplicação e exibir token uma única vez |
| POST | `/api/external-clients/{clientId}/rotate` | Rotacionar token |
| DELETE | `/api/external-clients/{clientId}` | Revogar aplicação |

A criação aceita `name`, `scopes`, `projectAccess` e `expiresAt` opcional. O token não é recuperável depois de sair da resposta de criação/rotação.

## Rate limiting

- Padrão por aplicação: 120 requisições por janela de 60 segundos.
- Padrão por IP de origem e rota: 300 requisições por janela de 60 segundos, inclusive tentativas sem token válido.
- IP vem de `socket.remoteAddress`; `X-Forwarded-For` não é confiado automaticamente.
- Variáveis:
  - `MULTIAI_EXTERNAL_API_RATE_LIMIT`
  - `MULTIAI_EXTERNAL_API_IP_RATE_LIMIT`
  - `MULTIAI_EXTERNAL_API_RATE_WINDOW_MS`
- Contadores são em memória por processo. Reiniciar o Node reinicia as janelas; múltiplas instâncias exigirão armazenamento compartilhado e configuração explícita de proxy confiável.

## Respostas de segurança

- 401: token ausente, inválido, expirado ou revogado.
- 403: scope insuficiente.
- 404: projeto inexistente ou fora da ACL.
- 429: limite por aplicação ou origem excedido.
- 5xx: erro interno com mensagem sanitizada na resposta.
- O cookie `multiai_session` não autentica aplicações externas.
- A fachada não habilita CORS amplo; clientes browser cross-origin não são habilitados nesta etapa.

## Compatibilidade com o produto principal

O React continua usando as rotas e serviços internos existentes. Não foi migrado para `/api/v1`, não perdeu parâmetros avançados e não passa a depender da fachada externa. A fachada utiliza os mesmos serviços de domínio por adaptadores.

## Testes

A suíte `npm run test:server` inclui:
- geração de tokens, hash persistido e ausência do segredo em texto puro;
- autenticação bearer e rejeição de credenciais inválidas;
- expiração, rotação, revogação e recarga do armazenamento;
- validação fail-closed de registros persistidos;
- scopes e ACL de leitura/escrita por projeto;
- rate limit por aplicação e por IP/rota, incluindo tentativas sem token;
- integração da fachada com o módulo de autenticação real, incluindo rejeição do cookie de workspace.

A etapa é considerada tecnicamente concluída após a suíte do commit final passar no GitHub Actions. A etapa 10 continuará responsável por auditoria de lançamento, revisão independente, observabilidade, testes de penetração e limites distribuídos.
