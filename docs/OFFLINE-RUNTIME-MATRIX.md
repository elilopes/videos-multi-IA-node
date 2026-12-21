# Matriz de runtimes offline

Consulte também [duração máxima por geração](LOCAL-VIDEO-DURATIONS.md) e [gerenciador de restauração/inpainting](VIDEO-RESTORATION-DEPENDENCIES.md).

O estúdio não exige ComfyUI para os modelos que possuem adaptador Diffusers ou adaptador nativo oficial. O runtime selecionado deve estar instalado, os pesos da variante correspondente devem estar presentes e o preflight deve passar antes da geração.

| Família / modelo | Runtime independente do ComfyUI | Tarefas confirmadas pelo adaptador |
|---|---|---|
| CogVideoX 2B | Diffusers | T2V |
| CogVideoX 5B | Diffusers | T2V e I2V (checkpoint/variante I2V) |
| CogVideoX 1.5 5B | Diffusers | T2V e I2V (checkpoint/variante I2V) |
| Stable Video Diffusion XT | Diffusers | I2V; exige imagem inicial |
| Wan 2.1 1.3B / 14B | Pipeline oficial nativo | T2V; 14B também I2V |
| Wan 2.2 TI2V 5B / A14B | Pipeline oficial nativo | TI2V 5B e T2V/I2V A14B |
| LTX-Video 0.9.6 / 0.9.8 | Pipeline oficial nativo | T2V/I2V |
| LTX-2.5 | Pipeline oficial nativo | T2V/I2V audiovisual |
| LTX-2.3 | Pipeline oficial nativo LTX-2 | T2V/I2V audiovisual; Gemma 3 12B e checkpoint distilled 1.1 baixados e verificados; Linux, Python 3.12, CUDA >12.7 |
| HunyuanVideo 13B / 1.5 | Pipeline oficial nativo | T2V; HunyuanVideo 1.5 também I2V |
| Mochi 1 | Pipeline oficial nativo | T2V |
| SkyReels-V1 | Pipeline oficial nativo | T2V/I2V; variante de pesos selecionável |
| SkyReels-V2 | Pipeline oficial nativo | T2V/I2V |
| SkyReels-V3 | Pipeline oficial nativo | Reference-to-Video com imagem de referência |
| SkyReels-A1 | Pipeline oficial nativo | Animação de retrato condicionada por imagem + vídeo ou áudio de condução; Python 3.10/Linux/CUDA; pesos DiffPoseTalk de áudio instalados manualmente a partir do Drive oficial |
| SkyReels-A2 | Pipeline oficial nativo | Composição condicionada por três imagens; CUDA |
| OnlyFlow | Pipeline oficial nativo + Diffusers customizado | Video-to-Video condicionado por fluxo óptico; exige vídeo-fonte, SD 1.5, IP-Adapter, AnimateDiff e RAFT |
| MiniMax H3 | Diffusers ModularPipeline oficial | FL2VA T2VA/primeiro-último frame; Ref2VA com 1–9 imagens; vídeo+áudio sincronizados |
| Pyramid-Flow SD3 / miniFLUX | Pipeline oficial nativo | T2V/I2V; ambiente Python 3.8.10 separado |
| Open-Sora 2.0 | Pipeline oficial nativo via torchrun | T2I2V; Linux; execução distribuída/offload |

## Modelos especializados e limitações de tarefa

Todas as famílias anteriormente listadas como exclusivas do ComfyUI receberam adaptadores nativos independentes quando o repositório oficial fornece um caminho de execução compatível. Isso não significa que todas ofereçam T2V/I2V genérico:

- SkyReels-A1 oferece animação de retrato, com entrada de imagem + vídeo ou áudio de condução.
- SkyReels-A2 exige três imagens de referência ordenadas (pessoa/elemento, objeto, cenário).
- MiniMax H3 FL2VA e Ref2VA estão integrados; Ref2VA aceita 1–9 imagens no formulário atual, ainda sem referências de vídeo/áudio.
- OnlyFlow é video-to-video condicionado por fluxo óptico, não geração autônoma a partir de texto.
- Pyramid-Flow oficial requer Python 3.8.10 e PyTorch 2.1.2; configure MULTIAI_PYTHON_PYRAMID com o executável Python 3.8.10 para criar o venv isolado.
- Open-Sora 2.0 usa o pipeline T2I2V oficial via torchrun e requer Linux; a configuração distribuída e VRAM variam com resolução e checkpoint.
- LTX-2.3 baixa o encoder Gemma 3 12B além dos checkpoints; o acesso ao repositório Gemma pode exigir aceite de licença na Hugging Face.

Os adaptadores especializados não devem ser apresentados como substitutos de tarefas que seus modelos não suportam. A seleção de runtime e variante é validada antes da inferência.

## Compatibilidade Windows / Linux

O inicializador Windows usa PowerShell e WinGet para preparar Node.js LTS, Python 3.10–3.12, Git e FFmpeg. O gerenciador Python cria venvs nativos em `Scripts\\python.exe` no Windows e em `bin/python` em Unix. Adaptadores sem a marca `nativeLinuxOnly` podem ser instalados diretamente no Windows, sujeitos às wheels e dependências oficiais; modelos explicitamente Linux-only permanecem restritos a Linux/WSL2. Consulte [Instalação nativa no Windows](WINDOWS-INSTALL.md) para pré-requisitos e detalhes.

## Instalação e validação

1. Abra Modelos Offline e selecione o modelo e a variante correta (T2V/I2V quando disponível).
2. Baixe os pesos pelo repositório oficial. O instalador registra o commit imutável e SHA-256 dos arquivos baixados.
3. Instale o runtime independente correspondente.
4. Execute a validação de ambiente, dependências e pesos.
5. Para CogVideoX e Stable Video Diffusion, execute o teste real de geração com uma imagem de referência quando estiver testando I2V.
6. O teste real valida o arquivo produzido com ffprobe; CI não baixa checkpoints nem simula uma inferência GPU real.

A compatibilidade final depende de driver, CUDA, VRAM, versão de PyTorch, licença/acesso do repositório e variante dos pesos. O detector Ollama lista runtimes e modelos de linguagem locais; ele não converte modelos Ollama em geradores de vídeo. A lista de modelos disponíveis no catálogo não implica que todos tenham execução nativa independente.
