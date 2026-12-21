# MultiAI Film Studio

Estúdio exclusivo para criação de vídeos e filmes com múltiplos provedores de IA.

## Regra central de organização
O projeto é a unidade raiz de todo o trabalho audiovisual. Não existem chats independentes:
- Cada conversa pertence obrigatoriamente a um projeto.
- Cenas, personagens, vídeos gerados e arquivos de mídia pertencem a um projeto.
- Vídeos podem ser associados também à cena de origem.
- Personagens são reutilizáveis entre cenas do mesmo projeto.
- Conversas podem compartilhar um resumo de contexto do projeto para reduzir tokens sem perder continuidade.

## Arquitetura principal: React + Node.js

**A aplicação principal é React + Node.js.** Este repositório é a implementação web independente do projeto Rust/Tauri; Tauri não é requisito para executar, desenvolver ou distribuir esta versão.

- **Frontend principal:** React + TypeScript + Vite.
- **Backend principal:** Node.js (ES Modules), servidor HTTP, serviços de domínio, jobs, integrações com provedores, cofre de credenciais e processamento local.
- **Execução padrão:** `npm run start` inicia o backend Node.js e o Vite em conjunto; `npm run server` inicia o backend isoladamente e `npm run dev` inicia o frontend para desenvolvimento.
- **Persistência web:** IndexedDB/Dexie para dados locais do navegador e armazenamento Node.js para serviços, jobs, arquivos e segredos do backend, conforme cada recurso.
- **Tauri/Rust:** projeto separado e reservado a uma implementação desktop futura. Não é a camada principal nem uma dependência arquitetural deste repositório.

### API de integração externa

A API HTTP do Node.js também oferece uma fachada para interfaces externas (mobile, desktop futuro, outras interfaces web e integrações autorizadas). Essa fachada reutiliza os serviços internos, mas **não substitui nem limita o React + Node.js**. O frontend principal mantém acesso integral aos controles avançados, configurações, modelos, provedores, parâmetros, diagnósticos e ferramentas do núcleo. Não migrar o React para consumir a fachada externa nem duplicar regras de negócio nos controllers.

Referência: [docs/API-REFERENCE.md](docs/API-REFERENCE.md).

## Iniciar sem digitar comandos

Execute por duplo clique o iniciador correspondente na raiz:

- **Windows:** `Iniciar-MultiAI-Windows.bat`
- **Linux:** `Iniciar-MultiAI-Linux.sh`
- **macOS:** `Iniciar-MultiAI-macOS.command`

Os iniciadores verificam Node.js/npm, instalam as dependências na primeira execução e abrem o navegador. O terminal permanece aberto para mostrar logs e erros. Node.js LTS precisa estar instalado previamente.

### Linha de comando (opcional)

```bash
npm install
npm run start
npm run build
```

`npm run dev` continua disponível para desenvolvimento avançado.

O histórico e a estrutura local de projetos, cenas, personagens, conversas, mensagens e vídeos estão preparados. A integração com modelos e APIs de geração será habilitada pelos adaptadores reais; a interface não simula respostas nem vídeos gerados.


## Configuração individual de vídeo
Cada vídeo pode ter uma configuração própria salva no projeto, com resolução (480p, 720p, 1080p, 1440p ou 4K), qualidade (Padrão, Alta ou Ultra) e associação opcional a uma cena. Enquanto os adaptadores reais de geração não estiverem conectados, essas configurações são armazenadas como rascunhos; nenhum job ou vídeo é simulado.


## Referências visuais e continuidade de personagens
- Cada projeto pode armazenar uma imagem de referência visual geral, reutilizável como guia para todas as cenas e vídeos do projeto.
- A biblioteca de personagens permite cadastrar uma imagem de referência por personagem e abrir um visualizador com sua identidade visual, cenas e vídeos associados.
- Ao configurar cada vídeo, é possível selecionar vários personagens já cadastrados no projeto. Esses vínculos persistem para reutilização em episódios e sequências, mantendo a continuidade do elenco.
- Imagens são validadas como arquivos de imagem e limitadas a 8 MB por arquivo; ficam armazenadas localmente no IndexedDB como referências do projeto/personagem.
- As imagens e associações são metadados de continuidade. A aplicação ainda precisa enviar essas referências aos adaptadores dos provedores quando a geração real for integrada.


## Geração imagem‑para‑vídeo e variantes
- Anexe uma imagem de origem (até 8 MB) para servir como referência inicial da futura geração imagem‑para‑vídeo.
- Qualidade: Baixa, Padrão, Alta ou Ultra.
- Duração: 5, 10, 15 ou 30 segundos; o adaptador deverá validar os limites do provedor escolhido.
- Quantidade solicitada: 1, 2 ou 3 variantes com o mesmo prompt e as mesmas referências.
- Imagem, duração, qualidade e quantidade são persistidas no registro de configuração do vídeo no IndexedDB.
- A geração real de texto‑para‑vídeo e imagem‑para‑vídeo está disponível por workflows API conectados ao ComfyUI (consulte `docs/COMFYUI.md`). O formulário de configuração de vídeo ainda cria rascunhos; para executar, use **Sistema → ComfyUI → Gerar**, selecione o projeto/cena e importe/mapeie um workflow compatível com o modelo. O histórico ComfyUI acompanha o job e permite baixar/salvar os arquivos reais no projeto. Nenhuma variante fictícia será exibida.


## Avatar superior, legendas automáticas e LIBRAS
- A seção **Avatar & Lip Sync** orienta a composição do apresentador em plano médio da cintura para cima, com cabeça e mãos visíveis. O recorte dinâmico do modo vídeo foi ampliado para incluir mais tronco.
- A geração opcional de legendas usa faster-whisper local, com seleção entre Tiny, Base, Small, Medium, Large v3 e Large v3 Turbo; exporta SRT, VTT, ASS e JSON com timestamps e salva os arquivos na biblioteca de mídia do projeto.
- A instalação do runtime de legendas requer Python 3.10–3.12 e FFmpeg. Os pesos do modelo selecionado são baixados sob demanda no primeiro uso.
- A opção LIBRAS está separada de lip-sync e legendas. O backend mantém um contrato de adaptador, mas bloqueia a tradução até haver tradutor, dicionário/animações com direitos comerciais verificados e rig superior validado. Consulte [docs/AVATAR-SUBTITLES-LIBRAS.md](docs/AVATAR-SUBTITLES-LIBRAS.md).

## Cofre de APIs e modelos locais
- O modal de provedores permite configurar Base URL, ID de modelo e API Key. No desktop, a API Key, Base URL e ID do modelo são gravados em conjunto no cofre nativo do sistema operacional via Rust/keyring; nenhum segredo é persistido em IndexedDB ou localStorage. Na Web, credenciais, Base URL e modelo ficam no cofre criptografado do Node. Para provedores com domínio oficial fixo, o backend aceita somente HTTPS no domínio cadastrado e permite personalizar o caminho-base; OpenAI-compatible mantém a exceção para HTTP em localhost.
- Na versão web, o backend Node.js aceita credenciais e as guarda no cofre criptografado server-side; no desktop, as credenciais compatíveis usam o cofre nativo Tauri.
- O gerenciador local oferece download de repositórios oficiais Hugging Face por meio de `hf download`. Instale antes o CLI com `python -m pip install -U huggingface_hub`; o token Hugging Face pode ser salvo no provedor Hugging Face.
- Modelos incluídos: Lightricks/LTX-2 e LTX-2.3, Wan-AI/Wan2.1-T2V-1.3B e Wan2.1-I2V-14B-480P, Wan-AI/Wan2.2-TI2V-5B, MiniMaxAI/MiniMax-H3 e obvious-research/onlyflow. O gerenciador também aceita um ID de repositório Hugging Face fornecido pelo usuário, por exemplo para checkpoints GGUF. Downloads podem ser muito grandes e exigem espaço, memória e GPU compatíveis.
- FramePack e Pinokio são aplicativos/launchers, não checkpoints. GGUF é um formato de quantização, não um modelo independente.
- O download local não significa que o runtime de inferência ou os adaptadores de geração estejam instalados. A execução exige integração com os runtimes/workflows correspondentes.
- Nomes ainda não identificados com segurança ("Obvious", "Ditor", "One 2.2" e "Prime 2.2") não recebem links/downloads inventados; precisam de identificação correta antes de serem adicionados ao catálogo.


## Áudio por vídeo, créditos e recursos adicionais
- Cada configuração de vídeo permite selecionar **Gerar vídeo com áudio** ou **Gerar vídeo sem áudio**. A opção fica persistida no rascunho; só terá efeito na geração quando o adaptador do provedor suportar essa configuração.
- A tela de provedores mostra um campo de créditos com saldo manual opcional. O saldo não é consultado automaticamente: a maioria dos provedores não oferece uma API de créditos uniforme, e os adaptadores de consulta ainda não estão integrados. O valor manual fica no navegador/dispositivo e é identificado como manual.
- Modelos HF adicionados: `batteryphil/Wan2.2-TI2V-5B-PRIME-Quant` (vídeo T2V/I2V quantizado), `ajajali09/whisper_prime_v2.2` (transcrição de áudio), `Klevin/PRIME-3B-v2.2` (linguagem) e `One-2-3-45/code` (reconstrução de imagem para 3D, não vídeo).
- O bucket `Drtamar/oa-prime-v2.2-flash-10-bucket` e o dataset `mvp-lab/LLaVA-OneVision-2.5-Streaming-Data` aparecem como recursos externos; não são tratados como repositórios de modelos para download pelo comando `hf download`.
- As mensagens de execução como “Pensando...”, “Analisando...”, “Pesquisando na web...” e “Gerando...” só podem ser exibidas com fidelidade quando um adaptador real reportar a etapa correspondente. Atualmente o envio de conversa salva o prompt localmente; não existe execução de modelo conectada, portanto a interface não deve simular essas etapas.


## Consulta automática de créditos e histórico por projeto
- A página **Provedores de IA** consulta automaticamente o saldo ao abrir a lista quando a chave está no cofre do desktop. Também há atualização manual por provedor.
- Consulta real integrada aos endpoints oficiais: Runway `GET /v1/organization` (`creditBalance`), Kling `GET /account/costs` (soma de pacotes ativos; dados podem atrasar até 12h), MiniMax `GET /v1/token_plan/remains` (percentual de cota da janela/semana) e ElevenLabs `GET /v1/user/subscription` (`character_limit - character_count`, exibido como caracteres restantes).
- OpenAI, Gemini, Anthropic, Veo, Kling, MiniMax e Hugging Face não recebem números estimados: quando não há endpoint oficial de saldo acessível com a credencial configurada, a interface informa que o saldo não é disponibilizado por API.
- As chaves são lidas exclusivamente pelo backend Tauri a partir do cofre nativo; não são enviadas ao frontend nem armazenadas no navegador. A consulta exige o aplicativo desktop.
- O **Histórico de vídeos do projeto** organiza os registros em ordem cronológica e permite filtrar gerados, em andamento, falhas e rascunhos. Rascunhos são configurações, não arquivos gerados.
- Resoluções disponíveis: 240p, 480p, 720p, 1080p, 1440p e 4K. Qualidades disponíveis: Baixa, Padrão, Alta e Ultra.



## Memória narrativa com aprovação e continuidade visual versionada

Após cada resposta do chat na versão Web, o backend executa uma detecção conservadora de acontecimentos narrativos nas mensagens recentes. A análise não altera personagens automaticamente: cada proposta é gravada como pendente no IndexedDB e aparece em **Linha do tempo → Memória narrativa e continuidade visual** para aprovação ou recusa humana.

