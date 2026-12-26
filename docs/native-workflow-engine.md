# Native MultiAI workflow engine

The workflow format is `multiai.workflow@1`. Execution is performed by the MultiAI Node.js graph engine and native adapters. The former external workflow runtime, installer, process manager, API proxy and custom-node directory are retired. The external JSON importer remains only as an import/migration boundary; imported nodes without an implemented adapter stay non-executable.

## Graph contract

- A workflow contains nodes, directed edges, named outputs, a project ID and a stable workflow ID.
- Node adapters implement `execute({ node, inputs, context, signal })`.
- Validation checks identifiers, duplicate edges, cycles, registered executors, required typed inputs, declared ports and source-to-destination type compatibility.
- The engine executes dependency order and passes an AbortSignal through adapters.
- Workflow definitions are persisted by the native workflow service. It does not own a second queue or job history.
- The video orchestrator owns the only user-facing queue and history for online providers, native local pipelines, Diffusers and editor-authored graphs.
- Cancellation aborts queued/running local work and propagates to the Python subprocess. Remote cancellation remains provider-dependent.

## Native operators

The node library includes core data nodes, Diffusers checkpoint loading, chained LoRA application, VAE loading, ControlNet loading, text conditioning, image loading, samplers and video generation.

- Checkpoints can be local Diffusers directories containing `model_index.json` or supported single-file weights (`.safetensors`, `.ckpt`, `.pt`, `.pth`).
- LoRA nodes accumulate adapters and weights; registered model adapters load LoRAs from the model's `loras/` directory. Generic pipelines use Diffusers' LoRA loading API.
- VAE and ControlNet loaders accept local Diffusers directories or supported single-file weights.
- ControlNet requires a connected control image and a pipeline whose call signature accepts `control_image`. Unsupported pipelines fail with a diagnostic instead of silently ignoring conditioning.
- Sampler choices map to Diffusers scheduler classes; unsupported schedulers fail explicitly.
- Generated MP4 output is published to project object storage and synchronized to the project asset library.

## Python, PyTorch and Diffusers

`createPythonRuntimeManager()` is the single Node-side environment manager. It probes existing interpreters and validates Python 3.10–3.12 plus compatible PyTorch, Diffusers, Transformers, Accelerate, Safetensors, TorchVision and PEFT versions before reuse. It reuses a compatible existing environment by default; with `MULTIAI_PYTHON_PREFERENCE=isolated`, it reuses a compatible managed venv or creates one if needed.

When provisioned, the manager uses the shared cache configured by `MULTIAI_MODEL_CACHE_PATH` (default `data/cache/diffusers`) for Hugging Face weights, Transformers, Torch and pip wheels. `MULTIAI_TORCH_INDEX_URL` can select a platform-specific PyTorch wheel index. `MULTIAI_AUTO_PROVISION_PYTHON=false` disables provisioning; Python itself is not downloaded or bootstrapped. If no interpreter exists, the manager reports `PYTHON_NOT_FOUND`.

The central `server/python/diffusers_worker.py` is the only Diffusers inference worker. It delegates registered CogVideoX/SVD model loading, placement, LoRA, quantization and offload to `DiffusersRuntimeManager`; other compatible local pipelines use the generic Diffusers loader. The old Diffusers generation command was removed from `local_runtime_worker.py`, which remains only for non-Diffusers native adapters and diagnostics.

CUDA and Apple MPS are detected and supported by the shared worker. CPU remains available when supported by the selected pipeline. INT4/INT8 bitsandbytes quantization is CUDA-only and requires the optional bitsandbytes package; set `MULTIAI_INSTALL_BITSANDBYTES=true` during provisioning on supported Linux systems if desired. CPU offload is also CUDA-specific. Android/iOS do not receive desktop Python/PyTorch installs; local execution is capability-gated and online providers remain available.

## Shared scheduler and APIs

- `GET /api/workflows/native/nodes`: node catalog including typed ports.
- `GET /api/workflows/native/capabilities`: graph and adapter capabilities.
- `GET|POST /api/workflows/native`: project workflow definitions.
- `POST /api/workflows/native/:id/execute`: submit the graph to the video orchestrator.
- `GET /api/workflows/native/jobs`: filtered view of the central orchestrator history for local graph/Diffusers jobs.
- `POST /api/workflows/native/jobs/:id/cancel`: cancel through the central orchestrator.
- `GET /api/video-orchestrator/jobs`: unified online/local generation history.

The editor now uses a graph canvas with movable nodes, pan, zoom and click-to-connect typed ports. The inspector remains available for detailed node configuration; import, export and project persistence remain separate from execution.

## Validation boundaries

