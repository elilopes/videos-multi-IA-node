# Diffusers runtime

O runtime Diffusers do MultiAI Film Studio possui adaptadores explicitamente registrados para CogVideoX 2B, CogVideoX 5B, CogVideoX 1.5 5B e Stable Video Diffusion. Não tenta carregar qualquer arquitetura arbitrária por uma classe genérica: cada família usa sua classe oficial de pipeline, evitando inferência incorreta de componentes.

## Instalação

Em Configurações de IA, selecione o modelo e o runtime Diffusers e execute **Instalar / atualizar ambiente Python**. O ambiente gerenciado fixa Python/PyTorch/Diffusers/Transformers/Accelerate/PEFT/bitsandbytes. Depois baixe os pesos para `modelos/<modelId>/`, registre a revisão e valide pipeline, dependências e pesos. Os pesos são carregados com `local_files_only=True`; inferência não baixa silenciosamente componentes externos.

## Memória e precisão

Na criação de vídeo offline, as opções Diffusers são enviadas pelo backend Node:
- `offload=none`: mantém os componentes na GPU (maior VRAM).
- `offload=model`: `enable_model_cpu_offload()`.
- `offload=sequential`: `enable_sequential_cpu_offload()`, menor VRAM e normalmente maior latência.
- `dtype=float16|bfloat16|float32`: BF16 é recusado quando a GPU não oferece suporte.

## Quantização

- INT8 e INT4 usam `bitsandbytes` e `BitsAndBytesConfig` no transformer CogVideoX.
- Stable Video Diffusion não anuncia quantização INT4/INT8 neste adaptador, porque sua UNet não foi homologada com essa configuração.
- FP8 genérico é recusado. FP8 requer checkpoint, arquitetura, kernels e caminho de carregamento explicitamente compatíveis; converter qualquer pipeline automaticamente seria inseguro.

Quantização requer CUDA e pode depender de versão de driver, arquitetura de GPU e build de bitsandbytes. A validação de dependências não substitui teste de inferência na GPU alvo.

## LoRA

Importe arquivos LoRA pelo formulário de geração (até 128 MiB) ou copie-os manualmente para:

```
modelos/<modelId>/loras/
```

A interface de geração permite importar e selecionar um arquivo `.safetensors` ou `.bin` e peso de 0 a 2. O backend resolve somente o nome do arquivo dentro desse diretório, rejeita caminhos e traversal, carrega o adapter pelo PEFT/Diffusers e aplica `set_adapters`. Até oito adapters podem ser enviados pela API. LoRAs de SD/UNet não são automaticamente compatíveis com CogVideoX; use LoRAs treinadas para o transformer e a versão do modelo selecionado.

## Limites explícitos

O suporte Diffusers não é universal: modelos que usam APIs próprias, pipelines modulares, código oficial externo ou componentes não suportados continuam nos runtimes nativos/ComfyUI. CogVideoX e SVD são as famílias Diffusers homologadas no registro atual. O preflight informa a disponibilidade de LoRA, offloading, PEFT e bitsandbytes. Uma geração de teste real com ffprobe continua sendo necessária para homologar o hardware.
