# MultiAI Film Studio — TypeScript SDK

Cliente oficial para Node.js e runtimes que disponibilizam a Fetch API. O SDK é uma camada de transporte tipada: não implementa provedores de IA nem substitui o núcleo React + Node.js.

## Requisitos

- Node.js 20 ou superior (ou runtime com Fetch API e AbortController).
- Token de aplicação emitido pelo administrador do workspace.
- Scopes e ACL de projeto compatíveis com as operações utilizadas.

## Instalação

A partir da raiz deste repositório:

```bash
npm install ./sdks/typescript
```

## Uso

```js
import { MultiAIClient } from '@multiai-film-studio/api-client';

const api = new MultiAIClient({
  baseUrl: process.env.MULTIAI_API_URL ?? 'http://127.0.0.1:8787/api/v1',
  token: process.env.MULTIAI_API_TOKEN
});

const { projects } = await api.listProjects();
const project = await api.createProject({ name: 'Meu filme', description: 'Projeto criado por integração.' });
const estimate = await api.estimateGeneration({
  projectId: project.projectId,
  providerId: 'automatic',
  prompt: 'Uma tomada cinematográfica'
});
const submission = await api.createGenerationJob({
  projectId: project.projectId,
  prompt: 'Uma tomada cinematográfica'
}, { idempotencyKey: crypto.randomUUID() });

console.log({ projects, estimate, submission });
```

## Obtenção do token

O administrador do workspace cria e gerencia o cliente externo pelas rotas administrativas locais protegidas pela sessão do workspace: `GET/POST /api/external-clients`, `POST /api/external-clients/{clientId}/rotate` e `DELETE /api/external-clients/{clientId}`. O token completo é exibido somente na criação/rotação. Selecione apenas os scopes e as permissões de projeto necessários. Nunca embuta o token em frontend público, aplicativo distribuído sem armazenamento seguro ou repositório.

## Recursos

- Projetos, cenas, personagens, snapshot, timeline, busca e contexto narrativo.
- Catálogo de provedores, modelos, status e metadados de credenciais.
- Estimativas, criação/listagem/consulta/cancelamento/retry de jobs.
- Upload, download e exclusão de mídia.
- Renderização FFmpeg síncrona e download de exportações.
- Erros estruturados via `MultiAIAPIError` (status HTTP, code, details e requestId).

## Segurança e comportamento

- O token é enviado apenas no cabeçalho `Authorization: Bearer`; nunca o grave no código ou em aplicações públicas.
- Não registre tokens, conteúdo privado ou URLs de download em logs públicos.
- O SDK não tenta renovar ou criar tokens automaticamente. A emissão, rotação e revogação são operações administrativas no backend.
- `Idempotency-Key` é suportado na criação de jobs.
- Upload/download usam bytes e não convertem mídia para Base64.
- Renderização é síncrona; configure `timeoutMs` maior para vídeos longos. Não há polling nem cancelamento de renderização na API atual.
- O cliente não faz retry automático para evitar duplicar operações não idempotentes.

## Testes

Na raiz do repositório: `node --test sdks/typescript/test/*.test.mjs`.