The standard CI matrix builds/tests Linux, Windows and macOS code paths, validates the graph and native operators, and checks Python worker syntax. It does not download multi-gigabyte model weights or claim real GPU inference. The manual `Real Diffusers Inference` workflow provides optional CUDA (Linux/Windows) and MPS (macOS) inference jobs on configured self-hosted runners with local model weights and FFmpeg/ffprobe installed.


### Condicionamento ControlNet para vídeo

Para CogVideoX, o adaptador de condicionamento usa o pipeline oficial CogVideoXFunControlPipeline, que recebe control_video (sequência de quadros), e não o contrato de imagem control_image do ControlNet de imagem. No editor, conecte um nó model.controlnet.load apontando para um checkpoint completo CogVideoX-Fun e um nó video.control.load apontando para o vídeo de pose/estrutura. O worker escolhe o pipeline controlado no mesmo gerenciador Diffusers e decodifica o vídeo de controle antes da inferência. A combinação com image-to-video é rejeitada porque esse adaptador declara somente text-to-video.


## Execução avançada e pós-produção nativa

A engine agenda nós DAG independentes em paralelo, com limite configurável por execução
(`maxConcurrency`, padrão 4 e máximo 32). Nós que declaram o mesmo
`concurrencyGroup` compartilham um lock; os adaptadores de geração e sampling local
usam o grupo `gpu` para impedir concorrência não controlada na GPU, enquanto operações
CPU e preparação de timeline podem avançar em paralelo.

Contratos podem declarar `schema` por entrada ou `inputSchemas` por nó. A validação
suporta objetos aninhados, propriedades obrigatórias, arrays tipados, enums, limites
numéricos, múltiplos, comprimentos, padrões e política de propriedades adicionais.
Os mesmos contratos estruturais são revalidados em runtime após a resolução das conexões.

Adaptadores de geração podem declarar `validateInputs({ node, inputs, context, phase })`
para rejeitar configurações específicas de arquitetura antes da inferência e novamente
em runtime. Os adaptadores nativos validam alinhamento espacial, cadência temporal,
frames, FPS, steps, guidance e requisitos de imagem quando aplicáveis.

A política de recuperação é por nó: `retry: { attempts, delayMs }` aplica retentativas
limitadas com backoff; `onError: "continue"` exige um objeto `fallback` que cumpra
todas as portas e tipos de saída declarados. Estados `running`, `retrying`,
`succeeded`, `failed` e `recovered` incluem tentativa e duração para telemetria.

### Operadores de vídeo e pós-produção

- `video.clip.source` cria um clipe com referência de mídia, trim, duração e transição.
- `video.trim` ajusta início/fim sem perder a origem do ativo.
- `video.color.grade`, `video.stabilize` e `video.enhance` configuram filtros por clipe.
- `video.overlay` anexa texto, imagem ou máscaras temporizadas ao clipe.
- `video.audio.track` configura trilha, ganho e fades.
- `video.render` envia clipes, trilhas e efeitos para o serviço FFmpeg compartilhado,
  valida o MP4 e persiste o resultado no armazenamento do projeto.

Os operadores são publicados no catálogo do editor visual e executados pelo mesmo
orquestrador/histórico dos demais jobs. Nenhum runtime externo de workflow é inicializado.


## Condicionamento avançado, frames, máscaras e compatibilidade

### Condicionamento
- `conditioning.combine` combina prompt positivo/negativo, prefixo, sufixo e segmentos ponderados.
- `conditioning.weighted` produz segmentos com pesos individuais (0–2). O worker chama `encode_prompt` do pipeline e combina embeddings; se a classe não expõe essa API, o job falha explicitamente em vez de simular ponderação no texto.
- `conditioning.bundle` agrupa texto, imagem de referência, vídeo de controle, máscara e intensidade de controle para conectar ao gerador.
- Imagem + vídeo de controle não são combinados indiscriminadamente: cada adaptador rejeita combinações que seu contrato não declara.

### Frames e máscaras
- `frame.extract` extrai uma sequência de frames de um vídeo, com início, fim e stride.
- `frame.select` seleciona índices da sequência.
- `frame.transform` aplica rotação, espelhamento, recorte e redimensionamento usando Pillow.
- `frame.sequence.render` codifica os frames processados em MP4.
- `mask.load` carrega máscara raster; `mask.combine` realiza união, interseção, subtração, XOR, inversão, threshold e feather.
- Wan VACE recebe máscaras por frame redimensionadas para o vídeo de controle. A inversão exige uma única máscara. Máscaras não são encaminhadas a arquiteturas sem contrato explícito.

