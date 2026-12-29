# Matriz de runtimes offline

Consulte também [duração máxima por geração](LOCAL-VIDEO-DURATIONS.md) e [gerenciador de restauração/inpainting](VIDEO-RESTORATION-DEPENDENCIES.md).

A execução local usa o runtime Diffusers unificado ou adaptadores nativos oficiais; não há runtime externo de workflow. O runtime selecionado deve estar instalado, os pesos da variante correspondente devem estar presentes e o preflight deve passar antes da geração.

| Família / modelo | Runtime disponível | Tarefas confirmadas pelo adaptador |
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

A matriz registra somente os runtimes e tarefas declarados pelos adaptadores disponíveis. A presença de um modelo no catálogo não implica compatibilidade genérica com T2V/I2V nem torna executáveis workflows externos importados:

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

A compatibilidade final depende de driver, CUDA, VRAM, versão de PyTorch, licença/acesso do repositório e variante dos pesos. O runtime nativo GGUF é independente dos runtimes de geração de vídeo; pesos de LLM não são convertidos em geradores de vídeo. A lista de modelos disponíveis no catálogo não implica que todos tenham execução nativa independente.

## Estado real de homologação e política de integridade

- **Fonte autoritativa de compatibilidade**: `server/hardware-compatibility-matrix.mjs` (exposta em `GET /api/local-ai/compatibility`) consolida tarefas, variantes, dispositivos, dtypes, quantizações, modos de offload, componentes auxiliares e requisitos de plataforma/Python/CUDA.
- **Política FP8 em Diffusers**: FP8 permanece **desabilitado** no runtime Diffusers e não é mais declarado como suportado no inventário unificado. O cast FP8 interno do CLI oficial `LTX-2.5` (`--quantization fp8-cast`) é exclusivo daquele pipeline nativo.
- **Integridade (`declared` vs `verified`)**: a simples presença de manifesto (`multiai-model.json`) ou hash registrado classifica o item como `declared`. O estado `verified` só é atribuído após verificação real de tamanho e SHA-256 em disco (`GET /api/local-ai/inventory?verify=1` ou `POST /api/local/models/:id/verify`).
- **Ciclo de vida de modelos e LoRAs**: além de download/retomada e pin de revisão, estão disponíveis remoção com quarentena/restauração (`DELETE /api/local/models/:id`, `POST /api/local/models/:id/restore`), limpeza de arquivos `.partial` (`POST /api/local/models/:id/cleanup-partials`), remoção de LoRAs (`DELETE /api/local-ai/loras`), remoção de modelos GGUF (`DELETE /api/local-ai/gguf/:id`) e Transformers (`DELETE /api/local-ai/transformers/:id`).
- **Telemetria de memória e aceleradores**: `server/memory-telemetry.mjs`, `server/diffusers_runtime_manager.py`, `server/python/diffusers_worker.py` e `server/python/transformers_llm_worker.py` suportam NVIDIA CUDA, AMD ROCm (`rocm-smi`), Intel XPU (`xpu-smi` / `torch.xpu`), Windows DirectML (`torch_directml` / CIM), Apple MPS e índices explícitos multi-GPU (`cuda:0`, `cuda:1`, `rocm:0`, `xpu:0`), retornando `unavailable` sem simular métricas quando drivers/bibliotecas não estão disponíveis. `resourceManager.snapshot()` separa `reserved` (estimado), `measured` (medido) e `reconciliation` (desvio entre estimado e medido).
- **Critério rigoroso de aprovação e evidências (`GET /api/local-ai/certification`)**: uma suíte com `passed === 0` (todas as tarefas ignoradas/`skipped`) **não é aprovada** (`ok: false`). `server/certification-matrix.mjs` diferencia `declared`, `contract-tested` e `hardware-certified` somente a partir de relatórios reais validados em disco (`data/local-ai/outputs/validation-reports/` e `artifacts/`), mantendo os 21 adaptadores nativos `pending-real-gpu` explicitamente pendentes de GPU física.
- **Runners de homologação e benchmark (`.github/workflows/real-inference.yml`)**:
  - `npm run test:real-video` (`scripts/test-real-video-models.mjs`): percorre as 25 entradas da matriz, classifica separadamente `failures`, `incompatibilities` e `missingHardware`, e exige `minPassed >= 1` (configurável via `MULTIAI_MIN_PASSED_TESTS` / `MULTIAI_REQUIRED_VIDEO_FAMILIES`).
  - `npm run test:integrated-production` (`scripts/test-integrated-production.mjs`): fluxo integrado de 7 etapas com validação independente `ffprobe` no arquivo gerado/recuperado, verificação de persistência real no snapshot do projeto e reprovação automática se houver reservas vazadas ou workers Python órfãos.
  - `npm run test:real-concurrency` (`scripts/test-real-concurrency-stress.mjs`): estresse de fila sob pressão, backpressure, cancelamento via `AbortController`, timeouts, falha simulada/recuperação de GPU e verificação de zero processos órfãos.
  - `npm run test:real-multi-gpu` (`scripts/test-real-multi-gpu.mjs`): isolamento de dispositivos (`cuda:0`/`cuda:1`), execução paralela simultânea e failover entre GPUs.
  - `npm run benchmark:runtimes` (`scripts/benchmark-runtimes.mjs`): benchmark comparativo com `loadMs`, `inferMs`, `unloadMs`, delta de RAM, pico de VRAM, throughput (`framesPerSecond` / `tokensPerSecond`), resolução, FPS e verificação de saída.
  - `npm run test:real-multimodal` (`scripts/test-real-gguf-multimodal.mjs`): inclui `runGgufMultiInstanceStress` para instâncias simultâneas por tarefa e recuperação após falha inesperada do `llama-server`.
- **Limitação do ambiente de CI/container**: testes determinísticos e verificações de contrato passam sem GPU; a comprovação real dos 21 adaptadores `pending-real-gpu`, ROCm, XPU, DirectML, Apple MPS e multi-GPU exige runners `self-hosted` com o respectivo acelerador físico e checkpoints locais instalados.


