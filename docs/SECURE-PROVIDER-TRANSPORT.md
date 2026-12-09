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

OpenAI, Gemini, Claude, Runway, ElevenLabs, MiniMax e Hugging Face possuem políticas fixas de host e cabeçalho no backend. Kling exige JWT assinado com Access Key e Secret Key; Veo/Vertex requer fluxo Google OAuth apropriado. Esses dois casos não são falsamente tratados como Bearer API Keys e permanecem bloqueados até seus adaptadores de autenticação específicos serem implementados.

## Desktop Tauri

No desktop, `secureProviderRequest` chama o comando nativo `secure_provider_request`. A camada Rust recupera a API Key do cofre do sistema operacional via keyring, faz a requisição dentro do processo nativo e não devolve o segredo ao WebView. A allowlist de hosts e a validação de caminhos são aplicadas nativamente.

## Limites funcionais

Este transporte é uma fronteira segura de rede, não um adaptador universal de geração. Cada provedor ainda precisa de endpoints e payloads oficiais, upload de imagens/áudio, polling, cancelamento, recuperação de jobs e tratamento de erros. A implementação do transporte não altera os provedores marcados como `planned` nem declara geração real disponível sem esses adaptadores.