### Transformação, composição e pós-processamento
- `video.transform` aplica rotação de 90°/180°/270°, espelhamento e crop percentual.
- `video.frame.rate` seleciona descarte, blend ou interpolação por movimento.
- `video.composite` compõe camadas de imagem com posição e intervalo temporal.
- `video.postprocess` configura estabilização, denoise/sharpen, brilho, contraste, saturação e presets de cor.
- O FFmpeg aplica essas operações por clipe durante o render, antes da concatenação/transição e validação do MP4.

### LoRA, VAE e schedulers
O registro de pipelines declara família de arquitetura, classe VAE e schedulers permitidos. A seleção de scheduler é validada antes da inferência e novamente no worker; por exemplo, Wan/Hunyuan/LTX usam FlowMatch Euler, CogVideoX usa CogVideoX DDIM e SVD usa Euler. AnimateDiff possui uma lista própria.

LoRAs e VAEs são verificados contra metadados sidecar/config quando disponíveis: `modelId`, `base_model_name_or_path`, `compatible_models`, `architecture` e `_class_name`. Um metadado que declara outra família/classe é rejeitado. Quando o arquivo não contém metadados suficientes, o estado é registrado como `runtime-validation`: o Diffusers ainda precisa aceitar a API e carregar os pesos, mas não é possível provar compatibilidade universal de um checkpoint arbitrário apenas pelo nome do arquivo. O resultado do worker inclui o relatório de compatibilidade.

A compatibilidade LoRA/VAE é específica ao adaptador registrado; a engine não converte pesos incompatíveis nem promete que um LoRA treinado para uma variante funcione em todas as variantes da mesma família.


## Operadores nativos adicionais

O catálogo inclui adaptadores complementares para composição e validação de pipelines:

- model.vae.apply valida o VAE contra o modelo Diffusers real antes de anexá-lo ao descritor do pipeline.
- model.controlnet.apply e model.motion_adapter.apply conectam componentes carregados ao pipeline sem converter vídeo de controle em pesos ControlNet.
- model.lora.remove remove uma LoRA específica da pilha sem descartar os demais adaptadores.
- conditioning.image, conditioning.video, conditioning.mask e conditioning.merge estruturam condicionamentos multimodais.
- sampling.scheduler.validate valida o scheduler pela família arquitetural antes da inferência.
- frame.reverse e frame.range permitem reorganizar e recortar sequências sem reprocessar os arquivos.
- mask.invert, mask.threshold e mask.feather usam o worker Python/Pillow para produzir máscaras reais.
- image.inspect, image.transform e image.composite usam Pillow para inspecionar dimensões, transformar e compor imagens. Os resultados são gravados em native-workflow-results, sem download automático.

As operações de imagem e máscara validam os caminhos no worker e limitam a entrada à biblioteca de modelos e ao diretório de resultados MultiAI. A validação do scheduler é uma pré-validação; o runtime Diffusers ainda verifica a classe concreta e a configuração do scheduler ao carregar o pipeline.

Esses adaptadores ampliam a biblioteca, mas não prometem compatibilidade de pesos arbitrários: VAE, LoRA, ControlNet e motion adapters continuam sujeitos à validação de arquitetura e às capacidades efetivamente expostas pelo pipeline instalado.


## Registro atual de operadores e validação de componentes

O catálogo nativo contém 52 operadores distribuídos em 9 adaptadores de arquitetura Diffusers:

- Modelos registrados: `cog2`, `cog5`, `cog15`, `svd`, `wan`, `wan-vace`, `hunyuan`, `ltx` e `animatediff-controlnet`.
- Componentes: carregamento de pipeline, LoRA, VAE, ControlNet, Motion Adapter, anexação/remoção de componentes e validação de scheduler.
- Compatibilidade: configurações Diffusers, PEFT adapter config, sidecars JSON e metadados internos de SafeTensors são lidos quando disponíveis. Declarações explícitas de modelos compatíveis são respeitadas; famílias coincidentes sem declaração específica permanecem classificadas como `family-only` até que o carregamento real dos pesos termine.
- O relatório do worker diferencia validação por metadados, compatibilidade apenas por família e validação em runtime. Um carregamento bem-sucedido promove os dois últimos estados a `runtime-validated`; uma incompatibilidade declarada ou uma classe de componente incorreta interrompe o job.
- LoRAs são limitadas a oito por pipeline, têm pesos entre 0 e 2 e exigem as APIs de adaptadores da classe Diffusers carregada. VAE, ControlNet e Motion Adapter são validados contra as classes declaradas pelo adaptador.
- Checkpoints de arquivo único só são aceitos por adaptadores cuja classe de pipeline exponha `from_single_file`; os demais exigem diretório Diffusers com `model_index.json`.

A validação de metadados não substitui a leitura dos pesos. O teste definitivo é o carregamento pelo Diffusers e a execução no hardware/versão selecionados; não existe garantia de compatibilidade universal para arquivos sem metadados ou pesos de variantes diferentes.
