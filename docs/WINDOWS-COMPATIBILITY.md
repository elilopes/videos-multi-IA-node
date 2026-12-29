# Compatibilidade Windows e modos de implantação

## Objetivo

O MultiAI Film Studio mantém uma única base React + Node.js e oferece dois modos de implantação:

1. **Local:** frontend e backend Node.js executam no computador do usuário. Os arquivos, jobs locais, runtimes Python/PyTorch/Diffusers e adaptadores nativos ficam na máquina local.
2. **Servidor central:** frontend e backend executam em um servidor atualizado. Os computadores clientes acessam a URL HTTPS; não precisam instalar Node.js, Git ou runtimes de IA locais para usar provedores remotos.

O modo servidor não transforma um Windows antigo em uma plataforma segura. O navegador cliente ainda precisa suportar os recursos JavaScript e TLS usados pela aplicação.

## Matriz de suporte

| Sistema | Modo local | Acesso ao servidor central |
| --- | --- | --- |
| Windows 8 x64 | Experimental (opt-in) | Experimental, se o navegador suportar a aplicação |
| Windows 8.1 x64 | Experimental (opt-in) | Experimental, se o navegador suportar a aplicação |
| Windows 10 x64 | Compatibilidade técnica condicionada ao build e ao runtime; sistema operacional fora de suporte geral | Suportado com navegador atualizado |
| Windows 11 x64 | Suportado | Suportado com navegador atualizado |
| Windows 32 bits | Não suportado para hospedagem local | Pode acessar apenas se o navegador cliente suportar a aplicação |

**Importante:** Windows 8 e 8.1 estão fora do suporte oficial da Microsoft e não são plataformas oficialmente suportadas pelo Node.js moderno. O modo local experimental depende de um runtime x64 que consiga executar nessa máquina e exige a opção explícita `MULTIAI_ALLOW_LEGACY_WINDOWS=1`, além de `NODE_SKIP_PLATFORM_CHECK=1` para contornar a verificação de plataforma do Node.js. Isso não torna o runtime oficialmente compatível nem garante que todos os módulos nativos funcionem.

Windows 7 não faz parte da matriz do MultiAI e é recusado pelo diagnóstico e pelo instalador.

Windows 10 encerrou o suporte geral da Microsoft em 14 de outubro de 2025. A execução local pode funcionar em builds compatíveis, mas o uso conectado à Internet deve considerar o risco de um sistema operacional sem atualizações de segurança.

## Runtime local

- Arquitetura alvo: Windows x64.
- Runtime mínimo do projeto: Node.js 22.x ou superior. Em Windows 8/8.1, a execução é experimental e não representa suporte oficial do Node.js.
- O instalador verifica a versão do Windows, arquitetura e versão do Node.js antes de instalar dependências.
- Windows 8/8.1 podem habilitar o modo local experimental com opt-in explícito; o instalador não baixa runtimes, Git ou FFmpeg automaticamente nesses sistemas.
- Windows 7 não é suportado e é bloqueado.
- Windows 10/11 exigem Node.js x64. Se a versão instalada for anterior à mínima, atualize o runtime antes de instalar dependências.
- A compatibilidade dos modelos locais depende também de Python, PyTorch, CUDA, drivers, FFmpeg, memória e GPU. O diagnóstico do sistema não garante que cada modelo de IA será executado.

Execute o diagnóstico após instalar Node.js em Windows 10/11:

```powershell
npm run check:platform
npm install
npm run start
```

### Ativar o modo experimental no Windows 8/8.1

O instalador `Instalar-MultiAI-Windows.ps1` reconhece Windows 8 (versão 6.2) e Windows 8.1 (versão 6.3), exige x64 e Node.js 22 ou superior, e define as variáveis somente no processo do instalador:

- `MULTIAI_ALLOW_LEGACY_WINDOWS=1`: opt-in para o modo local experimental do MultiAI.
- `NODE_SKIP_PLATFORM_CHECK=1`: ignora a barreira de versão do Windows do executável Node.js.

Para executar os comandos manualmente em uma nova sessão do PowerShell:

```powershell
$env:MULTIAI_ALLOW_LEGACY_WINDOWS = '1'
$env:NODE_SKIP_PLATFORM_CHECK = '1'
npm.cmd run check:platform
npm.cmd install
npm.cmd run start
```

Essas variáveis não corrigem incompatibilidades do sistema operacional. O modo experimental pode falhar em módulos nativos, criptografia/TLS, subprocessos, ferramentas de IA e recursos do navegador. O instalador não instala Node.js, Git ou FFmpeg automaticamente em Windows 8/8.1. O runtime deve ser fornecido e validado pelo administrador.

Windows 7 não é suportado. Windows 8/8.1 também estão fora de suporte de segurança; não recomendamos armazenar credenciais, chaves de API ou dados sensíveis nesses computadores. Para uso seguro, prefira o servidor central em um sistema atualizado e um cliente com navegador moderno.

Para gerar saída estruturada do diagnóstico:

```powershell
npm.cmd run check:platform -- --json
npm.cmd run check:windows -- --json
```

