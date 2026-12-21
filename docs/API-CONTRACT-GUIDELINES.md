# OpenAPI 3.1 — contratos externos e versionamento

## Estado do contrato

O arquivo openapi/openapi.yaml é a primeira versão de trabalho da API externa (1.0.0-draft.1). Não está publicado nem montado no servidor. A existência deste arquivo não cria rotas /api/v1 e não altera os endpoints /api/* usados pela aplicação React + Node.js.

Os campos de extensão indicam o grau de maturidade:
- x-implementation-status: planned: contrato-alvo, sem handler externo.
- x-implementation-status: contract-draft: operação interna correspondente foi localizada, mas o contrato externo ainda precisa ser conferido e aprovado.
- A ausência de x-implementation-status não deve ser interpretada como prova de implementação. O status será explicitado em cada operação conforme a revisão avançar.

## Política de versionamento

1. O prefixo externo será /api/v1; a API interna existente permanece em /api.
2. A versão do documento OpenAPI e a versão da API são conceitos separados. info.version identifica a revisão do contrato; a URL /api/v1 identifica a versão major do contrato HTTP.
3. Mudanças aditivas compatíveis (novos campos opcionais, endpoints ou enumerações extensíveis) podem permanecer em v1.
4. Remover/renomear campos, alterar semântica, tornar opcional em obrigatório ou mudar formatos incompatíveis exige nova versão major.
5. Não remover campos antigos sem período de depreciação e aviso de sunset.
6. Campos desconhecidos devem ser tolerados somente onde o schema explicitamente permitir; dados de entrada sensíveis devem usar additionalProperties: false quando o contrato estiver fechado.
7. A API externa deve normalizar erros em { error: { code, message, requestId, details? } }; o adaptador traduz erros internos sem mudar o formato consumido pelo React.
8. Operações longas devem responder 202 Accepted com identificador de job e consulta/cancelamento documentados. Estados internos distintos serão mapeados por tabela, sem perder detalhes necessários ao cliente.
9. Autenticação externa será bearer token por aplicação/cliente com scopes; a sessão cookie atual não será descrita como autenticação externa.
10. Credenciais de provedores nunca aparecem em respostas, logs de cliente ou schemas de leitura. Escritas de credenciais serão operações privilegiadas, com campos secretos write-only e resposta sem segredo.

## Regras para schemas

- Identificadores: strings limitadas, sem aceitar caminhos ou separadores de diretório.
- Datas/horas: ISO 8601 em UTC.
- Paginação: limites máximos explícitos e cursor opaco, quando suportado pelo serviço.
- Uploads: streaming binário com limite, validação MIME/conteúdo, quota e associação explícita a projeto.
- Jobs: envelope normalizado com id, type, status, timestamps, progresso opcional, resultado/erro quando disponíveis e metadados de cancelamento.
- Schemas de request devem declarar limites de tamanho, arrays, strings e enums comprovados pelo código.
- Não transformar payloads internos genéricos em contratos públicos sem validação de coleção, campos permitidos e autorização no servidor.

## Matriz inicial de mapeamento

| Contrato externo proposto | Serviço/rota interna observada | Maturidade |
|---|---|---|
| GET /projects/{projectId}/snapshot | GET /api/project-data/snapshot?projectId=... | Draft; envelope exato a extrair |
| GET /projects/{projectId}/timeline | GET /api/project-data/timeline | Draft; cursor e evento a extrair |
| POST /projects/{projectId}/context | POST /api/project-data/context/build | Draft; payload validado no handler |
| GET /providers | GET /api/video-orchestrator/capabilities | Draft; catálogo real a extrair |
| POST /generation/estimates | POST /api/video-orchestrator/estimate | Draft; validar campos e formatos |
| POST /generation/jobs | Handlers /api/video-orchestrator e /api/video-jobs | Draft; revisar ambos módulos |
| POST /media/objects | PUT /api/storage/objects/{objectId} | Draft; fachada terá streaming e ID controlado pelo servidor |

## Critérios de aprovação de cada operação

Antes de marcar uma operação como pronta:
1. Ler handler HTTP e serviço chamado.
2. Capturar exemplos de request/response de sucesso e erro a partir dos testes ou fixtures.
3. Confirmar limites, status HTTP, autenticação e efeitos colaterais.
4. Definir schema fechado ou extensível com justificativa.
5. Adicionar teste de contrato e teste de autorização.
6. Atualizar o OpenAPI e validar o arquivo no CI.
7. Confirmar que nenhuma mudança afeta o uso atual do React + Node.js.

## Próxima atividade da etapa 2

A primeira especificação é intencionalmente um esqueleto contratual. O próximo incremento deve detalhar os schemas de projetos/contexto, provedores e jobs, lendo os módulos de serviço e os testes correspondentes. Só depois disso a especificação deve ser usada para gerar SDKs ou handlers.