- Cada proposta identifica o personagem, resume o acontecimento, classifica fatos narrativos, estados visuais temporários e mudanças permanentes de identidade.
- A classificação é independente: o usuário pode aprovar a evolução narrativa sem alterar a identidade visual, e aprovar uma mudança permanente de identidade em uma ação separada com confirmação.
- Cada sugestão mantém IDs e trechos de evidência das mensagens de origem. O backend valida os IDs e só aceita trechos literais presentes na mensagem; se o modelo retornar um trecho fabricado, o sistema substitui pelo texto original da mensagem.
- A aprovação cria um snapshot anterior/posterior e um evento na linha do tempo. A evolução narrativa não incrementa a versão visual do personagem.
- Alterações permanentes só aplicam campos estruturados explicitamente propostos (appearance, bodyDescription, wardrobe, personality, behavior). Mudanças temporárias são registradas como evolução/continuidade, sem sobrescrever a ficha visual permanente.
- O painel permite enviar uma nova imagem de referência (até 8 MB), mantendo a imagem anterior em characterVersions. Edições da ficha no visualizador também criam snapshots antes/depois; alterações apenas narrativas não incrementam a versão visual. O histórico mostra comparação lado a lado das imagens e dos textos antes/depois.
- Reverter uma versão restaura seu snapshot anterior, mas cria uma nova entrada de reversão; nenhuma versão histórica é apagada.
- A confiança exibida é uma estimativa do modelo, não uma probabilidade calibrada. Sempre confira os trechos de evidência antes de aprovar.

O endpoint autenticado POST /api/project-data/narrative/detect recebe as mensagens recentes e usa um modelo detector configurável independentemente do modelo da conversa. Há adaptadores nativos para OpenAI, Gemini e Claude e um adaptador genérico OpenAI-compatible para provedores online, Ollama, LM Studio e outros servidores compatíveis. O modelo primário e até três fallbacks podem ser selecionados no compositor do chat. A chamada usa as credenciais do cofre Node/Tauri; endpoints HTTPS remotos são aceitos, e HTTP é permitido somente para serviços locais em localhost. O fallback é acionado quando a chamada ou a normalização JSON falha. A detecção é uma chamada adicional e pode consumir tokens. Nenhuma alteração é aplicada sem ação explícita do usuário.

Para configurar o adaptador genérico, abra **Provedores de IA → OpenAI-compatible / Ollama / LM Studio** e informe a Base URL, o modelo e, quando exigida, a API Key. Exemplos de Base URL: `http://127.0.0.1:11434` (Ollama), `http://127.0.0.1:1234/v1` (LM Studio), ou a URL HTTPS de um endpoint compatível (por exemplo, um gateway OpenRouter/Groq/DeepSeek). No desktop Tauri, os serviços locais são acessados diretamente pelo computador. Na versão Web, o Node precisa executar na mesma máquina do serviço local ou ter acesso de rede a ele; `localhost` sempre se refere à máquina que executa o backend, não ao navegador remoto. As credenciais Web ficam criptografadas no cofre Node e as credenciais desktop no cofre do sistema operacional.



## Human-approved narrative memory and versioned visual continuity

After each Web chat response, the backend runs conservative event extraction over recent conversation messages. It never changes a character automatically: suggestions are stored as pending IndexedDB records and shown under **Timeline → Narrative memory and visual continuity** for explicit approval or rejection.

- Each suggestion identifies the character, summarizes the event, and separates narrative facts, temporary visual states, and permanent identity changes.
- Approval is independent: users can approve narrative evolution without changing visual identity, and approve permanent identity changes separately with an additional confirmation.
- Every suggestion retains source message IDs and evidence excerpts. The backend validates message IDs and accepts only literal excerpts present in the source message; a fabricated excerpt is replaced with original source text.
- Approval creates before/after snapshots and a project timeline event. Narrative-only changes do not increment the character's visual version.
- Permanent changes apply only explicitly proposed structured fields (appearance, bodyDescription, wardrobe, personality, behavior). Temporary changes are recorded as evolution/continuity notes and do not overwrite the permanent visual profile.
- The panel can upload a new reference image (up to 8 MB), preserving the previous image in characterVersions. Character profile edits in the viewer also create before/after snapshots; narrative-only edits do not increment the visual version. Version history displays side-by-side image and text comparisons.
- Reverting a version restores its previous snapshot while creating a new revert record; historical versions are never deleted.
- The displayed confidence is a model estimate, not a calibrated probability. Review source excerpts before approving.

The authenticated POST /api/project-data/narrative/detect endpoint receives recent messages and uses a detector model configured independently from the conversation model. Native adapters are provided for OpenAI, Gemini and Claude, plus a generic OpenAI-compatible adapter for online providers, Ollama, LM Studio and other compatible servers. The primary detector and up to three fallback models can be selected in the chat composer. Requests use the Node/Tauri credential vault; remote HTTPS endpoints are supported, while HTTP is restricted to localhost services. Fallback runs when the provider call or JSON normalization fails. Detection is an additional model call and may consume tokens. No change is applied without explicit user action.

Configure the generic adapter under **AI Providers → OpenAI-compatible / Ollama / LM Studio** with a Base URL, model ID and optional API key. Examples: `http://127.0.0.1:11434` (Ollama), `http://127.0.0.1:1234/v1` (LM Studio), or an HTTPS OpenAI-compatible endpoint (such as an OpenRouter/Groq/DeepSeek gateway). Tauri desktop accesses local services on the same computer. In Web mode, Node must run on the same machine as the local inference service or have network access to it; `localhost` refers to the backend host, not a remote browser. Web credentials are encrypted in the Node vault and desktop credentials remain in the operating-system keychain.


## Backend Node.js seguro para a versão Web

A versão Web usa um backend Node.js independente; ela não acessa o cofre Tauri e nunca recebe API Keys de volta.

### Desenvolvimento local

1. Execute `npm run start` ou use o inicializador de duplo clique. Na primeira execução, o sistema cria `.env` com senha de workspace e segredos aleatórios e exibe a senha inicial no terminal; guarde-a em local seguro.
2. Abra http://localhost:3000, acesse Configurações → Segurança e cadastre a senha inicial de acesso (mínimo de 4 caracteres). Em seguida, abra a tela de credenciais e informe a API Key do provedor. A senha de acesso é armazenada no backend como hash scrypt, nunca no código-fonte nem no navegador.
3. Para ativar o login Google, crie um cliente OAuth 2.0 do tipo Aplicativo da Web no Google Cloud Console. Adicione `http://localhost:3000` às origens JavaScript autorizadas e `http://localhost:3000/api/auth/google/callback` às URIs de redirecionamento autorizadas. Em Configurações → Autenticação Google, informe Client ID, Client Secret e o único e-mail Google autorizado. O segredo é armazenado criptografado no cofre do backend. O login valida o e-mail verificado e só cria sessão para o endereço autorizado.
4. Para configuração manual, copie `.env.example` para `.env`, gere `MULTIAI_API_SESSION` e `MULTIAI_MASTER_KEY` com `crypto.randomBytes` e mantenha `APP_ORIGIN=http://localhost:3000`. A senha de acesso é cadastrada pela interface.
5. Se preferir iniciar os processos separadamente, execute `npm run server` e `npm run dev` em terminais distintos.

### Produção

Configure NODE_ENV=production, APP_ORIGIN com a origem HTTPS pública, HOST=127.0.0.1 (ou a interface privada da infraestrutura), PORT, MULTIAI_API_SESSION e MULTIAI_MASTER_KEY. A senha de acesso é cadastrada em Configurações → Segurança; MULTIAI_LOGIN_PASSWORD permanece opcional apenas para compatibilidade com instalações antigas. Execute `npm run build` e depois `npm run server:prod`. Coloque o serviço atrás de um proxy TLS e não exponha a porta Node diretamente à Internet. Faça backup seguro do arquivo do cofre e da chave mestra; perder a chave mestra torna os segredos criptografados irrecuperáveis.

### Segurança e escopo

- Sessão assinada em cookie HttpOnly, SameSite=Strict, com expiração de 12 horas; proteção de origem e limitação básica de tentativas de login.
- API Keys criptografadas no servidor com AES-256-GCM; arquivo fora do bundle, permissões restritas no sistema de arquivos e exclusão do Git.
- O browser envia a chave apenas no cadastro/substituição, por HTTPS em produção; ela não é gravada em IndexedDB, localStorage, cookies ou retornada ao React.
- O proxy de provedor não aceita host ou Base URL arbitrários. Usa origens oficiais fixas, bloqueia redirects, limita payload a 2 MiB e resposta a 8 MiB e permite GET/POST/DELETE.
- A sessão atual é de workspace único, protegida por uma senha de acesso compartilhada configurada no servidor. Para hospedagem multiusuário pública, ainda é necessário adicionar identidade individual, autorização por projeto, rate limiting distribuído, auditoria e isolamento de tenants.
- Kling: o backend web aceita a API Key atual (Bearer) e o formato legado Access Key + Secret Key. No modo legado, assina um JWT HS256 por chamada (iss, exp de 30 minutos e nbf de 5 segundos), sem expor as duas chaves ao browser. O domínio fixo é `api-singapore.klingai.com`.
- Veo/Vertex: o backend aceita o JSON de uma Service Account Google, valida `project_id`, `client_email`, `private_key` e `token_uri`, armazena o documento criptografado e assina uma assertion JWT RS256 para obter um access token OAuth `cloud-platform`. O token é mantido apenas em memória, renovado antes de expirar e enviado como Bearer ao host regional `LOCATION-aiplatform.googleapis.com`. O endpoint precisa conter o projeto e a região configurados.
- A credencial Service Account exige que o projeto Google Cloud tenha Vertex AI habilitado e que a conta tenha permissões IAM suficientes. A configuração não garante que o modelo Veo, região ou endpoint estejam habilitados para a conta.
- Endpoints personalizados e modelos informados na interface continuam como metadados locais; o transporte seguro web não usa Base URL personalizada para evitar encaminhar segredos a hosts arbitrários.
- O transporte fornece autenticação e encaminhamento HTTP, não implementa por si só os adaptadores de geração, payloads específicos, upload de mídia, polling ou execução de jobs.

## Integração ComfyUI

Consulte [docs/COMFYUI.md](docs/COMFYUI.md) para instalação, CORS, conexão, workflows em API format, execução e limitações conhecidas.


## Memória visual e continuidade opcionais por projeto
- Em **Produção multi-IA**, memória visual do personagem e continuidade automática entre cenas são controles separados e começam desativados.
- A memória visual, quando selecionada, inclui ficha visual, imagem de referência e bíblia visual no workflow ComfyUI. Exige mapeamento do nó Load Image do personagem.
- A continuidade entre cenas, quando selecionada, extrai o último frame de cada vídeo concluído e o injeta na cena seguinte por outro nó Load Image. A primeira cena prepara a referência para a segunda.
- Com os recursos desativados, as imagens de memória/continuidade não são enviadas e frames finais não são capturados para essa finalidade.
- As escolhas são persistidas separadamente em cada projeto.


## Biblioteca de mídia e exportação manual

Quando um job Kling/Veo é concluído, a interface registra o resultado e seus metadados na biblioteca de mídia do projeto (`generatedAssets` no IndexedDB), associado ao job e ao vídeo de origem. A geração **não inicia download automático**.

- Resultados com URL HTTPS exibem abertura do arquivo e ação explícita **Download manual**.
- Resultados Veo em `gs://` ficam registrados como URI de armazenamento. O download/exportação autenticada de objetos privados do GCS ainda requer o adaptador de exportação correspondente.
- O botão **Salvar no Drive** usa OAuth do usuário com escopo `drive.file`; nenhum Service Account é usado para acessar o Drive pessoal.

Para habilitar o botão do Drive, configure o OAuth Client ID do tipo Web no Google Cloud Console, habilite Google Drive API e inclua a origem do app em Authorized JavaScript origins. Defina a variável pública de build:

