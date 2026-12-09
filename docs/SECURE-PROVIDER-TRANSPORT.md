# Transporte seguro de provedores

## Desktop Tauri

As chamadas autenticadas a provedores devem passar por `secureProviderRequest` em `src/lib/secureProviderTransport.ts`. O frontend fornece somente o identificador do provedor, a URL-base configurada, o caminho relativo, o método e o corpo da operação. A camada nativa:

1. Recupera a API Key do cofre de credenciais do sistema operacional usando o identificador do provedor.
2. Monta e envia a requisição HTTP dentro do processo Rust.
3. Não devolve, registra ou persiste a chave no WebView.
4. Desativa redirecionamentos para impedir que a credencial seja encaminhada a outro host.
5. Exige HTTPS, restringe o caminho à origem configurada, permite apenas GET/POST/DELETE e limita a resposta textual a 8 MiB.
6. Devolve status HTTP, cabeçalhos operacionais selecionados e corpo textual para o adaptador interpretar.
7. Aplica allowlist de hosts oficiais por identificador de provedor, reduzindo o risco de uma configuração adulterada encaminhar a chave para um host arbitrário.
8. Normaliza a barra final da URL-base antes de resolver caminhos relativos.

Exemplo:

```ts
const response = await secureProviderRequest({
  providerId: 'runway',
  baseUrl: 'https://api.dev.runwayml.com/v1/',
  endpoint: 'tasks',
  method: 'POST',
  authMode: 'bearer',
  body: { promptText: '...' },
});
if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.body}`);
```

Modos de autenticação suportados: `bearer`, `x-api-key` e `xi-api-key`. Cada adaptador deve selecionar o modo documentado oficialmente pelo respectivo provedor. JWTs ou assinaturas específicas (por exemplo, provedores que exigem assinatura HMAC) precisam de um adaptador nativo específico; não devem ser simulados com Bearer.

## Versão web

O comando nativo não existe no navegador. A versão web falha explicitamente com mensagem orientando o uso de um backend autenticado. Não há fallback para `fetch` com API Key, localStorage, IndexedDB ou variáveis públicas do frontend. Para habilitar web com segurança, implante um backend próprio com autenticação de usuário, autorização por projeto, armazenamento de segredos no servidor, rate limits, auditoria e isolamento de jobs.

## Limites

Este transporte é a fronteira segura de rede, não um adaptador universal de geração de vídeo. Cada provedor ainda precisa de implementação específica de endpoints, payloads, upload de mídia, polling, cancelamento e interpretação de erros. Respostas binárias e downloads grandes devem usar um fluxo de arquivo dedicado, nunca o limite JSON deste comando. URLs-base são limitadas a hosts oficiais aprovados por provedor. Endpoints alternativos/compatíveis precisam de uma política nativa de confiança explícita antes de serem aceitos; não altere a allowlist para contornar validações.
