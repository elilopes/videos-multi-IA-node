# Adaptadores de pipelines nativos locais

O runtime nativo é um contrato de plugin para executar o pipeline oficial de cada família independente de runtimes externos de workflow. Um modelo só será considerado pronto quando o adaptador específico estiver instalado, os pesos forem encontrados e a validação do ambiente passar.

## Estrutura

Crie um diretório por ID registrado em `server/local-video-runtime.mjs`:

```
server/local-pipelines/<model-id>/
  pipeline.py
  requirements.txt
```

- `requirements.txt`: versões fixas e compatíveis com a implementação oficial. Não use intervalos flutuantes em produção.
- `pipeline.py`: deve expor `generate(payload: dict)`. O payload inclui `modelId`, `runtime`, `prompt`, `durationSeconds`, `sourceImage`, `referenceImages`, resolução, proporção e `outputPath`.
- O adaptador deve gravar um MP4 em `payload["outputPath"]`; se falhar, lance uma exceção com mensagem acionável.
- Não baixe ou execute código arbitrário fornecido pelo usuário. Os adaptadores devem ser código versionado e revisado no repositório.
- Pesos devem ficar em `modelos/<model-id>/`. Opcionalmente, inclua `multiai-model.json` com `{"revision":"<commit-ou-tag>","files":[{"path":"weights.safetensors","sha256":"<sha256>"}]}`. O backend valida os hashes declarados.

O instalador cria um ambiente Diffusers compartilhado e um ambiente nativo isolado por modelo em `data/local-ai/venvs/native-<model-id>`, grava `multiai-runtime-lock.json` com versões resolvidas e SHA do código oficial e executa `pip check`.

## Adaptadores oficiais integrados

O runtime nativo agora possui adaptadores individuais que chamam os entrypoints oficiais publicados pelos mantenedores:

| IDs do catálogo | Código oficial | Execução implementada |
|---|---|---|
| `wan21`, `wan21-14b` | [Wan2.1](https://github.com/Wan-Video/Wan2.1) | T2V 1.3B e T2V/I2V 14B conforme o checkpoint |
| `wan22`, `wan22-14b` | [Wan2.2](https://github.com/Wan-Video/Wan2.2) | TI2V 5B e T2V/I2V A14B |
| `mochi` | [Mochi 1](https://github.com/genmoai/mochi) | T2V pela CLI oficial, ambiente `uv sync --locked` e CPU offload |
| `ltx096`, `ltx098` | [LTX-Video](https://github.com/Lightricks/LTX-Video) | T2V/I2V legacy 0.9.6 e 0.9.8 pelo `inference.py` oficial |
| `ltx2` | [LTX-2.5](https://github.com/Lightricks/LTX-2) | T2V/I2V audiovisual pelo DistilledPipeline e checkpoints split oficiais |
| `hunyuan13` | [HunyuanVideo 13B](https://github.com/Tencent-Hunyuan/HunyuanVideo) | T2V com `sample_video.py` oficial e CPU offload |
| `hunyuan15` | [HunyuanVideo-1.5](https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5) | T2V/I2V com código oficial |
| `skyv2` | [SkyReels-V2](https://github.com/SkyworkAI/SkyReels-V2) | T2V/I2V pelo `generate_video.py` oficial |
| `skyv3` | [SkyReels-V3](https://github.com/SkyworkAI/SkyReels-V3) | Reference-to-Video (exige imagem de referência) |

Cada família usa seu próprio ambiente Python (`data/local-ai/venvs/native-<model-id>`) e checkout oficial (`data/local-ai/sources/<model-id>`). Mochi usa o `uv.lock` oficial e requer Python 3.11 ou superior. LTX-Video 0.9.6/0.9.8 instala o extra oficial `.[inference]` e ajusta apenas os caminhos dos checkpoints na configuração YAML oficial. O LTX-2.5 instala os pacotes `ltx-core` e `ltx-pipelines` do workspace oficial e exige os cinco componentes split usados pelo adaptador. O instalador registra o commit Git efetivamente instalado e um `pip freeze` completo em `multiai-runtime-lock.json`. Dependências de atenção opcionais que exigem compilação CUDA (por exemplo FlashAttention) não são forçadas durante a instalação automática.

## Limites atuais

Os adaptadores executam o código oficial como subprocesso e não substituem nem reimplementam os modelos. Os pesos devem estar em `modelos/<model-id>/`, corresponder à variante selecionada e ter revisão/checksums registrados. O adaptador SkyReels-V3 atual cobre somente Reference-to-Video; Talking Avatar requer áudio e ainda não está integrado. HunyuanVideo 13B e 1.5 exigem Linux oficial; no Windows, use o backend em WSL2/Linux.

SkyReels V1/A1/A2, Pyramid-Flow e Open-Sora continuam sem adaptador nativo próprio neste runtime. Pyramid-Flow ainda exige o stack legado Python 3.8.10/PyTorch 2.1.2, fora da matriz de ambientes gerenciados; Open-Sora requer um fluxo distribuído/configuração de inferência que ainda não foi validado como adaptador local individual. SkyReels V1/A1/A2 têm contratos de tarefa distintos dos adaptadores V2/V3. Esses modelos permanecem indisponíveis até que seus adaptadores nativos específicos sejam implementados e validados; não há fallback para runtimes externos. CogVideoX 2B, 5B e 1.5 5B usam Diffusers para T2V; os modelos 5B e 1.5 5B também usam CogVideoXImageToVideoPipeline para I2V quando o usuário baixa a variante I2V correspondente. Stable Video Diffusion usa StableVideoDiffusionPipeline e exige imagem inicial.

A instalação de dependências oficiais pode exigir bastante espaço e tempo. O checkout usa a branch oficial indicada pelo repositório e registra o SHA resolvido no momento da instalação; não há garantia de que todas as combinações de GPU/driver/plataforma funcionem. O CI valida sintaxe, contratos e build, mas não baixa checkpoints nem executa inferência real em GPU.


## Validação executável

No painel de cada modelo, a ação **Validar instalação, CLI oficial, pesos e CUDA** executa o CLI oficial com `--help` dentro do ambiente isolado, verifica imports/dependências com `pip check`, confirma os hashes dos pesos e exige uma operação CUDA funcional para os pipelines nativos que dependem de NVIDIA. Esse preflight não carrega todos os pesos na VRAM.

A ação **Executar geração real de teste** inicia uma inferência curta com perfil de validação quando o CLI expõe parâmetros de passos reduzidos. O resultado é verificado com `ffprobe`, que deve encontrar stream de vídeo, codec, dimensões e duração válida. Instale FFmpeg completo (incluindo `ffprobe`) no PATH do backend. SkyReels-V3 e Stable Video Diffusion precisam de imagem de referência; os demais adaptadores só aceitam imagem no teste quando o registro declara suporte I2V. O teste é manual e pode consumir bastante memória e tempo. O CI verifica sintaxe e validação de MP4 com um clipe pequeno, mas não executa os modelos nem baixa pesos de vários GB.


## Adaptadores nativos adicionados

Os seguintes adaptadores chamam diretamente os pipelines oficiais, sem depender de runtimes externos de workflow:

- `skyv1`: `video_generate.py`, T2V/I2V; escolha a variante T2V/I2V e forneça imagem quando I2V.
- `skya1`: `inference.py`, animação de retrato; exige imagem + vídeo ou áudio de condução. Usa assets FLAME/MediaPipe/SMIRK e baixa DiffPoseTalk para a tarefa audio-driven.
- `skya`: composição A2 oficial com três imagens de referência (pessoa/elemento, objeto e cenário).
- `onlyflow`: video-to-video oficial condicionado por fluxo óptico; baixa Stable Diffusion 1.5, IP-Adapter SD15, AnimateDiff e pesos RAFT, além do checkpoint OnlyFlow.
- `ltx23`: `ltx_pipelines.distilled` do repositório LTX-2, checkpoint distilled 1.1, spatial upscaler e Gemma 3 12B.
- `minimax-h3`: Diffusers ModularPipeline oficial, tarefas FL2VA e Ref2VA; gera vídeo e áudio sincronizados. Ref2VA aceita de 1 a 9 imagens neste formulário.
- `pyramid` / `pyramid-mini`: `PyramidDiTForVideoGeneration`; o ambiente isolado usa Python 3.8.10 e PyTorch 2.1.2.
- `opensora`: script oficial Open-Sora 2.0 via `torchrun`, Linux e checkpoint oficial.

OnlyFlow está integrado como video-to-video especializado; não é T2V/I2V autônomo. SkyReels-A1 cobre os modos video-driven e audio-driven com entradas específicas.