```env
VITE_GOOGLE_DRIVE_CLIENT_ID=seu-client-id.apps.googleusercontent.com
```

O token OAuth é mantido somente em memória durante a ação. O upload é iniciado exclusivamente pelo clique do usuário. URLs remotas precisam permitir CORS para o domínio do app; se o provedor bloquear a leitura cross-origin, a operação informa o erro e não simula sucesso.

## Jobs reais de vídeo — Kling, Veo e Runway (Web e desktop)

O backend Node oferece um ciclo de vida persistente para os adaptadores Kling, Veo e Runway na Web. O adaptador Runway implementa text-to-video e image-to-video, consulta de tarefas e cancelamento remoto para Gen-4 Turbo e Gen-4.5. No desktop Tauri, Kling e Runway possuem envio, polling e cancelamento remoto; os jobs nativos continuam em memória durante a sessão e ainda não têm recuperação durável após reiniciar o aplicativo. As rotas exigem a sessão autenticada do workspace e usam exclusivamente as credenciais do cofre server-side.

### Criar geração

`POST /api/video-jobs`:

```json
{
  "providerId": "kling",
  "projectId": "id-do-projeto",
  "videoId": "id-do-video",
  "sceneId": "id-da-cena",
  "mode": "image-to-video",
  "prompt": "Descrição cinematográfica",
  "sourceImage": "data:image/png;base64,...",
  "model": "kling-3.0",
  "durationSeconds": 5,
  "resolution": "1080p",
  "aspectRatio": "16:9",
  "audioMode": "no-audio"
}
```

Para Veo, use `providerId: "veo"`, um modelo `veo-3.1-generate-001` ou `veo-3.1-fast-generate-001`, duração 4/6/8 segundos e informe `outputGcsUri: "gs://bucket/prefixo"`. A Service Account precisa ter acesso de escrita ao bucket. O projeto e a região são derivados da credencial Veo cadastrada no cofre; não são aceitos do browser.

Para Runway, use `providerId: "runway"` e duração de 2 a 10 segundos. `Gen-4.5` atende texto-para-vídeo e imagem-para-vídeo; `Gen-4 Turbo` exige imagem inicial e só é aceito no endpoint image-to-video. O prompt tem limite de 1.000 caracteres. O endpoint direto aceita proporções 16:9 e 9:16 para texto-para-vídeo; imagem-para-vídeo também aceita 1:1. A resolução é determinada pelo endpoint/proporção, portanto a seleção 1080p fica desabilitada no controle Runway. O fluxo direto não envia parâmetro de áudio nativo; adicione a trilha de áudio na timeline. Envie `sourceImage` ou uma referência em `referenceImages`; a imagem é enviada como data URI PNG/JPEG de até 5 MiB. O resultado é retornado como URL do provedor; preserve o arquivo no armazenamento do projeto assim que a geração terminar, pois links de saída podem ter política de expiração própria.

### Transição entre dois quadros (Start Frame → End Frame)

No modo React, selecione **Transição entre duas imagens (início → final)** e carregue separadamente a imagem inicial e a imagem final. O sistema envia os papéis `first_frame` e `last_frame` para o adaptador Kling, junto com o prompt que descreve o movimento intermediário. Use Kling 4.0 ou 4.0 Flash; a seleção automática considera somente esses modelos/provedor para esse tipo de job, sem fallback para um provedor que trate o quadro final apenas como referência. A transição exige exatamente dois arquivos PNG/JPEG (até 4 MiB cada; 8 MiB combinados). Exemplo de prompt: `A pessoa começa parada na posição da primeira imagem, caminha naturalmente em direção à direita, gira o corpo e termina exatamente na pose e posição da segunda imagem. Preserve rosto, roupas, proporções e cenário; movimento contínuo, sem cortes.` O modo Tauri não oferece essa interface nesta implementação.

### Consultar e cancelar

- `GET /api/video-jobs?projectId=...`: lista jobs do projeto.
- `GET /api/video-jobs/:id`: consulta o provedor e atualiza o estado.
- `POST /api/video-jobs/:id/cancel`: solicita cancelamento remoto quando suportado.
- Polling automático no backend: Kling usa intervalo conservador de 60 segundos; Veo, 15 segundos.
- Jobs e metadados são persistidos em `data/video-jobs.json` (ou `MULTIAI_VIDEO_JOBS_PATH`), com gravação atômica e permissões privadas. Na inicialização, o Node recupera os registros não terminais e retoma as consultas.

A Kling não oferece cancelamento remoto para esses endpoints; nesse caso o job recebe `cancelled_local` e o retorno explica que a geração/cobrança pode continuar no provedor. Para Veo, o backend envia a operação de cancelamento ao Vertex AI. Um cancelamento solicitado não deve ser confundido com confirmação final do provedor.

Imagens inline PNG/JPEG são limitadas a 8 MiB e transmitidas pelo backend; o browser nunca recebe nem encaminha credenciais. Os URLs de mídia retornados pelo Kling têm retenção limitada pelo provedor; faça o download/arquivamento do resultado em uma etapa de armazenamento dedicada. Para Veo, o resultado é um URI GCS, não um link público.

O endpoint cria uma geração individual por chamada. A quantidade de variantes Veo é configurável via `sampleCount` (1–4); para Kling, variantes paralelas exigem chamadas separadas e controle de custo no orquestrador. A API atual não implementa download automático dos vídeos nem sincronização do job para IndexedDB/UI; a persistência server-side é a fonte de recuperação dos jobs Web.


## Chat inference and project context

The project conversation composer can call OpenAI Chat Completions, Google Gemini
generateContent, or Anthropic Messages. Select the provider and model in the chat
composer. Web requests go through the authenticated Node provider vault; Tauri
requests use the operating-system keyring through the native command. Provider
credentials are never sent back to the React view.

Before each inference request, the client assembles a bounded context from:
- the project's shared summary and description;
- structured memories shared by every conversation in the project;
- project scenes and character descriptions/visual identities;
- the selected conversation's summary;
- the most recent messages in that conversation.

The new assistant response is stored as a normal assistant message. Before Web inference, the Context Manager requests provider-aware input-token counts and trims older history/context when the configured budget is exceeded. OpenAI text uses `js-tiktoken` (`o200k_base` or `cl100k_base` by model); image cost is a conservative estimate because OpenAI vision tokenization depends on model and image crops. Gemini uses the official `countTokens` endpoint and Claude uses Anthropic's `/v1/messages/count_tokens` endpoint, including supported image blocks. If a provider count endpoint is unavailable, the client falls back to a conservative local estimate and continues to preserve the user's message on inference failure. The Context Manager panel also exposes provider/model selection and an explicit count action. Tauri currently retains the local estimate fallback.

### Provider tokenization and resilient retrieval

The authenticated `POST /api/context/count` endpoint counts the actual chat input before Web inference. OpenAI text uses `js-tiktoken` with model-family encodings (`o200k_base` or `cl100k_base`); OpenAI image cost is estimated from image dimensions and detail level because final vision crops are provider/model-dependent. Gemini delegates text and inline-image counting to its `countTokens` API. Claude delegates to Anthropic's `/v1/messages/count_tokens` API. If a remote counter is unavailable, inference falls back to a conservative local estimate. The Context Manager UI can also count a text-only preview for a selected provider/model.

The vector index caches up to 500 query embeddings by normalized query hash and embedding model. Project sync sends deletion tombstones; the Node project store removes those records and the next authoritative index pass prunes their vectors. Hybrid candidates are reranked using cosine similarity, lexical score, term overlap, exact phrase matches and a small collection prior. A malformed or incompatible index is quarantined as `.corrupt-<timestamp>`; when the OpenAI embedding credential is available, startup rebuilds it from every persisted project snapshot. Manual recovery is available at the authenticated `POST /api/project-data/vector-index/reindex` endpoint.

## Tauri video jobs

The Tauri desktop app now routes video-job creation, listing, polling, and cancellation
through native commands rather than calling the Node /api/video-jobs HTTP route.
The current native job adapter supports Kling API-Key authentication for text-to-video
and image-to-video. Kling does not expose remote cancellation in this adapter, so
cancel ends local polling only and does not guarantee that provider generation or
billing stops.

Desktop jobs are held in memory for the current application session. Durable desktop
persistence and recovery are intentionally deferred to the separate Rust runtime
milestone. The native Tauri adapter does not yet support Veo Vertex AI Service Account
credentials or Kling AK/SK credentials; the desktop UI reports that Veo is not
available through this native job path rather than claiming a generation was sent.


## Histórico central, linha do tempo e continuidade de personagens

A versão Web agora possui uma camada central de dados do projeto no backend Node.js, protegida pela sessão autenticada do workspace:

- O backend mantém um espelho por projeto de conversas, mensagens, cenas, personagens, vídeos, jobs Kling/Veo, execuções ComfyUI, arquivos da biblioteca e memórias estruturadas.
- Ao abrir um projeto, o cliente tenta restaurar os registros centrais para o IndexedDB e depois envia alterações locais. A sincronização é incremental durante a sessão e divide os lotes para respeitar os limites de payload.
- A linha do tempo do projeto agrega criação de registros e transições de estado de jobs. A seção **Linha do tempo** fica dentro da navegação de cada projeto.
- O histórico local continua disponível quando o backend não está autenticado ou não está acessível. A interface da linha do tempo identifica quando está exibindo somente os eventos locais.
- O backend persiste os dados em `data/project-data.json` (ou no caminho definido por `MULTIAI_PROJECT_DATA_PATH`), com gravação atômica e permissões restritas. Inclua esse arquivo nos backups do workspace.

### Recuperação de contexto

O chat consulta o endpoint de busca do projeto antes da inferência. A recuperação combina BM25 lexical com embeddings `text-embedding-3-small` via credencial OpenAI e Reciprocal Rank Fusion (RRF). A indexação incremental usa hash SHA-256 e lotes de até 64 registros, reprocessando somente conteúdo novo ou alterado. Sem credencial OpenAI configurada, a busca permanece lexical. O índice fica em `data/project-vectors.json` (variável `MULTIAI_VECTOR_INDEX_PATH`) e a pesquisa é isolada por projeto. O Context Manager aplica o orçamento `contextBudgetTokens` depois da recuperação e antes da inferência. No Web, OpenAI usa `js-tiktoken` (`o200k_base` ou `cl100k_base`, conforme o modelo); o custo de imagens OpenAI é estimado conservadoramente, pois varia por modelo e recortes. Gemini usa o endpoint oficial `countTokens`; Claude usa `/v1/messages/count_tokens`, incluindo blocos de imagem aceitos por cada API. Se a contagem remota falhar, a aplicação usa uma estimativa local e mantém a mensagem do usuário. O painel Context Manager permite escolher provedor/modelo e solicitar a contagem. Tauri ainda usa a estimativa local. A busca vetorial usa cache de embeddings de consulta; embeddings de documentos são incrementais. A geração de embeddings pode ter cobrança própria.

#### Índice vetorial, cache e recuperação

- O índice persiste documentos e cache LRU de até 500 embeddings de consulta, identificados por SHA-256 da consulta normalizada e do modelo de embedding. Consultas repetidas reutilizam o vetor armazenado.
- A sincronização envia tombstones para registros que foram excluídos localmente. O backend remove o registro do espelho e a indexação incremental elimina vetores que já não existem no snapshot autoritativo do projeto.
- Se o arquivo do índice estiver truncado, com JSON inválido ou schema incompatível, o backend o renomeia com sufixo `.corrupt-<timestamp>`, inicia um índice vazio e tenta reconstruí-lo no startup para todos os projetos quando a credencial OpenAI estiver disponível. O arquivo danificado é preservado para diagnóstico.
- A rota autenticada `POST /api/project-data/vector-index/reindex` permite reindexação manual de um projeto. A rota GET de estatísticas informa documentos, modelos, cache e estado de recuperação.
- A recuperação híbrida faz fusão lexical/vetorial e reclassifica os candidatos com similaridade de cosseno, sobreposição de termos, correspondência de frase, score lexical e prior leve por coleção. Sem embeddings disponíveis, permanece um fallback lexical reclassificado.