O comando `check:windows` também valida a presença de `Instalar-MultiAI-Windows.ps1`, detecção de Python/PyTorch/Diffusers/CUDA, disponibilidade de `ffmpeg`/`ffprobe`/`llama-server` e permissão de escrita nos diretórios `data` e `models`.

## Servidor central

Hospede frontend e backend em um servidor com sistema operacional e Node.js atualmente suportados. Publique a aplicação atrás de um proxy reverso HTTPS (por exemplo, Caddy, Nginx ou IIS com proxy reverso), mantenha o backend não exposto diretamente à Internet e configure firewall, autenticação, backups e armazenamento persistente.

Configuração geral:

1. Instale uma versão LTS mantida do Node.js x64 no servidor.
2. Clone o repositório e instale dependências com npm.
3. Configure `.env`, senha de workspace, chave mestra, origem pública HTTPS e porta interna.
4. Execute o backend e o frontend conforme o procedimento de produção do projeto.
5. Configure o proxy HTTPS para encaminhar a aplicação e as rotas `/api` ao mesmo deployment.
6. Mantenha `data/`, `.env` e os backups fora do controle de versão; proteja e faça backup da chave mestra junto ao cofre criptografado.
7. Não exponha serviços locais de inferência do servidor (Ollama, LM Studio ou portas administrativas) diretamente à Internet.

No modo servidor, os caminhos locais, GPUs e serviços de IA referem-se à máquina que hospeda o backend, não ao computador do navegador. Para usar uma GPU ou runtime de IA de um cliente remoto, é necessário um agente local autenticado e uma integração específica; o acesso pelo navegador sozinho não concede acesso ao hardware do cliente.

## Limites dos clientes Windows antigos

Windows 8/8.1 estão fora de suporte de segurança. Seus navegadores disponíveis podem não receber correções de segurança nem implementar APIs web modernas exigidas pela aplicação. O modo servidor evita instalar Node.js nesses clientes, mas não garante compatibilidade do navegador. O acesso remoto a partir desses sistemas é experimental. Para uso seguro, acesse o servidor a partir de Windows 11 ou de outro dispositivo com navegador atualizado.

## Verificações e política de segurança

- Não tratar `NODE_SKIP_PLATFORM_CHECK=1` como correção de compatibilidade; ele só ignora uma verificação do Node.js e é usado exclusivamente junto ao opt-in experimental.
- Não instalar Node.js EOL automaticamente.
- Não baixar runtimes de espelhos não oficiais.
- Não prometer que um navegador legado suporta autenticação, WebCrypto, WebGL, uploads ou streaming.
- A instalação local deve falhar com uma mensagem explicativa quando SO, arquitetura ou runtime não forem suportados.

## Publicação do modo servidor com Docker

O repositório inclui `Dockerfile`, `docker-compose.yml` e uma configuração Nginx. A imagem separa o frontend estático do backend Node.js; o backend mantém os dados persistentes em um volume Docker.

1. Em um servidor atualizado com Docker Engine e Docker Compose v2, clone o repositório.
2. Copie `.env.example` para `.env`.
3. Edite `.env`: defina `APP_ORIGIN` com a origem HTTPS pública exata (por exemplo, `https://studio.seudominio.com`), uma senha longa em `MULTIAI_LOGIN_PASSWORD`, `MULTIAI_API_SESSION` com pelo menos 32 caracteres aleatórios e `MULTIAI_MASTER_KEY` com exatamente 64 caracteres hexadecimais.
4. Gere segredos fortes no servidor, por exemplo com OpenSSL: `openssl rand -hex 48` para `MULTIAI_API_SESSION`, `openssl rand -hex 32` para `MULTIAI_MASTER_KEY` e `openssl rand -base64 32` para uma senha inicial. Não reutilize os valores de exemplo.
5. Execute `docker compose up -d --build`.
6. Configure um proxy reverso TLS externo (Caddy, Nginx ou equivalente) para encaminhar o domínio HTTPS à porta local publicada pelo serviço web (padrão 8080). Não exponha a porta 8787 do backend diretamente.
7. Faça backup seguro do volume `multiai-data` e dos valores de `.env`. Perder a chave mestra impede a leitura do cofre de credenciais.

O container web entrega o frontend e encaminha `/api/` ao backend. A variável `APP_ORIGIN` deve corresponder ao host e protocolo usados pelo navegador; quando houver porta não padrão, inclua-a na origem. O compose publica HTTP para que o proxy TLS possa terminar HTTPS. Não disponibilize o serviço publicamente em HTTP puro.

O modo servidor executa os recursos locais no servidor. Modelos, GPUs, arquivos e runtimes do servidor pertencem ao host/container; o navegador remoto não ganha acesso automático ao hardware local do cliente.

### Limitações da imagem Docker

A imagem de servidor inclui o backend Node.js e o frontend web, mas não instala Python, FFmpeg, CUDA, drivers de GPU nem pesos de modelos. Ela atende o fluxo central de aplicação e provedores remotos; inferência local exige preparar o host/worker com os runtimes correspondentes e conectar esse worker de forma autenticada. Não monte o socket Docker nem exponha portas de inferência diretamente à Internet como atalho de integração.
