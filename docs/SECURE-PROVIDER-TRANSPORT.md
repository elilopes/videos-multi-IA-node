# Transporte seguro de provedores

O repositório React/Node mantém dois caminhos separados por ambiente. O projeto Rust/Dioxus `elilopes/gerar-videos-multi-IA-rust` é independente e não é alterado por este transporte.

## Versão Web — backend Node.js

A aplicação web chama `secureProviderRequest`, que envia a operação para `POST /api/providers/request` no backend Node. A API Key permanece no cofre criptografado do servidor.

- Login do workspace com senha configurada no servidor e sessão HMAC em cookie HttpOnly, SameSite=Strict, expiração de 12 horas.
- Proteção de origem, limitação básica de tentativas de login e respostas sem cache.
- Credenciais cifradas com AES-256-GCM em arquivo privado, fora do bundle e ignorado pelo Git. A chave mestra é fornecida exclusivamente pelo ambiente do servidor.
- O endpoint de proxy não aceita host, URL-base ou cabeçalho de autenticação fornecidos pelo browser. O backend escolhe uma origem oficial fixa por provedor.
- Redirecionamentos bloqueados; métodos GET/POST/DELETE; limite de payload 2 MiB, resposta 8 MiB e timeout de 180 segundos.
- O navegador nunca lê o cofre, não grava API Keys no IndexedDB/localStorage e não recebe a chave de volta.
- Para produção, HTTPS é obrigatório, o backend deve ficar atrás de proxy TLS e o arquivo do cofre precisa de backup protegido junto da chave mestra.

### Configuração local

Copie `.env.example` para `.env`, gere `MULTIAI_API_SESSION` e `MULTIAI_MASTER_KEY` com `crypto.randomBytes`, defina uma senha de pelo menos 12 caracteres e execute `npm run server` em um terminal e `npm run dev` em outro. O Vite encaminha `/api` para o backend local.

### Endpoints internos

- `POST /api/session`: autentica com a senha de workspace.
- `GET /api/session`: consulta estado da sessão.
- `DELETE /api/session`: encerra a sessão.
- `GET/PUT/DELETE /api/provider-credentials/:providerId`: consulta, salva e remove credenciais sem jamais retornar seu conteúdo.
- `POST /api/providers/request`: executa chamada autenticada ao provedor com credencial recuperada no servidor.

O modelo de autenticação é atualmente um workspace único com senha compartilhada. Antes de oferecer hospedagem pública multiusuário, adicionar identidade individual, autorização por projeto, isolamento de tenants, rate limiting distribuído, auditoria e gestão de sessões.

### Provedores e autenticação

OpenAI, Gemini, Claude, Runway, ElevenLabs, MiniMax e Hugging Face possuem políticas fixas de host e cabeçalho no backend.

- **Kling:** o formulário web oferece API Key atual (Bearer) ou Access Key + Secret Key (legado). No modo legado, o backend assina um JWT HS256 a cada chamada, com `iss=Access Key`, `exp=agora+1800s` e `nbf=agora-5s`. As credenciais permanecem no cofre; o host regional fixo é `https://api-singapore.klingai.com`.
- **Veo / Vertex AI:** o formulário web recebe o JSON da Service Account e a região. O backend valida o tipo e os campos obrigatórios, cifra o JSON no cofre e usa a chave privada para assinar uma assertion JWT RS256. A assertion é trocada no endpoint OAuth oficial por um access token com escopo `https://www.googleapis.com/auth/cloud-platform`. O token fica somente em cache de memória e é renovado antes da expiração. O host é derivado da região (`https://LOCATION-aiplatform.googleapis.com`) e o caminho precisa corresponder ao `project_id` e à região armazenados.

A Service Account precisa ter Vertex AI habilitado no projeto e permissões IAM suficientes. O adaptador de autenticação não declara que o modelo Veo está liberado para o projeto, nem substitui os adaptadores de geração, upload, polling e gestão de jobs. O desktop Tauri ainda não implementa os formatos Kling AK/SK ou Google Service Account; estes formulários e adaptadores estão disponíveis no backend Node da versão web.

## Desktop Tauri

No desktop, `secureProviderRequest` chama o comando nativo `secure_provider_request`. A camada Rust recupera a API Key do cofre do sistema operacional via keyring, faz a requisição dentro do processo nativo e não devolve o segredo ao WebView. A allowlist de hosts e a validação de caminhos são aplicadas nativamente.

## Limites funcionais

Este transporte é uma fronteira segura de rede, não um adaptador universal de geração. Cada provedor ainda precisa de endpoints e payloads oficiais, upload de imagens/áudio, polling, cancelamento, recuperação de jobs e tratamento de erros. A implementação do transporte não altera os provedores marcados como `planned` nem declara geração real disponível sem esses adaptadores.


## Execução e recuperação de jobs de vídeo

O backend Web também expõe `/api/video-jobs` para Kling e Veo. A criação aceita texto ou imagem inline (PNG/JPEG/WebP, até 8 MiB), valida o payload de cada provedor e encaminha a solicitação com a credencial recuperada no cofre. Kling usa os endpoints `/text-to-video/{model}` ou `/image-to-video/{model}` e consulta `GET /tasks?task_ids=...`. Veo usa `:predictLongRunning`, `:fetchPredictOperation` e o nome de operação retornado pelo Vertex AI; o projeto e a região vêm da Service Account guardada no cofre.

Os jobs são gravados em arquivo JSON privado com gravação atômica e recuperados no boot. O backend retoma polling dos jobs com identificador externo, atualiza status/resultados/erros e permite consulta manual. Kling não oferece cancelamento remoto nesse contrato; a rota encerra apenas o acompanhamento local e deixa isso explícito. Veo recebe uma solicitação de cancelamento remoto por operação. Os vídeos Veo são retornados como URI GCS, e o bucket precisa estar configurado e acessível à Service Account.

Rotas autenticadas:
- `POST /api/video-jobs` cria um job.
- `GET /api/video-jobs?projectId=...` lista jobs.
- `GET /api/video-jobs/:id` consulta e atualiza o job.
- `POST /api/video-jobs/:id/cancel` solicita cancelamento.

A interface de histórico Web consulta esses jobs e sincroniza o estado do vídeo no IndexedDB quando há sucesso ou falha. Permanecem separados o download automático dos arquivos, a cópia para armazenamento durável e a sincronização multi-dispositivo. Não marque um vídeo como pronto no histórico local até que a camada de aplicação consuma e persista o resultado real.
