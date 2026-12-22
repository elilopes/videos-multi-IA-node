# Edição automática de vídeo com IA

O editor de timeline oferece **Melhorar imagem automaticamente com IA** como função separada dos ajustes manuais e da super-resolução.

## O que faz

O recurso aplica restauração visual generativa por IA para corrigir, quando necessário:

- exposição e brilho;
- contraste e recuperação de sombras/realces;
- balanço de branco, tonalidade e fidelidade de cor;
- iluminação;
- nitidez natural e clareza de bordas;
- saturação;
- textura fina, detalhes e definição perceptiva.

A IA recebe cada frame original como condição visual, interpreta o conteúdo por meio do encoder VAE e reconstrói a imagem usando um checkpoint de difusão image-to-image. O prompt de restauração orienta a preservar cena, pessoas, identidade, anatomia, figurino, fundo, enquadramento e objetos existentes.

**Não é um conjunto de filtros:** o processamento de imagem é feito pela inferência do modelo de difusão (CheckpointLoaderSimple, VAEEncode, KSampler e VAEDecode). FFmpeg é usado somente para extrair e recompor os frames e preservar/remuxar o áudio. A resolução de saída é mantida; não é upscaling.

## Requisitos

- ComfyUI acessível em `http://127.0.0.1:8188` (ou `MULTIAI_COMFYUI_URL`).
- Checkpoint de difusão compatível instalado em `ComfyUI/models/checkpoints` e visível em `GET /models/checkpoints`.
- Nós padrão do ComfyUI: `LoadImage`, `CheckpointLoaderSimple`, `CLIPTextEncode`, `VAEEncode`, `KSampler`, `VAEDecode` e `SaveImage`.
- FFmpeg e FFprobe disponíveis no backend.

## Intensidade

- **Suave:** denoise 0,16, para preservar mais do original.
- **Equilibrada:** denoise 0,23, padrão recomendado.
- **Intensa:** denoise 0,30, com maior liberdade de reconstrução e maior risco de alterar detalhes.

O mesmo seed e a mesma instrução de restauração são usados em todos os frames para reduzir variações temporais. Ainda assim, modelos generativos podem introduzir pequenas mudanças ou flicker. Revise o resultado antes de publicar.

## Pipeline

1. O usuário seleciona um clipe na timeline e um checkpoint.
2. O backend extrai os frames sem filtros de imagem.
3. Cada frame é enviado ao ComfyUI e processado por inferência image-to-image.
4. O backend recompõe o vídeo na resolução original e remuxa o áudio original.
5. O resultado é salvo como novo ativo e substitui somente a referência do clipe selecionado. O arquivo original permanece na biblioteca.

Por segurança operacional, cada operação aceita vídeos de até 3 minutos e processa até 5.400 frames sequencialmente. O tempo depende da resolução, checkpoint e GPU/VRAM.

## API

- `GET /api/video-ai-enhancement/status` — disponibilidade do ComfyUI e checkpoints de difusão.
- `POST /api/video-ai-enhancement/run` com `{ projectId, objectId, model, strength }` — executa a restauração visual por IA e salva o novo MP4 no armazenamento do projeto.

Este recurso não substitui a edição manual: o usuário pode continuar ajustando brilho, contraste, saturação e demais parâmetros no editor. Também não é o recurso de super-resolução neural, que permanece separado.