### Memória e continuidade multimodal de personagens

- A ficha do personagem armazena aparência/rosto, corpo e proporções, figurino, personalidade, comportamento e notas de evolução/continuidade. A ficha também é registrada como memória compartilhada de alta prioridade do projeto.
- Em modelos multimodais compatíveis (OpenAI Chat Completions com imagens, Gemini e Anthropic Claude), o chat pode enviar a referência geral do projeto, referências dos personagens mencionados no prompt e o último frame disponível das cenas. As imagens são enviadas como partes multimodais, não convertidas em texto.
- O envio é limitado a até três imagens, com limite individual e agregado no cliente; o backend também aplica limite de payload. Modelos personalizados sem suporte a visão podem rejeitar imagens; nesse caso, use um modelo multimodal compatível.
- Os campos estruturados são a ficha de continuidade inicial. A ficha pode ser editada e cada revisão textual gera uma nova versão, mantendo as versões anteriores como memórias do projeto. A detecção narrativa automática, a aprovação humana e o versionamento de referências estão implementados; a sincronização central das tabelas de sugestões/versões e dos arquivos binários grandes entre dispositivos ainda exige etapas adicionais. A biblioteca central sincroniza metadados e referências/URLs; não substitui um object storage para arquivos grandes.

A sincronização central depende de sessão autenticada no backend Node.js. A versão Tauri/local continua usando o IndexedDB e seus adaptadores nativos; a sincronização Node não deve ser confundida com sincronização automática entre dispositivos quando o backend não está configurado.


## Armazenamento central, referências multimodais e memória narrativa

- **Object storage do backend Node:** `PUT /api/storage/objects/:id?projectId=...&filename=...` recebe o binário bruto autenticado (limite de 250 MiB), calcula SHA-256 e armazena arquivos fora do JSON de projeto em `data/object-storage`. `GET` e `DELETE` exigem sessão autenticada e o mesmo `projectId`. Configure `MULTIAI_OBJECT_STORAGE_PATH` para mover o diretório. Este adaptador é armazenamento central em filesystem do Node, não um serviço cloud S3/GCS; em produção, use volume persistente e backup. A abstração pode ser substituída por S3/GCS em implantação futura.
- A biblioteca sincroniza metadados e referências, não blobs binários pelo Dexie. O upload central pode ser aberto pelo URL autenticado do projeto e enviado ao Google Drive com OAuth do usuário.
- **Múltiplas imagens Kling/Veo:** Kling 4.0/4.0 Flash recebe até 10 imagens/keyframes no formato `contents`; Kling 3.x continua restrito ao quadro inicial. Veo 3.1 recebe até 3 imagens `referenceImages` do tipo `asset`. O adaptador valida os limites por modelo e formato. A UI limita o conjunto a 8 MiB para respeitar o payload JSON do backend; o limite é mais conservador que os limites individuais publicados pelos provedores.
- **Memória narrativa com IA:** escolha no compositor um modelo detector separado do modelo da conversa. Além dos adaptadores OpenAI, Gemini e Claude, o endpoint OpenAI-compatible permite usar provedores online e modelos locais como Ollama e LM Studio. Configure a Base URL e o modelo em Provedores de IA; no desktop, HTTP é permitido apenas para localhost. É possível definir até três fallbacks. O detector normaliza respostas JSON, valida IDs/evidências e não altera a ficha automaticamente. Somente após aprovação explícita a sugestão é incorporada à continuidade textual ou à identidade visual versionada.
- `GET /api/project-data/vector-index?projectId=...` informa o total indexado. Cada sincronização central dispara indexação incremental e devolve contagens de itens indexados, inalterados ou com falha.

## Fluxo de produção audiovisual e pós-produção

### Português (PT-BR)

O fluxo de produção reúne planejamento de roteiro, continuidade visual, direção de câmera, montagem e exportação. A timeline é persistida localmente no IndexedDB/Dexie por projeto.

- **Storyboard a partir do roteiro:** o Planejador de Produção divide o roteiro em cenas sugeridas, com título, sinopse, enquadramento, movimento de câmera e duração inicial. As sugestões são revisáveis antes de serem adicionadas ao storyboard. A divisão atual é heurística/local; não é análise semântica realizada por um modelo de IA.
- **Bíblia visual e continuidade:** a bíblia do projeto concentra aparência, figurino, locais, iluminação, paleta e estilo. O Editor valida metadados das cenas e fichas dos personagens (associação, aparência, figurino, cenário e preset de câmera). A validação é determinística e baseada nos dados cadastrados; não é inspeção visual automática dos frames.
- **Presets de câmera:** presets reutilizáveis (plano geral fixo, dolly-in/out, travelling lateral, órbita, close-up e zenital) preenchem descritores de enquadramento, ângulo, movimento e prompt. São instruções textuais; no envio direto de jobs Kling/Veo, o prompt de câmera, o cenário, as notas de figurino/iluminação e a bíblia visual são acrescentados ao prompt da cena (até o limite do adaptador). Cada provedor pode interpretá-los de forma diferente, sem equivalência física garantida.
- **Timeline editável:** crie sequências, adicione/reordene/remova cenas, associe vídeos gerados e ajuste duração, transição, brilho, contraste, saturação e ganho de áudio. As alterações são salvas como metadados não destrutivos da montagem.
- **Transições e tratamento:** corte, fade, dissolve e wipe são configuráveis por clipe. Brilho, contraste e saturação são aplicados no render de exportação quando o navegador consegue decodificar o vídeo. O exportador atual não faz composição real de dissolve/wipe; esses tipos permanecem como metadados.
- **Áudio:** o exportador WebM mistura as trilhas de áudio embutidas nos vídeos que o navegador consegue carregar, com controle de ganho por clipe. Fade-in/out, trilhas externas independentes, ducking, equalização e mixagem multipista avançada ainda não estão disponíveis.
- **Reuso:** duplique sequências dentro do projeto mantendo os vínculos com cenas e vídeos. Duplique projetos com cenas, elenco, vídeos, conversas, mensagens, memórias e configurações. Jobs ativos e arquivos binários/remotos não são copiados automaticamente.
- **Exportação:** a montagem é gravada em tempo real no navegador via MediaRecorder/canvas, em WebM (VP8/VP9 + Opus conforme suporte). Os vídeos precisam ter URL acessível e CORS compatível. A duração acompanha a reprodução dos clipes; não é render offline acelerado nem exportação MP4/FFmpeg.

**Limitações:** os presets não forçam movimento físico no provedor; o verificador não compara pixels ou embeddings de frames; a exportação depende de codecs, CORS e URLs acessíveis. Dissolve/wipe reais, transições entre dois streams, trilhas externas, legendas, MP4, fila de render em background e exportação profissional via FFmpeg permanecem como próximas evoluções.

### English

The production workflow combines script planning, visual continuity, camera direction, editing and export. Timeline data is persisted locally in IndexedDB/Dexie per project.

