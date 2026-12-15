# Matriz de runtimes offline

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
| HunyuanVideo 13B / 1.5 | Pipeline oficial nativo | T2V; HunyuanVideo 1.5 também I2V |
| Mochi 1 | Pipeline oficial nativo | T2V |
| SkyReels-V2 | Pipeline oficial nativo | T2V/I2V |
| SkyReels-V3 | Pipeline oficial nativo | Reference-to-Video com imagem de referência |

## Modelos que ainda dependem do ComfyUI

Os seguintes IDs permanecem declarados apenas para ComfyUI e não devem aparecer como geração nativa independente: SkyReels-V1, SkyReels-A1, SkyReels-A2, LTX-2.3, MiniMax H3, OnlyFlow, Pyramid-Flow SD3/miniFLUX e Open-Sora. Não foi criado um adaptador genérico que apenas simule suporte: cada família exige contrato de inferência, dependências, variantes e pré-requisitos próprios.

Limitações conhecidas:
- Pyramid-Flow oficial requer Python 3.8.10 e PyTorch 2.1.2; a matriz de ambientes gerenciados atual é Python 3.10–3.12.
- SkyReels-A1 exige assets adicionais (FLAME, MediaPipe, SMIRK e, para áudio, DiffPoseTalk/FILM) e seus scripts usam configuração própria.
- SkyReels-A2 é um pipeline de composição/controle baseado em Wan e seu repositório oficial ainda não declara suporte Diffusers.
- Open-Sora requer stack de execução e configuração distribuída específica.
- MiniMax H3 e OnlyFlow têm requisitos de tarefa próprios; não são adaptados incorretamente como T2V genérico.

## Instalação e validação

1. Abra Modelos Offline e selecione o modelo e a variante correta (T2V/I2V quando disponível).
2. Baixe os pesos pelo repositório oficial. O instalador registra o commit imutável e SHA-256 dos arquivos baixados.
3. Instale o runtime independente correspondente.
4. Execute a validação de ambiente, dependências e pesos.
5. Para CogVideoX e Stable Video Diffusion, execute o teste real de geração com uma imagem de referência quando estiver testando I2V.
6. O teste real valida o arquivo produzido com ffprobe; CI não baixa checkpoints nem simula uma inferência GPU real.

A compatibilidade final depende de driver, CUDA, VRAM, versão de PyTorch, licença/acesso do repositório e variante dos pesos. A lista de modelos disponíveis no catálogo não implica que todos tenham execução nativa independente.
