# Diffusers Runtime Manager

O MultiAI Film Studio possui um **Diffusers Runtime Manager central**, independente dos adaptadores. O gerenciador compartilhado fica em `server/diffusers_runtime_manager.py`; o worker de execução delega a ele carregamento, validação de classe/versão, placement, quantização, LoRAs, telemetria e descarregamento. Os adaptadores Node/Python continuam declarando capacidades e particularidades de cada modelo.

## Arquitetura e registro de pipelines

O registro central declara, por modelo:
- caminho completo da classe de pipeline e intervalo compatível de versões Diffusers;
- classes alternativas por tarefa, como I2V;
- tarefas aceitas (T2V/I2V);
- componentes que podem ser quantizados e classe especializada de carregamento;
- suporte declarado a LoRA.

Atualmente, o registro inclui CogVideoX 2B, 5B, 1.5 5B e Stable Video Diffusion. O carregador usa `from_pretrained(..., local_files_only=True)` para checkpoints locais. Novas famílias devem adicionar um registro explícito e validar classe, versão, componentes, tarefas e checkpoint; não há fallback para uma classe arbitrária que possa carregar pesos incorretamente.

## Ciclo de vida

O manager centraliza:
- criação e carregamento do pipeline;
- seleção de dispositivo `auto|cpu|cuda`;
- `enable_model_cpu_offload()` e `enable_sequential_cpu_offload()`;
- carregamento e combinação de até oito adapters LoRA, com peso individual;
- desativação de LoRAs e atualização de pesos pela API do pipeline;
- liberação de hooks, coleta de lixo, sincronização CUDA, `empty_cache()` e `ipc_collect()` ao descarregar.

O manager é criado por execução de geração no worker. Portanto, não mantém um pipeline residente entre jobs: descarrega o pipeline no bloco `finally`, inclusive quando a inferência falha.

## Memória e quantização

- Precisões: FP16, BF16 (com verificação da GPU) e FP32.
- INT8 e INT4: bitsandbytes/Transformers, somente em componentes explicitamente registrados. No momento, o transformer CogVideoX.
- FP8: permanece desabilitado até haver backend, checkpoint, componente e combinação de hardware efetivamente homologados. A mera presença de torchao/Quanto não habilita FP8 automaticamente.
- CPU/GPU: CPU pode ser selecionada quando o pipeline/precisão permitir; CUDA explícita falha se o PyTorch não detectar GPU.
- Offloading: usa as APIs oficiais do pipeline; combinações não compatíveis são rejeitadas antes da inferência.

A estimativa de VRAM combina tamanho dos pesos locais, precisão/quantização e um termo heurístico de ativações. É uma aproximação, não uma garantia de memória. A interface compara o pico estimado com a VRAM livre reportada pelo PyTorch e bloqueia a execução sem offload quando a estimativa já excede a memória livre. O diagnóstico também apresenta RAM disponível, VRAM total/livre, alocada/reservada e presença de CUDA, PEFT, bitsandbytes, Quanto e TorchAO.

## LoRA

Importe arquivos LoRA pelo formulário ou coloque-os em `modelos/<modelId>/loras/`. A API lista nome, tamanho e SHA-256; o upload aceita `.safetensors` e `.bin` de até 128 MiB. A interface permite selecionar múltiplos adapters e controlar cada peso (0–2). O gerenciador valida nome/caminho, limite, suporte da classe e metadados opcionais de compatibilidade no arquivo lateral `<arquivo>.safetensors.json` (campo `modelId`). A validação definitiva da arquitetura/checkpoint ocorre no carregamento do adapter pelo Diffusers/PEFT; adapters incompatíveis geram erro, não são silenciosamente ignorados.

## Configuração por projeto e diagnóstico

- `GET /api/local-ai/diffusers/manager?modelId=...`: diagnóstico de versões, recursos e memória, com estimativa de VRAM.
- `GET /api/local-ai/diffusers/config?projectId=...&modelId=...`: lê a configuração persistida.
- `PUT /api/local-ai/diffusers/config`: salva dispositivo, offload, precisão, quantização e lista de LoRAs no backend, separada por projeto e modelo.

A tela de geração carrega a configuração do projeto, permite salvá-la e executa preflight de compatibilidade e memória antes de enviar o job.

## Instalação e limites

Em Configurações de IA, instale o ambiente Diffusers e baixe os pesos para `modelos/<modelId>/`. O ambiente inclui PyTorch, Diffusers, Transformers, Accelerate, PEFT, bitsandbytes e psutil. A instalação não baixa silenciosamente os checkpoints de inferência.

O suporte atual não é universal: arquiteturas com APIs próprias, pipelines modulares, código oficial externo ou componentes não registrados continuam nos runtimes nativos/ComfyUI. O preflight não substitui uma geração de teste real em cada GPU/driver/combinação de checkpoint, quantização e LoRA.