- **Script-to-storyboard:** the Production Planner splits a complete script into reviewable scene suggestions, with title, synopsis, initial shot type, camera movement and duration. The current splitter is local and heuristic-based, not semantic scene analysis by an AI model.
- **Visual bible and continuity:** the project bible stores appearance, wardrobe, locations, lighting, palette and cinematic style. The Editor validates scene and character metadata (associations, appearance, wardrobe, location and camera preset). This is deterministic metadata validation, not automated visual inspection of generated frames.
- **Camera presets:** reusable presets (locked wide, dolly-in/out, lateral tracking, orbit, close-up and overhead) populate shot, angle, movement and prompt descriptors. These are textual instructions; direct Kling/Veo job submission appends the camera prompt, scene location, wardrobe/lighting notes and project visual bible to the scene prompt (within the adapter's prompt limit). Providers may interpret them differently and physical equivalence is not guaranteed.
- **Editable timeline:** create sequences, add/reorder/remove scenes, associate generated videos, and adjust duration, transition, brightness, contrast, saturation and audio gain. Edits are stored as non-destructive sequence metadata.
- **Transitions and grading:** cut, fade, dissolve and wipe are configurable per clip. Brightness, contrast and saturation are applied during browser export when the browser can decode the source. The current exporter does not perform true dissolve/wipe compositing; those types remain metadata.
- **Audio:** WebM export mixes audio tracks embedded in videos that the browser can load, with per-clip gain. Audio fades, independent external tracks, ducking, EQ and advanced multitrack mixing are not yet available.
- **Reuse:** duplicate sequences within a project while preserving scene/video links. Duplicate projects including scenes, cast, videos, conversations, messages, memories and settings. Active jobs and binary/remote assets are not copied automatically.
- **Export:** the browser records the edit in real time using MediaRecorder/canvas, producing WebM (VP8/VP9 + Opus depending on browser support). Source video URLs must be reachable and CORS-compatible. Export duration follows clip playback; this is not an accelerated offline render or an MP4/FFmpeg exporter.

**Limitations:** presets cannot force physical camera motion at a provider; continuity validation does not compare frame pixels or embeddings; export depends on browser codecs, CORS and source URL availability. True dissolve/wipe compositing, two-stream transitions, external audio tracks, subtitles, MP4, background render queues and professional FFmpeg export remain future work.


## Orquestrador global de geração de vídeo / Global video generation orchestrator

### Português (PT-BR)

A API Web possui uma fila global persistente para cenas Kling/Veo, com limite de concorrência global e por projeto. O painel de geração pode usar seleção automática ou fixar manualmente um provedor. O roteador considera credenciais presentes no cofre, compatibilidade de duração/imagens/modelo e preços configurados; em caso de falha na submissão primária, tenta o provedor alternativo elegível. A fila cria registros independentes por variante, cada um associado a um registro de vídeo próprio no IndexedDB, permite reexecução seletiva de itens com falha e mantém estimativas/reservas acumuladas por projeto. Os slots de concorrência permanecem ocupados até o job remoto atingir estado terminal; falhas de submissão ou geração acionam o fallback elegível quando ainda não foi utilizado. O tamanho da fila é limitado por `MULTIAI_VIDEO_MAX_QUEUE` (padrão 100).

Configure preços reais de sua conta/região/modelo no ambiente do servidor. Não há tabela universal embutida, pois os valores variam por contrato, região, resolução, duração e modalidade:

```json
{
  "MULTIAI_VIDEO_PRICING_JSON": "{\"kling\":{\"kling-4.0\":0.12,\"kling-4.0-flash\":0.07},\"veo\":{\"veo-3.1-fast-generate-001\":0.08,\"veo-3.1-generate-001\":0.16}}",
  "MULTIAI_VIDEO_MAX_CONCURRENT": "3",
  "MULTIAI_VIDEO_MAX_PROJECT_CONCURRENT": "2"
}
```

Os preços acima são apenas valores ilustrativos para explicar o formato; substitua-os pelos preços efetivos antes de habilitar o roteamento automático ou limites financeiros. A taxa é interpretada como custo por segundo de vídeo, na moeda definida pela sua própria tabela. O sistema não consulta tabelas comerciais dos provedores em tempo real. Sem preços configurados, a seleção automática é recusada; o modo manual continua disponível sem comparação de custos. O fallback reserva o maior custo estimado entre o provedor primário e o alternativo.

Endpoints autenticados:
- `POST /api/video-orchestrator/plan`: compara os provedores elegíveis e retorna seleção, fallback e estimativas.
- `POST /api/video-orchestrator/jobs`: enfileira uma cena; `variantsCount` de 1 a 3 cria jobs independentes.
- `GET /api/video-orchestrator/jobs?projectId=...`: consulta fila, estados individuais, concorrência e compromisso estimado do projeto.
- `POST /api/video-orchestrator/budget`: define o limite cumulativo de gastos/reservas do projeto.
- `POST /api/video-orchestrator/jobs/:id/retry`: reenvia seletivamente um item que falhou durante a sessão atual.

Limitações operacionais:
- A fila é global dentro de uma instância Node; múltiplas instâncias não compartilham locks/concorrência. Use apenas um worker Node por arquivo de estado.
- Jobs e reservas são persistidos em `data/video-orchestrator.json`. O payload original, especialmente imagens base64, fica somente em memória para não gravar mídia sensível em claro. Se o Node reiniciar enquanto um item aguarda ou está sendo submetido, ele aparece como `interrupted`; nesse caso reenvie a cena pelo painel. A reexecução automática após reinício não é possível sem reanexar as mídias.
- A reexecução seletiva está disponível para falhas/interrupções cujo payload permanece na memória da sessão. Jobs enviados ao provedor são acompanhados no serviço de jobs existente.
- A estimativa não é cobrança final. Impostos, descontos, áudio, resolução, créditos, retries cobrados e regras do provedor podem alterar o custo real. Atualize a tabela de preços e defina uma margem de segurança.
- O orçamento bloqueia novas reservas com base nos valores estimados e nos jobs previamente enfileirados/submetidos. Falhas após a aceitação remota podem ainda gerar cobrança; por segurança, a reserva não é liberada automaticamente.
- A geração simultânea de variantes usa submissões independentes; cada variante tem estado, provedor e erro próprios. Não equivale ao parâmetro sampleCount do Veo.

### English

The Web API now includes a persistent global queue for Kling/Veo scene generation, with global and per-project concurrency limits. The generation panel supports automatic provider selection or manual provider pinning. Routing considers vault credentials, model/duration/image compatibility and configured prices. If primary submission fails, an eligible alternate provider is attempted. Each requested variant becomes an independent job and IndexedDB video record, with its own status, provider and error; concurrency slots remain occupied until the remote job reaches a terminal state. Submission and generation failures trigger an eligible fallback when it has not already been used. Failed items can be retried selectively while their in-memory payload is available. Queue capacity is controlled by `MULTIAI_VIDEO_MAX_QUEUE` (default 100).

Set actual account/region/model prices in the server environment using `MULTIAI_VIDEO_PRICING_JSON`. Each configured rate is interpreted as cost per generated video second. The example values above are illustrative only and must be replaced. The application does not fetch live provider price lists. Automatic selection requires configured rates; manual selection remains available without cost comparison. The fallback reservation uses the higher estimated cost of the primary and alternate providers.

Authenticated endpoints:
- `POST /api/video-orchestrator/plan`: compare eligible providers, fallback and estimates.
- `POST /api/video-orchestrator/jobs`: enqueue a scene; `variantsCount` (1–3) creates independent jobs.
- `GET /api/video-orchestrator/jobs?projectId=...`: inspect queue, individual states, concurrency and project reservations.
- `POST /api/video-orchestrator/budget`: set a cumulative project spending/reservation limit.
- `POST /api/video-orchestrator/jobs/:id/retry`: selectively resubmit a failed item while its payload remains in the current process memory.

Operational limitations: queue coordination is local to one Node instance; do not run multiple workers against the same state file. Queue metadata and reservations persist in `data/video-orchestrator.json`, while original payloads (including base64 images) remain in memory only. A process restart marks queued/submitting items as `interrupted`; users must reattach/resubmit those scenes. Estimates are not final invoices, and remote-accepted failures may still incur charges, so reservations are conservatively retained.


## Estúdio de roteiros / Script Studio

### Português
Cada projeto possui a área **Roteiros**, com dois fluxos de IA:
- **Gerar roteiro:** transforma uma ideia em um roteiro desenvolvido, com título, logline, sinopse, tema, personagens e arcos, estrutura de atos, cenas numeradas, cabeçalhos INT./EXT., ações, diálogos, notas de produção, desfecho e duração estimada. O usuário informa gênero, formato, duração pretendida, público, tom e idioma.
- **Analisar roteiro:** recebe o texto de um roteiro e extrai inventário de personagens, locações, objetos de cena, figurinos/maquiagem, veículos, criaturas, VFX, SFX, música, requisitos especiais e cenas, incluindo vínculos por cena, importância, confiança, riscos de continuidade e informações ausentes.
- O provedor e o modelo são selecionáveis entre OpenAI, Gemini, Claude e endpoints OpenAI-compatible (incluindo Ollama/LM Studio), usando credenciais do cofre Node. Na Web, as chamadas usam a sessão autenticada e o cofre criptografado do backend Node. No Tauri, as chamadas usam o comando nativo seguro e o cofre do sistema operacional. Ambos exigem credencial configurada.
- Os documentos e resultados só são gravados quando o usuário seleciona **Salvar no projeto**. São persistidos localmente no IndexedDB (Dexie v13), vinculados ao projeto, e podem ser reabertos na biblioteca de roteiros.
- A geração de roteiro produz um primeiro roteiro integral, que deve ser revisado editorialmente. A análise é uma extração assistida por IA; itens inferidos e estimativas devem ser validados pela equipe de produção.
- Limite de entrada: 12.000 caracteres para ideias e 60.000 caracteres para roteiros em análise. Os documentos ainda não fazem parte da sincronização central Node de project-data.

### English
Every project includes a **Script Studio** with two AI workflows:
- **Generate screenplay:** expands an idea into a developed screenplay with title, logline, synopsis, theme, character arcs, acts, numbered scenes, INT./EXT. headings, action, dialogue, production notes, ending and estimated duration. Genre, format, target duration, audience, tone and language are configurable.
- **Analyze screenplay:** extracts a production inventory of characters, locations, props, wardrobe/makeup, vehicles, creatures, VFX, SFX, music, special requirements and scenes, with scene references, priority, confidence, continuity risks and missing information.
- Providers/models can be selected from OpenAI, Gemini, Claude and OpenAI-compatible endpoints (including Ollama/LM Studio). Web calls use the authenticated Node backend and its encrypted credential vault; Tauri desktop calls use the native secure provider command and operating-system credential vault.
- Results are persisted only after the user selects **Save to project**. Documents are stored in local IndexedDB (Dexie v13), scoped to the project, and can be reopened from the script library.
- AI-generated screenplays require editorial review. Extracted assets and inferred estimates must be validated by production staff.
- Input limits: 12,000 characters for ideas and 60,000 characters for screenplay analysis. Script documents are not yet included in central Node project-data synchronization.


## Roteiro → ativos → storyboard → geração

- O Estúdio de roteiros oferece uma etapa explícita de revisão/aprovação para incorporar os ativos extraídos ao projeto.
- Personagens novos são criados na biblioteca de personagens existente, com ficha de identidade, versão inicial e memória de continuidade. Personagens já cadastrados são reutilizados por correspondência normalizada de nome; a importação não sobrescreve identidades existentes.
- Cenários/locações e objetos de cena são registros da biblioteca de ativos do projeto, separados por categoria. Figurinos, veículos, criaturas, VFX, SFX e música podem ser importados opcionalmente.
- Cenas podem ser criadas no storyboard a partir da análise, com vínculos para personagens e ativos, diálogos, notas de produção, número da cena e referência ao documento de roteiro. A importação é idempotente por documento/número de cena.
- As cenas entram como rascunhos. O ComfyUI e os fluxos de vídeo podem selecioná-las; o prompt de cena e os personagens vinculados fornecem o contexto inicial. A importação não dispara jobs nem gera mídia automaticamente.
- A biblioteca de ativos, o roteiro e as novas relações são persistidos no IndexedDB local (Dexie). Esta etapa não altera a sincronização central Node dos documentos e ativos.


### Validação manual do fluxo de roteiro

1. Gere ou analise um roteiro na área **Roteiros** e confira personagens, locações, props e cenas.
2. Marque as categorias desejadas, confirme a revisão e selecione **Aprovar e incorporar ao projeto**.
3. Confira os personagens em **Personagens** e cenários/objetos em **Biblioteca de mídia → Biblioteca de ativos do projeto**.
4. Abra **Cenas e storyboard** e confira o número, diálogos, personagens e ativos associados a cada cena.
5. Crie um rascunho de vídeo associado a uma dessas cenas e use a geração por provedor ou o ComfyUI. O prompt deve receber a descrição da cena, a ficha dos personagens e os ativos vinculados.
6. Repita a importação do mesmo documento: personagens/ativos existentes devem ser reutilizados e as cenas do mesmo documento/número não devem ser duplicadas.


## Sincronização central de roteiros e ativos

- O snapshot central Node agora aceita as coleções `scripts` (documentos de roteiro e análises) e `projectAssets` (cenários, objetos e demais ativos do projeto), além de cenas e personagens.
- `syncProjectSnapshot` envia essas tabelas em lotes incrementais junto com as demais coleções do projeto; a hidratação restaura roteiros e ativos ao abrir o projeto em outro navegador ou computador autenticado no mesmo backend.
- O armazenamento central continua usando o arquivo `MULTIAI_PROJECT_DATA_PATH` e a criptografia AES-256-GCM já configurada no serviço Node.
- Salvar um roteiro e aprovar a importação de ativos acionam sincronização central. Se o backend estiver indisponível, os dados permanecem no IndexedDB local e a interface informa que a sincronização está pendente; abrir novamente o projeto tenta sincronizar os registros locais.
- As relações são preservadas pelos IDs estáveis: cenas referenciam `scriptDocumentId`, `characterIds` e `assetIds`; os ativos mantêm `sourceScriptId`. A sincronização não serializa blobs locais de mídia.

## Agregadores de vídeo: Replicate e fal.ai

Os adaptadores de agregadores funcionam pelo backend Node (Web) e reutilizam o ciclo comum de jobs: submissão, persistência do identificador remoto, polling, normalização do resultado e cancelamento.

### Replicate
- Cadastre o token em **Configurações → Provedores → Replicate**.
- No painel de geração, escolha **Replicate** e informe o identificador do modelo no formato `owner/name` para modelos oficiais, ou `owner/name:version` para fixar uma versão.
- O campo **Parâmetros JSON específicos do modelo** aceita o objeto `input` esperado pelo schema do modelo. Se ficar vazio, o adaptador envia `{ "prompt": "..." }`.
- Em imagem-para-vídeo, o adaptador mapeia uma imagem local para o campo genérico `image` quando não há JSON personalizado. Se o modelo usar outro nome de campo, informe-o no JSON.
- O backend cria uma prediction, consulta `GET /v1/predictions/{id}` e usa `POST /v1/predictions/{id}/cancel` para cancelamento.

### fal.ai
- Cadastre a API Key em **Configurações → Provedores → fal.ai**.
- No painel de geração, informe o model ID completo, por exemplo `fal-ai/<modelo>/<endpoint>`, conforme o catálogo/documentação do modelo.
- Informe no JSON os parâmetros definidos pelo schema do modelo. Sem JSON personalizado, o adaptador envia somente `prompt`.
- Para imagem-para-vídeo, o adaptador envia a imagem local como data URI em `image_url` quando o JSON não define outro campo de imagem. Confirme o nome do campo no schema do modelo; URLs públicas e URLs de arquivo fal também podem ser informadas diretamente no JSON.
- O backend envia a requisição à fila `queue.fal.run`, utiliza exatamente as URLs `status_url`, `response_url` e `cancel_url` retornadas pela API, consulta o resultado após `COMPLETED` e usa `PUT` para solicitar cancelamento.
- URLs de mídia fal podem expirar conforme as políticas de retenção do provedor; preserve os resultados no armazenamento do projeto antes do vencimento.

### Contrato reutilizável
O módulo `server/aggregator-adapters.mjs` define operações comuns de submit, poll, cancel e normalização. Cada integração mantém seu protocolo próprio (predictions no Replicate; queue no fal.ai), autenticação e paths validados. Para adicionar outro agregador, implemente o mesmo contrato e registre seu host/autenticação na allowlist do backend; não reutilize endpoints de outro serviço por suposição.

Os dois adaptadores são habilitados na geração Web/Node. A execução nativa Tauri ainda não possui estes adaptadores. O roteamento manual não exige preços configurados. Para incluí-los na seleção automática, configure taxas reais por modelo em `MULTIAI_VIDEO_PRICING_JSON`; a estimativa atual multiplica a taxa configurada pela duração informada e não deve ser usada quando o provedor cobrar por unidade, crédito ou tempo de computação sem conversão apropriada.


## Optional AI providers and offline video models

All cloud providers and local video-model entries are optional. In **Provedores de IA**, each online provider and each offline video model has an independent **Ativado / Desativado** control. Preferences are stored in the current browser profile and are shared by tabs in that profile; they are not server-side account settings and do not synchronize automatically across devices.

The online provider allowlist is passed to the Node video orchestrator, so automatic routing and fallback only consider providers enabled in the current client. Manual video generation, project chat, and ComfyUI execution also check their corresponding enablement preference.

The offline video catalog includes Wan 2.1/2.2, LTX-Video/LTX-2, HunyuanVideo, Mochi, CogVideoX, SkyReels, Pyramid-Flow, Stable Video Diffusion and Open-Sora, with official model/code links. ComfyUI has its own enable/disable switch. Enabling an entry does not download weights or install dependencies; downloading weights does not mean that the selected workflow is ready to execute. Hardware, VRAM/RAM, storage, model license and compatible ComfyUI nodes/workflows must be checked separately.

Use **Baixar para desktop** only for Hugging Face repositories exposed with a direct repository ID. Other entries provide the official repository link for manual download. GitHub code repositories are not automatically downloaded by the Hugging Face downloader.


### Runtime local por modelo e diagnóstico de hardware

- Cada cartão do catálogo offline abre um modal individual com seletor de runtime: ComfyUI, Diffusers ou pipeline oficial nativo. Opções não declaradas como compatíveis para aquele modelo ficam desabilitadas.
- A escolha do runtime é salva no perfil local do navegador. Neste estágio, o seletor registra a preferência e documenta a rota pretendida; ele ainda não instala o runtime nem conecta todos os modelos offline ao ciclo de geração de jobs.
- O modal descreve porte/parâmetros, recursos de geração, limitações e estimativas indicativas de VRAM/RAM. As estimativas não são requisitos garantidos e devem ser confrontadas com a documentação do checkpoint e com o tamanho de resolução/frames.
- **Detectar hardware** consulta `GET /api/local/hardware` no backend Node autenticado. O endpoint informa SO, arquitetura, CPU, RAM e, quando disponível, GPUs NVIDIA e memória via `nvidia-smi`, além da versão CUDA anunciada pelo driver.
- A detecção CUDA não comprova que o toolkit CUDA, PyTorch, bibliotecas ou kernels necessários estejam instalados. O endpoint atual não detecta de forma abrangente GPUs AMD/Intel/Apple nem substitui uma validação de inferência.
- Em implantação remota, os dados correspondem à máquina que executa o backend Node. Para detectar o PC do usuário, o backend deve estar instalado e executando localmente nesse computador.
- A validação final precisa ser executada no computador que hospedará a inferência, com os pesos corretos e o hardware disponível.


## Runtimes offline, ambientes Python e validação de hardware

- O formulário de geração agora aceita **IA offline**. O runtime salvo no modal do modelo é encaminhado junto ao job do orquestrador Node.
- **ComfyUI:** o job pode usar o workflow API salvo na página ComfyUI. O backend aplica os mapeamentos de prompt, largura, altura, frames e imagem; acompanha o prompt até a saída de vídeo. Por segurança, a URL deve ser localhost/loopback ou coincidir com `MULTIAI_COMFYUI_BASE_URL`. Workflows sem mapeamentos compatíveis falham com mensagem explícita. A escolha de checkpoint ainda é feita dentro do próprio workflow ComfyUI.
- **Diffusers:** ambientes isolados em `data/local-ai/venvs/diffusers`, com versões base fixadas (PyTorch 2.5.1, torchvision 0.20.1, Diffusers 0.32.2, Transformers 4.46.3, Accelerate 1.1.1 e bibliotecas de vídeo). O worker possui adaptadores de inferência explícitos para CogVideoX e Stable Video Diffusion; SVD exige imagem inicial. Outros modelos não são marcados como Diffusers compatíveis sem classe/pipeline declarado.
- **Pipelines nativos:** ambiente isolado por modelo em `data/local-ai/venvs/native-<model-id>`. Os adaptadores oficiais executam os CLIs dos respectivos projetos e gravam o MP4 em `payload["outputPath"]`. Consulte `server/local-pipelines/README.md` para as versões efetivamente suportadas.
- **Instalação:** o modal de cada modelo oferece instalar/atualizar o ambiente Python correspondente. A instalação pode consumir vários GB e exige Python 3.10–3.12, espaço em disco e conexão para baixar pacotes.
- **Pesos e versões:** os pesos devem ficar em `modelos/<model-id>/`. No modal, informe uma tag/versão/commit imutável e use “Registrar versão e calcular hashes SHA-256”. O backend gera `multiai-model.json`, calcula hashes em streaming e, na validação, confere arquivos, revisão, configuração do modelo e checksums. Um modelo sem manifesto/hash válido não é considerado pronto.
- **Diagnóstico:** o worker verifica versões Python/PyTorch/Diffusers/Transformers, `pip check`, disponibilidade CUDA, execução de uma operação CUDA, GPU e memória. Também verifica importação de xFormers, FlashAttention e Triton; quando CUDA está ativa, executa smoke tests de xFormers/FlashAttention se instalados. O backend consulta versão do driver via `nvidia-smi`.
- **Limites:** o teste CUDA confirma uma operação pequena, não valida kernels específicos de cada modelo nem garante VRAM suficiente para inferência. A instalação base não instala automaticamente xFormers/FlashAttention, porque as versões precisam corresponder ao build do PyTorch/CUDA. AMD/Intel/Apple ainda não têm diagnóstico completo. A execução Tauri/Rust não está conectada a estes ambientes Python.
- **ComfyUI e checkpoints:** o workflow importado define o checkpoint e nodes. O identificador de modelo selecionado no catálogo não substitui a seleção/configuração do checkpoint dentro do workflow.



### Validação da instalação e geração real

No modal de cada modelo offline, use os dois comandos em sequência:

1. **Validar instalação, CLI oficial, pesos e CUDA:** confere manifesto e hashes SHA-256, executa pip check, consulta CUDA/PyTorch e inicia o CLI oficial com --help. Esse preflight confirma que o ponto de entrada e seus imports essenciais carregam sem iniciar uma inferência pesada; não substitui a geração real.
2. **Executar geração real de teste:** inicia uma inferência curta com prompt de validação, resolução de 480p e perfil reduzido de passos quando o pipeline oficial permite. O ComfyUI executa o workflow API salvo e baixa o MP4 para inspeção local; nesse caso, a quantidade de passos depende do workflow. SkyReels-V3 exige uma imagem de referência; Stable Video Diffusion também exige imagem inicial; outros modelos aceitam imagem somente quando o adaptador declara suporte I2V.
3. O arquivo produzido é inspecionado por ffprobe: o teste exige stream de vídeo, codec, dimensões e duração maior que zero. O relatório JSON fica em data/local-ai/outputs/validation-reports/; até três MP4s recentes por modelo são mantidos em data/local-ai/outputs/ e podem ser reproduzidos no próprio modal.

**Pré-requisito adicional:** instale FFmpeg com ffprobe disponível no PATH. O teste de inferência pode consumir VRAM, RAM e vários minutos; ele só começa após ação explícita do usuário. O perfil reduzido não garante que todos os modelos caibam na GPU, e alguns pipelines mantêm um número mínimo de frames ou etapas. Um resultado aprovado comprova uma geração real naquela máquina, com aqueles pesos, dependências e configuração — não garante todas as resoluções, variantes ou modos T2V/I2V.

## Adaptadores nativos oficiais de vídeo

O runtime offline possui adaptadores nativos por modelo para **Wan 2.1 (1.3B/14B), Wan 2.2 (TI2V 5B/A14B), LTX-Video 0.9.6/0.9.8, LTX-2.5, HunyuanVideo 13B/1.5, Mochi 1 e SkyReels-V2/V3**. Cada um instala seu código oficial em `data/local-ai/sources/<model-id>` e usa ambiente Python isolado em `data/local-ai/venvs/native-<model-id>`. O instalador grava o commit do repositório oficial e as versões instaladas de pacotes.

Os pesos são instalados em `modelos/<model-id>/` pelo gerenciador automático quando há uma fonte oficial única mapeada; o manifesto e os hashes SHA-256 são gerados pelo backend. Para modelos ainda não mapeados, a importação manual continua disponível. Depois do download, valide o runtime. O adaptador SkyReels-V3 exige imagem de referência. Os modelos sem adaptador nativo específico continuam limitados a ComfyUI (quando houver workflow compatível) ou ao runtime Diffusers explicitamente declarado. Consulte [server/local-pipelines/README.md](server/local-pipelines/README.md) para a matriz e limitações.


### Download automático, integridade e manifesto dos pesos

No modal de um modelo offline, **Baixar e instalar pesos oficiais automaticamente** consulta a API da Hugging Face, resolve `main` (ou a revisão informada pela API) para um commit SHA imutável, verifica espaço em disco, baixa os arquivos do snapshot para `modelos/<model-id>/`, retoma arquivos `.partial` quando a conexão é interrompida, calcula SHA-256 local de cada arquivo e grava atomicamente `multiai-model.json`. O manifesto registra repositório, versão descritiva, revisão solicitada, commit imutável, arquivos, tamanhos e hashes. Quando a origem fornece SHA-256 LFS, o valor local é comparado com o hash publicado antes de concluir.

O downloader usa uma allowlist de repositórios oficiais explicitamente mapeados no backend. Modelos com múltiplas variantes, coleções, checkpoints distribuídos ou fontes ainda não verificadas não são baixados automaticamente por tentativa: use o link oficial/importação manual até que a variante exata seja adicionada ao catálogo. Em particular, Wan 2.1 14B e Wan 2.2 A14B usam o checkpoint T2V como padrão do download automático; selecione/import manualmente outra variante I2V quando necessário. A revisão `main` é convertida e registrada como commit SHA no manifesto, evitando que a instalação fique sem identificação.

Para repositórios gated/privados, configure opcionalmente `HF_TOKEN` no ambiente do backend Node e aceite previamente os termos/licenças na Hugging Face. Nunca coloque o token no navegador nem no manifesto. Downloads grandes podem exigir dezenas ou centenas de GiB e bastante tempo; o backend deve permanecer ativo durante a operação. Após baixar, execute a validação de instalação e a geração real de teste. O download e o cálculo de hashes não comprovam, por si só, que o pipeline consegue executar inferência.

Quando o runtime **ComfyUI** está selecionado, o downloader também instala automaticamente os componentes compatíveis no diretório real `ComfyUI/models/` detectado pelo backend Node. A instalação usa hard links quando possível ou cópia com hash verificado, registra `comfyui-install.json` e não sobrescreve arquivos diferentes. A detecção consulta `MULTIAI_COMFYUI_PATH` / `COMFYUI_PATH` e caminhos locais comuns; se necessário, configure `MULTIAI_COMFYUI_PATH` no `.env` do backend. O navegador nunca fornece caminhos arbitrários. O recurso Tauri/Rust ainda não está conectado ao gerenciador Node nesta etapa.


### ComfyUI: configuração automática de checkpoints

Na aba **Sistema → ComfyUI → Workflows**, depois de conectar ao ComfyUI e importar um workflow em formato API, selecione a família do modelo e use **Detectar e configurar checkpoints automaticamente**. O estúdio consulta `/models/checkpoints`, `/models/diffusion_models`, `/models/unet`, `/models/vae`, `/models/text_encoders`, `/models/clip` e `/models/loras`; identifica loaders padrão (CheckpointLoaderSimple, UNETLoader, VAELoader, CLIPLoader, DualCLIPLoader e LoraLoader), preenche as entradas com os arquivos instalados que correspondem à família selecionada e salva o JSON atualizado. Entradas que não têm correspondência são reportadas para revisão.

O instalador classifica arquivos `.safetensors`, `.gguf` e `.ckpt` em `checkpoints`, `diffusion_models`, `text_encoders`, `vae`, `loras` e `controlnet`, de acordo com o caminho/nome no snapshot. Arquivos sem formato ou classificação reconhecidos são ignorados e listados no relatório. Hard links evitam duplicação quando os dois diretórios estão no mesmo volume; caso contrário, a cópia é validada por SHA-256. O mapeador de workflow seleciona os arquivos instalados nos loaders padrão e informa componentes pendentes. Isso elimina a movimentação manual de arquivos reconhecidos, mas não substitui custom nodes, conversões, workflows específicos nem garante que todo snapshot Diffusers seja diretamente executável no ComfyUI. A instalação direta exige que o backend Node esteja no mesmo computador/volume do ComfyUI; para instância remota, execute o backend junto ao ComfyUI ou configure um agente remoto autenticado.

### Catálogo de modelos offline: cobertura de fontes

O gerenciador automático usa uma allowlist de repositórios Hugging Face revisados, não tenta adivinhar URLs. As variantes T2V/I2V disponíveis no seletor de download são registradas no manifesto com repositório e variante específicos.

| Família do catálogo | Repositórios oficiais mapeados / situação |
|---|---|
| Wan 2.1 | T2V 1.3B, T2V 14B e I2V 14B 480P |
| Wan 2.2 | TI2V 5B, T2V A14B e I2V A14B |
| LTX | 0.9.6, 0.9.8, 2.5 e 2.3 |
| MiniMax H3 | FL2VA e Ref2VA no repositório oficial; licença comunitária e hardware multi-GPU devem ser considerados |
| HunyuanVideo | 13B e 1.5 |
| Mochi | Mochi 1 Preview |
| CogVideoX | 2B, 5B T2V/I2V e 1.5 5B T2V/I2V |
| SkyReels | V1, V2 I2V 14B 720P / Diffusion Forcing 14B 720P / T2V 14B 540P, V3 R2V/V2V/A2V, A1 e A2 |
| Pyramid-Flow | SD3 e miniFLUX |
| Stable Video Diffusion | SVD XT |
| Open-Sora | `hpcai-tech/Open-Sora` (v1.x) e `hpcai-tech/Open-Sora-v2` (2.0) |
| OnlyFlow | Componente auxiliar de condicionamento por fluxo óptico; não é gerador autônomo |

**Itens do catálogo que não são modelos geradores de vídeo autônomos:** GGUF é um formato de quantização; FramePack e Pinokio são ferramentas/launchers; One-2-3-45 é reconstrução 3D; PRIME-3B e Whisper PRIME são modelos de linguagem/transcrição; OnlyFlow é condicionamento de movimento. "Ditor" não foi identificado como modelo de pesos abertos para vídeo (o resultado público mais próximo é AiDitor, um aplicativo de criação, não um checkpoint local) e não recebe download de modelo inventado. Open-Sora agora tem downloads versionados para os repositórios oficiais 1.x e 2.0; o workflow de inferência ainda exige a versão correspondente do código e suas dependências. Coleções SkyReels que não correspondem a um repositório único não são baixadas como se fossem um checkpoint único.

O download de MiniMax H3, SkyReels, HunyuanVideo e outros pesos grandes pode exigir aceite de licença, autenticação Hugging Face, armazenamento amplo e GPU/múltiplas GPUs. O download verifica integridade dos arquivos, mas não prova que a combinação de nodes, custom nodes, CUDA e hardware conseguirá executar inferência; valide o workflow e faça um teste real.


## AI Workbench — Personas, Crew Mode, Split Chat e Agent Studio

Cada projeto pode manter personas especializadas, equipes Crew, comparações paralelas de modelos e planos de agentes com aprovação humana. No editor de Personas, o usuário define permissões individuais para consultar o projeto, pesquisar o histórico, analisar/importar roteiros, criar cenas no storyboard, adicionar ativos à biblioteca, enviar geração de vídeo ao orquestrador Kling/Runway e executar workflows API salvos no ComfyUI. Operações que persistem dados ou iniciam jobs exigem aprovação individual antes da execução. Os resultados são registrados no projeto e sincronizados pelo backend Node. O roteador de texto respeita provedores habilitados e usa histórico local de latência/falhas para fallback. Veja [docs/AI-WORKBENCH.md](docs/AI-WORKBENCH.md) para fluxo, permissões, limites e configuração.

## Central de Treinamento e Biblioteca de Libras — Editor de movimentos do rig 3D

Na seção **Central de Treinamento e Biblioteca de Libras → 5. Editor de movimentos do rig 3D**, cadastre um avatar humanoide em GLB ou GLTF para inspecionar sua estrutura e preparar o mapeamento anatômico usado na edição de movimentos.

### Reconhecimento automático e revisão manual

- O editor usa **Three.js, GLTFLoader e DRACOLoader** no navegador para carregar o avatar, percorrer a hierarquia glTF e identificar bones e morph targets. Não exige Blender para visualizar ou inspecionar o rig.
- O mapeador compara nomes, aliases anatômicos e caminhos hierárquicos. Quando a nomenclatura não é suficiente, aplica inferências espaciais conservadoras para alguns ossos do tronco e dos braços.
- As sugestões cobrem quadril/pelve, coluna, tórax, pescoço, cabeça, mandíbula, clavículas, braços, antebraços, mãos e **30 posições de falanges (15 por mão)**, além de campos para ossos faciais.
- A face também pode usar morph targets: o catálogo procura alvos conhecidos para sobrancelhas, olhos/pálpebras, bochechas, mandíbula e configurações da boca. Cada morph target é associado ao mesh que realmente o contém.
- A análise não substitui revisão humana. Confiança é uma pontuação heurística, não uma probabilidade calibrada. Inferências espaciais e lateralidade precisam ser conferidas porque origem, eixos e orientação variam entre avatares.
- O usuário pode clicar no esqueleto 3D ou na região do avatar para selecionar um osso, escolher a função anatômica e confirmar a associação. Os campos também podem ser corrigidos ou limpos manualmente.
- As sugestões não devem ser interpretadas como prova de que o osso tem skin weights úteis ou eixos locais compatíveis. Um osso inexistente não é criado: rigs com menos de 30 falanges permanecem parcialmente mapeados até a correção ou adaptação do modelo.

### Arquivos e persistência

- São aceitos arquivos **.glb** e **.gltf**. Para GLTF com dependências locais, selecione o arquivo .gltf junto com os respectivos .bin e texturas na mesma operação; os recursos locais são incorporados antes do armazenamento. Recursos remotos externos não são copiados. GLB é recomendado para distribuição.
- O perfil salvo mantém o mapa semântico, os identificadores de nós glTF (com caminho hierárquico como fallback), os vínculos de morph targets e os keyframes.
- Ao cadastrar outro avatar, o mapa e os keyframes do perfil substituído são reinicializados para evitar associações acidentais com o modelo anterior.
- Os keyframes permitem registrar translação em metros, rotação em graus e valores de morph targets por frame. O perfil pode ser exportado como JSON para integração e validação posteriores.

### Limites atuais

O editor realiza inspeção, sugestão, correção e persistência do mapeamento. Isso **não equivale ao retargeting completo nem à validação linguística de sinais LIBRAS**. Antes de usar um perfil na produção, confira pose de repouso, hierarquia, skinning, eixos locais, deformação das mãos e expressões faciais no avatar real. A aplicação final dos keyframes e morph targets depende do pipeline de animação/renderer correspondente.

Documentação técnica: [docs/LIBRAS-RIG-EDITOR.md](docs/LIBRAS-RIG-EDITOR.md).

## Tradução e preparação de avatar LIBRAS

O painel **Avatar & Lip Sync Studio → Legendas automáticas → Tradução e sinalização em LIBRAS** permite importar o corpus pt-br2libras-gloss (Mendeley Data, versão 1, CC BY-SA 4.0) e consultar correspondências exatas Português Brasileiro → glosa LIBRAS. Frases sem correspondência são sinalizadas como não traduzidas; sugestões aproximadas nunca são promovidas automaticamente a traduções.

A interface também aceita um manifesto JSON de mapeamento `gloss` → `mmsGloss` para um dicionário de animações LIBRAS cujos direitos de uso comercial, adaptação e redistribuição tenham sido confirmados. Com todas as glosas mapeadas, o usuário pode exportar uma sequência CSV no formato MMS para processar em uma instalação separada do [DFKI-SignLanguage/MMS-Player](https://github.com/DFKI-SignLanguage/MMS-Player). O exportador não instala o MMS-Player, não inclui clipes e não renderiza o avatar automaticamente; o dicionário precisa conter sinais LIBRAS compatíveis. O MMS-Player é um protótipo de pesquisa e não é certificado para produção linguística.

Atribuição do corpus: Manuella Lima, Daniel França, Diego Silva, Dilainne Albuquerque, Daniel Lacerda, Rostand Costa, Guido Souza Filho e Tiago Maritan de Araújo (UFPB), DOI [10.17632/ryj88ckjww.1](https://doi.org/10.17632/ryj88ckjww.1). Adaptações do corpus devem respeitar a licença ShareAlike. Referência do MMS-Player: Shailesh Mishra, Fabrizio Nunnari e Patrick Gebhard, GPL-3.0; seu código não foi incorporado ao MultiAI. O repositório do MultiAI está sob GNU GPL-3.0; GNU GPL-4 não existe. Consulte [a documentação de licenças e integração](docs/AVATAR-SUBTITLES-LIBRAS.md).


## Compatibilidade Windows (x64)

O projeto mantém uma única aplicação para Windows 8/8.1, Windows 10 e Windows 11, com níveis de suporte distintos. A matriz completa, os limites dos navegadores e os procedimentos de ativação estão em [docs/WINDOWS-COMPATIBILITY.md](docs/WINDOWS-COMPATIBILITY.md).

- **Windows 8/8.1 x64:** modo local experimental, com Node.js 22 ou superior, opt-in explícito e validação de dependências na máquina. O instalador não baixa runtimes nem ferramentas automaticamente nesses sistemas.
- **Windows 10 x64:** modo local condicionado ao build/runtime; o Windows 10 encerrou o suporte geral em outubro de 2025.
- **Windows 11 x64:** modo local e acesso ao servidor central.
- **Windows 7:** não faz parte da matriz e é bloqueado.
- **32 bits:** não suportado para hospedagem local.

No Windows 8/8.1, o instalador configura `MULTIAI_ALLOW_LEGACY_WINDOWS=1` e `NODE_SKIP_PLATFORM_CHECK=1` somente no processo atual. Para comandos manuais, consulte a documentação. O backend local exige Node.js 22 ou superior; o bypass não torna o Node.js oficialmente compatível com sistemas antigos.

## Substituição de personagens em vídeo

A seção **Substituir personagens** fica disponível dentro de cada projeto. Ela aceita:
- Um vídeo enviado pelo usuário ou um vídeo pronto do projeto.
- Uma foto de referência enviada pelo usuário (pode conter um elenco) ou a imagem de um personagem já cadastrado no elenco.
- Escopo de substituição: personagem principal, todos os personagens correspondentes às identidades distintas da foto ou alvo descrito manualmente no prompt. A substituição de vários personagens diferentes exige que o workflow implemente mapeamento de múltiplas identidades.
- Prompt positivo e negativo editáveis para orientar identidade, aparência, movimento e preservação do cenário.

A execução usa a instância ComfyUI configurada em **Sistema → ComfyUI**. Importe um workflow em formato **API JSON** que implemente de fato detecção/segmentação dos sujeitos, rastreamento temporal, transferência de identidade e composição/inpainting dos quadros. Mapeie os nós de entrada de vídeo, imagem de referência e, opcionalmente, prompt positivo/negativo; valide a estrutura contra `/object_info` antes de executar.

O workflow recebe o vídeo e a imagem enviados em `/upload/image`, é enfileirado em `/prompt` e acompanhado pelo histórico ComfyUI. O resultado só é considerado concluído quando o histórico disponibiliza um arquivo de vídeo; imagens isoladas não são aceitas. O arquivo final é salvo no Object Storage Node e registrado no histórico de vídeos, biblioteca de mídia, histórico de jobs e linha do tempo do projeto. O vídeo original não é sobrescrito.

### Detecção e rastreamento de pessoas no ComfyUI

O repositório agora inclui o nó **MultiAI Person Detection + Tracking Masks**, no pacote `comfyui/custom_nodes/ComfyUI-MultiAI-MaskSequenceLoader`. Ao usar o instalador do MultiAI Film Studio, execute **Sistema → ComfyUI → Instalar/atualizar**: o estúdio copia o pacote gerenciado para `ComfyUI/custom_nodes` e valida a disponibilidade de `torch` e `torchvision` no ambiente Python detectado. Reinicie a instância após a instalação. Também é possível instalar manualmente. A primeira execução baixa os pesos do TorchVision Mask R-CNN ResNet-50 FPN (COCO).

No workflow API, conecte a saída `IMAGE` do carregador de vídeo (por exemplo, VHS Load Video) à entrada `frames` do nó. Ele gera uma máscara temporal e um manifesto JSON com IDs de rastreamento, caixas e confiança por frame. Use `target_track_id=-1` para a união de todas as pessoas ou um ID específico para isolar uma pessoa. No painel, o modo principal seleciona o ID 1 e o modo manual permite informar outro ID. A união de máscaras não separa identidades: para substituir várias pessoas por referências diferentes, crie ramificações independentes por ID de rastreamento e conecte cada uma à sua própria referência fotográfica.

A máscara é reduzida até o limite configurado (512 px por padrão); o workflow deve redimensioná-la para a resolução do vídeo antes do inpainting. IDs gerados por associação IoU são locais ao clipe e podem mudar em cortes/oclusões. O nó não faz reconhecimento biométrico, face swap nem transferência de identidade: a síntese condicionada pela foto e a reconstrução temporal continuam sendo responsabilidade do modelo/workflow posterior. Consulte `comfyui/custom_nodes/ComfyUI-MultiAI-MaskSequenceLoader/CHARACTER-TRACKING.md`.

**Limitação importante:** o painel é o orquestrador de um workflow real, não um modelo de substituição por si só. Um workflow genérico de image-to-video ou inpainting de objeto não garante troca de identidade humana. O workflow precisa ter nós/modelos compatíveis com vídeo e transferência de identidade. A validação do grafo confirma os nós e inputs mapeados, mas não certifica a qualidade visual, a preservação de identidade, a estabilidade facial ou a consistência temporal. Teste primeiro com um clipe curto e revise o resultado antes de utilizá-lo em uma produção final.

Limites de upload nesta primeira versão: vídeo até 250 MiB e imagem de referência até 30 MiB. A disponibilidade de codecs, nós de vídeo, VRAM e modelos depende da instalação local do ComfyUI.


## Troca facial e substituição integral de personagens

A seção **Projeto → Substituir personagens** oferece dois modos independentes:

- **Personagem completo:** workflow de vídeo baseado em Wan2.2 Animate ou outro pipeline compatível. Para vídeos com várias pessoas, a segmentação e o rastreamento por pessoa precisam ser executados antes da etapa generativa; o nó MultiAI Person Tracking fornece máscaras/rastreamento, mas não substitui identidades por si só.
- **Somente rosto:** pode usar ReActor como nó customizado do ComfyUI ou FaceFusion standalone executado diretamente pelo backend Node.js. ReActor exige workflow importado; FaceFusion standalone usa a CLI oficial e não depende do ComfyUI.

A validação consulta `/object_info` para o ReActor e verifica a instalação/ONNX Runtime para o FaceFusion standalone. O workflow ReActor é fornecido/importado pelo usuário, pois os nomes dos sockets e os nós de decodificação/encoding variam entre extensões e versões.

Em ambos os modos, o arquivo original permanece intacto, o resultado é validado quanto à resolução e duração e é salvo na biblioteca/histórico do projeto. A troca facial altera apenas a identidade facial; não substitui cabelo, corpo, roupa ou pose. Use imagens de referência e vídeos para os quais você tenha autorização de uso.


## FaceFusion standalone — troca facial sem ComfyUI

O modo **Somente rosto → FaceFusion standalone** executa FaceFusion diretamente pelo backend Node.js, sem exigir nó customizado no ComfyUI. A integração utiliza a CLI oficial em modo `headless-run`, com o processador `face_swapper`, caminho da imagem-fonte, vídeo-alvo e arquivo de saída.

### Instalação e detecção

A instalação do FaceFusion e de seus runtimes Python/ONNX é feita conforme a documentação oficial: https://docs.facefusion.io/installation. O aplicativo não executa `pip install` automático nem substitui pacotes ONNX/CUDA existentes, pois a combinação de Python, driver NVIDIA, CUDA, DirectML e ONNX Runtime depende do hardware e da versão instalada.

Configure o backend Node com os caminhos da instalação:

```dotenv
MULTIAI_FACEFUSION_PATH=C:/AI/FaceFusion
MULTIAI_FACEFUSION_PYTHON=C:/AI/FaceFusion/.venv/Scripts/python.exe
```

No Linux/macOS, informe o diretório do repositório e o Python do ambiente virtual correspondente (por exemplo, `.venv/bin/python`). Reinicie o backend após alterar as variáveis. Se os caminhos não forem definidos, o detector procura instalações em diretórios convencionais do projeto e do usuário.

### Diagnóstico, aceleração e jobs

- `GET /api/facefusion/status` detecta a CLI e consulta os Execution Providers disponíveis no ONNX Runtime.
- A interface apresenta os aceleradores detectados e permite escolher `auto`, CUDA, DirectML, CoreML, ROCm, TensorRT, MIGraphX ou CPU, limitados ao que a instalação realmente disponibiliza.
- O modo automático prioriza CUDA, depois DirectML e, por fim, CPU.
- `POST /api/facefusion/jobs` cria um job; `GET /api/facefusion/jobs/:id` consulta o progresso; `DELETE /api/facefusion/jobs/:id` solicita cancelamento.
- Os jobs são persistidos em `data/facefusion/jobs.json`, executados com concorrência limitada e marcados como interrompidos caso o backend reinicie durante a inferência.
- Vídeo e foto são copiados para uma pasta temporária isolada. Quando `cleanupInputObjects=true`, as cópias temporárias enviadas para o job são removidas ao final; o arquivo original do projeto não é apagado.
- O resultado é salvo no object storage e registrado na coleção de assets do projeto.

### Seleção de rostos

O modo padrão usa correspondência com o rosto de referência (`reference`). Também estão disponíveis os modos `one` e `many`, conforme a semântica da CLI instalada. Em cenas com várias pessoas, revise o resultado antes de aprová-lo: a troca facial não substitui corpo, cabelo ou roupa e a seleção automática pode exigir ajuste de referência/posição.

A CLI e os argumentos são baseados na documentação oficial de [comandos](https://docs.facefusion.io/usage/cli-commands/general), [caminhos](https://docs.facefusion.io/usage/cli-arguments/paths), [processadores](https://docs.facefusion.io/usage/cli-arguments/processors) e [provedores de execução](https://docs.facefusion.io/usage/cli-arguments/execution).

#### Seleção manual do rosto de destino

No painel **Projeto → Substituir personagens → Somente rosto → FaceFusion standalone**, selecione um vídeo para gerar seis quadros de pré-visualização. Clique no quadro em que o rosto-alvo aparece com maior nitidez, informe o FPS real do vídeo, ajuste o índice do rosto (base zero) e escolha a ordenação usada pelo detector. O backend envia ao FaceFusion `--reference-frame-number`, `--reference-face-position` e `--face-selector-order`; o modo `reference` acompanha a identidade escolhida ao longo do vídeo. A prévia é extraída localmente no navegador e não substitui a detecção facial do FaceFusion.


A seleção manual também chama `POST /api/facefusion/analyze-frame` para detectar rostos no quadro selecionado usando o analisador instalado do FaceFusion. A resposta inclui caixas normalizadas e a posição de cada rosto na ordenação configurada; a interface desenha as caixas e permite selecionar diretamente a pessoa desejada.


#### Substituição de várias identidades no mesmo vídeo

O painel também permite ativar **Substituir várias identidades diferentes no mesmo vídeo** no modo FaceFusion standalone. Cadastre de 2 a 8 pessoas, associe uma imagem de referência a cada uma e escolha um índice facial distinto entre os rostos detectados no quadro selecionado. O backend executa os jobs FaceFusion sequencialmente: cada etapa recebe o resultado da etapa anterior, preservando as substituições já aplicadas. O resultado final é validado e registrado como um novo vídeo; o original não é sobrescrito.

**Limites desta abordagem:** a associação é baseada no índice/posição facial do quadro de referência e na ordenação configurada, não em um ID de track persistente. O pipeline não faz reidentificação automática quando pessoas se cruzam, saem e retornam ao quadro, mudam muito de posição ou quando a ordem de detecção muda. O FaceFusion pode alterar a aparência de outro rosto se a seleção deixar de corresponder; revise cada resultado e use clipes curtos de teste. Para múltiplas identidades com tracking robusto por pessoa, ainda é necessário integrar detecção + tracking temporal + máscaras independentes e composição por track. Esta função não substitui pessoas de corpo inteiro.


### Rastreamento temporal por pessoa — evolução

O nó **MultiAI Person Detection + Tracking Masks** foi aprimorado para associar detecções com três sinais: caixa prevista pela velocidade suavizada, IoU da caixa prevista e histograma RGB da região da pessoa. A associação também considera a distância normalizada entre centros e mantém IDs durante pequenas falhas de detecção limitadas por `max_gap`. Os testes unitários dessa associação são executados no CI.

Isso reduz a dependência de IoU entre quadros consecutivos, mas não equivale a reidentificação biométrica nem garante IDs sem trocas em oclusões, cortes de cena ou pessoas visualmente semelhantes. O workflow ainda exige revisão do manifesto e das máscaras; a geração de corpo inteiro por identidade e a composição temporal continuam dependendo do modelo de vídeo conectado.


## SDKs para integrações externas

O repositório inclui clientes oficiais para integrações externas:

- [SDK TypeScript/JavaScript](./sdks/typescript/README.md) — Node.js e runtimes com Fetch API.
- [SDK Python](./sdks/python/README.md) — Python 3.10+, sem dependências externas.
- [Relatório da etapa 9](./docs/API-SDKS-STEP-9.md).

Os SDKs usam tokens Bearer de aplicação e os scopes/ACLs concedidos pelo administrador. Não exponha tokens em aplicações web públicas. O frontend React principal permanece integrado diretamente aos serviços internos e não depende desses SDKs.
