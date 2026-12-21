# Etapa 10 — testes, segurança, documentação e lançamento

**Status: em implementação — ainda não concluída.**

Este documento acompanha os critérios de liberação da API externa `/api/v1`. A etapa só poderá ser encerrada depois que os testes locais/CI, a revisão dos controles de segurança, a documentação operacional e a validação integral do workflow forem concluídos.

## Escopo de validação

- Testes unitários da fachada, autenticação, autorização, ACL por projeto e adaptadores.
- Testes HTTP reais do listener/adaptador de produção, incluindo erros, payloads excessivos e respostas binárias.
- Testes dos SDKs TypeScript e Python.
- Lint e validação do contrato OpenAPI 3.1.
- Build web e verificação desktop/Windows.
- Testes de não regressão do React + Node.js, que continua acessando diretamente os serviços internos.
- Revisão de exposição de segredos, armazenamento de tokens, rate limiting, limites de recursos, isolamento de projetos e mensagens de erro.
- Guia operacional para configuração, implantação, diagnóstico e resposta a incidentes.

## Reforços de segurança implementados nesta etapa

### Contas administradoras Google

- O login Google existente agora aceita uma lista de e-mails administradores verificados, configurada por `MULTIAI_ADMIN_EMAILS` (separada por vírgula, ponto e vírgula ou espaços).
- `liclopes@gmail.com` foi incluído como administrador padrão e no arquivo `.env.example`.
- O backend exige `email_verified === true` no perfil devolvido pelo endpoint OpenID Connect do Google; e-mails não verificados ou ausentes da lista são recusados.
- O campo antigo `allowedEmail`, já salvo no cofre criptografado, continua aceito para compatibilidade com a configuração existente.
- A tela Configurações → Segurança → Autenticação Google mostra a lista de administradores carregada do backend autenticado.
- A inclusão não cria nem compartilha senha. O acesso depende de configurar as credenciais OAuth Google do projeto e entrar com a conta Google correspondente. A autenticação administrativa atual é uma sessão de administrador do workspace, não um diretório multiusuário com papéis individuais.

### Identidade de aplicações

- Tokens externos continuam opacos, com prefixo `mfs_`; somente o hash SHA-256 é persistido.
- O índice em memória associa o hash ao registro do cliente, evitando percorrer linearmente todos os clientes a cada requisição.
- A rotação substitui o hash e invalida o token anterior.
- A revogação invalida o token e remove o índice correspondente.
- O limite padrão de aplicações cadastradas é 5.000; pode ser ajustado pelo ambiente `MULTIAI_EXTERNAL_API_MAX_CLIENTS` ou pela opção `maxClients` ao criar o serviço de segurança.

### Limitação de requisições

- Limite padrão por aplicação: 120 requisições por janela.
- Limite padrão por endereço IP de origem: 300 requisições por janela.
- Janela padrão: 60 segundos.
- O limite por IP é global para as rotas da API, evitando que a troca de endpoint reinicie a cota.
- O endereço é obtido do socket da conexão. Cabeçalhos encaminhados, como `X-Forwarded-For`, não são considerados fonte confiável.
- O mapa interno de janelas é limitado por `MULTIAI_EXTERNAL_API_MAX_RATE_LIMIT_KEYS` / `maxRateLimitKeys` (padrão 20.000). Ao atingir a capacidade, entradas expiradas são removidas; se ainda não houver espaço, a requisição é recusada com HTTP 429 e código `rate_limit_capacity`. O limitador não limpa todas as janelas para liberar espaço.
- Esses contadores são mantidos em memória no processo. Em implantação com múltiplas instâncias, reinícios ou balanceamento distribuído, é necessário um limitador compartilhado para obter cotas globais consistentes. O comportamento atual não deve ser descrito como rate limiting distribuído.

### Configuração operacional

O servidor aceita os seguintes parâmetros de ambiente para o controle de capacidade:

- `MULTIAI_EXTERNAL_API_RATE_LIMIT` (padrão `120` por aplicação).
- `MULTIAI_EXTERNAL_API_IP_RATE_LIMIT` (padrão `300` por endereço IP).
- `MULTIAI_EXTERNAL_API_RATE_WINDOW_MS` (padrão `60000`).
- `MULTIAI_EXTERNAL_API_MAX_CLIENTS` (padrão `5000`).
- `MULTIAI_EXTERNAL_API_MAX_RATE_LIMIT_KEYS` (padrão `20000`; mínimo `2`).

## Persistência e operação

- O arquivo de aplicações é escrito por substituição atômica, com diretório restrito e arquivo com permissão de leitura/escrita do proprietário quando suportado pelo sistema operacional.
- Tokens são apresentados somente na criação/rotação; a listagem retorna metadados e não o token.
- A API externa exige Bearer Token, scopes e ACL do projeto; cookies da sessão do workspace não substituem o token externo.
- Em implantação remota, publicar a API somente atrás de HTTPS e restringir rede/origem conforme a arquitetura de hospedagem.
- Não expor tokens de integração em código frontend, logs, issues, capturas de tela ou repositórios.

## Testes adicionados nesta etapa

- Limite máximo de aplicações e autenticação após rotação/revogação.
- Rate limit por IP global entre endpoints, sem confiar em cabeçalhos encaminhados.
- Esgotamento da capacidade de chaves do limitador com comportamento fail-closed.
- Validação de configuração dos novos limites.

Os testes estão incluídos no comando `npm run test:server` executado pelo workflow principal. Os resultados oficiais serão registrados abaixo somente após a execução correspondente do GitHub Actions.

## Critérios de conclusão

- [ ] Testes do servidor e novos testes de segurança aprovados no GitHub Actions.
- [ ] Testes TypeScript SDK aprovados.
- [ ] Testes Python SDK aprovados.
- [ ] OpenAPI 3.1 validado sem erros.
- [ ] Build web aprovado.
- [ ] Job desktop/Windows aprovado.
- [ ] Revisão de segurança e limites operacionais documentada.
- [ ] Guia de implantação e operação revisado.
- [ ] Não regressão do React + Node.js confirmada.
- [ ] Nenhuma Pull Request aberta; alterações realizadas diretamente na `main`.

## Histórico de validação

A preencher após a conclusão dos workflows da etapa 10. Não considerar esta etapa concluída enquanto houver critério obrigatório pendente.
