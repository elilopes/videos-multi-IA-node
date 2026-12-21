# Etapa 8 — API de mídia, armazenamento e pós-produção

## Estado

**Iniciada — auditoria técnica em andamento.** Esta etapa ainda não está concluída e nenhum endpoint externo de mídia foi declarado como implementado nesta auditoria.

## Escopo da etapa

Expor pela fachada `/api/v1`, com autenticação Bearer, scopes e ACL por projeto, os serviços internos já existentes de:
- inventário e metadados de ativos do projeto;
- upload e download de objetos;
- exclusão controlada de objetos e sincronização dos registros de ativos;
- renderização de timeline, composição audiovisual e efeitos;
- consulta e download explícito de exportações;
- operações assíncronas de pós-produção somente quando houver um serviço de jobs real para elas.

O React + Node.js permanece com acesso direto aos serviços internos e aos controles avançados. A API externa não deve substituir os endpoints internos nem reduzir os parâmetros do renderizador.

## Auditoria dos componentes existentes

### Armazenamento de objetos

Implementação: [`server/object-storage.mjs`](../server/object-storage.mjs).

Capacidades verificadas no código:
- gravação por streaming em arquivo temporário, com limite configurável (padrão de 250 MiB);
- validação de identificadores de projeto/objeto;
- cálculo SHA-256 durante o upload;
- persistência de arquivos com permissões restritas e metadados JSON;
- leitura e remoção condicionadas ao `projectId`;
- separação física por projeto em `objects/{projectId}/{prefix}/{objectId}`.

Limitações e riscos que a fachada deverá resolver:
- não existe operação de listagem/paginação de objetos no serviço;
- metadados são indexados em `metadata/{objectId}.json`, em diretório global, embora o objeto físico seja segregado por projeto; a leitura verifica o projeto, mas a colisão de IDs entre projetos deve ser tratada antes de oferecer criação de IDs definidos pelo cliente;
- a exclusão física não sincroniza automaticamente a coleção `assets` do projeto nem verifica referências em timeline, cenas ou exports;
- o MIME type é recebido do cabeçalho do upload e não é prova de conteúdo; a API deve tratar o valor como declarado, não como tipo validado;
- o serviço de armazenamento não conhece autenticação, ACL, rate limit nem quotas por aplicação; tudo isso deve ficar na fachada/adaptador;
- o erro de limite excedido contém texto fixo de 250 MiB mesmo quando `maxBytes` é configurado para outro valor.

Testes existentes: `server/object-storage.test.mjs`, cobrindo upload por stream, leitura e rejeição de arquivo acima do limite.

### Ativos de projeto

O serviço de projeto já persiste a coleção `assets`; gerações locais registram nela metadados como `id`, `projectId`, `runId`, `videoId`, provedor/modelo, URL interna, nome, MIME declarado, tamanho e timestamps.

O armazenamento de objetos e os registros de ativos são duas camadas diferentes. A API deverá reconciliar ambas e nunca presumir que a existência de um registro `assets` garante que o arquivo ainda exista.

### Pós-produção

Implementação: [`server/video-post-production.mjs`](../server/video-post-production.mjs).

Capacidades verificadas:
- renderização FFmpeg de 1 a 100 clipes;
- transições cut/fade/dissolve/wipe;
- trilhas de áudio, ganho, fade-in/fade-out e mixagem;
- overlays, texto, máscaras regionais e máscaras PNG;
- ajuste de cor, estabilização e melhoria de imagem;
- formatos de 480p a 4K e FPS limitado;
- validação de streams/duração/resolução com ffprobe;
- gravação do MP4 final no object storage.

Limitações para integração externa:
- `render()` é síncrono e executa FFmpeg dentro da requisição; não há, neste serviço, fila persistente, progresso consultável, cancelamento ou recuperação de renderização;
- `get(id)` consulta o arquivo pelo ID de exportação, sem receber `projectId`; a fachada deve associar a exportação ao projeto e autorizar ACL antes de servir o arquivo;
- o endpoint interno de exportação devolve MP4 diretamente, enquanto a resposta do render contém também URLs internas; a fachada externa deverá produzir URLs versionadas e exigir autorização no download;
- não expor mensagens brutas do FFmpeg, caminhos locais, argumentos de processo ou caminhos de armazenamento ao cliente externo.

Testes existentes: `server/video-post-production.test.mjs`, incluindo geração real de MP4 quando FFmpeg/ffprobe estão disponíveis, transições, mixagem, overlays e máscaras.

## Estado da fachada externa

A fachada em `server/external-api.mjs` ainda não contém rotas `/api/v1/media`, `/api/v1/storage` ou `/api/v1/post-production`. Os scopes `media:read`, `media:write` e `postproduction:run` já estão na allowlist de segurança, mas a presença dos scopes não significa que as operações estejam implementadas.

O OpenAPI atual está em 1.4.0 e declara explicitamente que mídia, armazenamento e pós-produção serão adicionados em etapas posteriores.

## Contratos externos propostos para avaliação

Os nomes finais serão fixados após a implementação e os testes dos adaptadores:
- `GET /projects/{projectId}/media` — listar ativos registrados no projeto, com paginação e filtros;
- `GET /projects/{projectId}/media/{assetId}` — metadados do ativo e estado de disponibilidade;
- `PUT /projects/{projectId}/media/{assetId}/content` — upload em streaming, com limite, hash e validação;
- `GET /projects/{projectId}/media/{assetId}/content` — download autenticado e autorizado;
- `DELETE /projects/{projectId}/media/{assetId}` — exclusão condicionada à ausência de referências, ou remoção lógica explícita;
- `POST /projects/{projectId}/post-production/renders` — execução de render, inicialmente síncrona se não existir worker assíncrono;
- `GET /projects/{projectId}/post-production/exports/{exportId}` — metadados e download controlado do export.

Não será criado um endpoint de listagem de objetos soltos sem reconciliação com os ativos do projeto. Também não será anunciada execução assíncrona de renderização até que haja persistência de job, estados e recuperação.

## Plano de implementação

1. Definir adaptador de mídia sobre `projectData` e `objectStorage`, com paginação, integridade entre metadados e bytes e tratamento de órfãos.
2. Definir upload/download binário com Bearer, ACL, limites, hash, MIME declarado e cabeçalhos seguros; não armazenar arquivos no navegador.
3. Implementar exclusão segura, evitando apagar objetos ainda referenciados por outros ativos ou operações.
4. Expor renderização por adaptador, preservando os parâmetros aceitos pelo núcleo; vincular exportações ao projeto e proteger o download.
5. Atualizar OpenAPI 3.1 e versão semântica; documentar limites e exemplos.
6. Adicionar testes unitários e HTTP de autorização, isolamento entre projetos, upload streaming, tamanho, hash, exclusão, export e regressões do React.
7. Executar testes backend, lint OpenAPI e build antes de marcar a etapa concluída.

## Dependência da etapa 7

A etapa 7 (geração, orquestração e jobs) continua **em andamento**: a última auditoria documentada não foi seguida por commits de implementação dos novos controles externos. A etapa 8 pode avançar em paralelo sobre os serviços de mídia, mas as duas etapas deverão ser validadas e encerradas separadamente.
