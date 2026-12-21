# Etapa 9 — SDKs e integração com interfaces externas

**Status: implementação em andamento; não declarar concluída antes do CI.**

## Escopo entregue até aqui

### SDK TypeScript/JavaScript

Local: `sdks/typescript`

- Pacote ESM `@multiai-film-studio/api-client`, sem dependências de runtime, compatível com Node.js 20+ e runtimes com Fetch API.
- Declarações TypeScript públicas em `src/index.d.ts`.
- Cliente com Bearer Token, timeout configurável, tratamento de erros HTTP, `Idempotency-Key`, query strings e codificação segura dos identificadores.
- Métodos de alto nível para projetos, cenas, personagens, contexto, provedores, credenciais, estimativas, jobs, mídia binária e pós-produção.
- Upload/download binário sem Base64.
- Testes automatizados do transporte, autenticação, idempotência, erros, mídia e verbos HTTP.

### SDK Python

Local: `sdks/python`

- Pacote `multiai-film-studio`, Python 3.10+, sem dependências de runtime.
- Cliente baseado em `urllib`, com Bearer Token, timeout, erros estruturados, `Idempotency-Key`, query strings e codificação segura dos identificadores.
- Mesmos grupos funcionais do SDK TypeScript, incluindo mídia binária e renderização síncrona.
- Testes automatizados com mocks HTTP, sem depender de servidor externo.

### Integração e documentação

- Exemplos de uso para Node.js e Python.
- Guias de instalação, configuração e segurança em cada pacote.
- Referências no README raiz.
- CI atualizado para executar os testes dos dois SDKs.
- O React principal permanece ligado aos serviços internos; não foi migrado para consumir a API externa.
- Não há retry automático: evita-se duplicar operações não idempotentes. O token é fornecido pelo administrador; SDKs não criam, renovam ou revogam credenciais.

## Contratos e limitações

Os métodos seguem o OpenAPI 3.1 v1. Atualizações de cenas/personagens usam PUT; atualizações de metadados do projeto usam PATCH. A API atual oferece renderização FFmpeg síncrona; os SDKs não simulam fila, progresso ou cancelamento de renderização.

## Validação

- Testes TypeScript: `npm run test:sdk:typescript`.
- Testes Python: `PYTHONPATH=sdks/python/src python -m unittest discover -s sdks/python/tests -v`.
- CI: execução do workflow Build acionada pelos commits desta etapa.
- A conclusão depende do sucesso dos jobs relevantes e da revisão final de compatibilidade.
