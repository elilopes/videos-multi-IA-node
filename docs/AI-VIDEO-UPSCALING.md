# Super-resolução neural de vídeo

O editor de timeline oferece **Aplicar upscaling com IA ao clipe selecionado**. O recurso usa inferência de um modelo neural de super-resolução pelo ComfyUI; não usa `scale`, `unsharp`, filtros CSS, interpolação ou ajuste de contraste como substitutos do modelo.

## Requisitos

- ComfyUI em `http://127.0.0.1:8188` (ou URL definida por `MULTIAI_COMFYUI_URL` no backend).
- Modelo de super-resolução instalado em `ComfyUI/models/upscale_models` e visível em `GET /models/upscale_models`.
- Nós padrão do ComfyUI: `LoadImage`, `UpscaleModelLoader`, `ImageUpscaleWithModel` e `SaveImage`.
- FFmpeg e FFprobe disponíveis no backend.

## Pipeline

1. O backend extrai os frames originais sem aplicar filtros de nitidez.
2. Cada frame é enviado ao ComfyUI.
3. `UpscaleModelLoader` carrega o checkpoint selecionado e `ImageUpscaleWithModel` executa a super-resolução neural.
4. O backend recompõe os frames em MP4 H.264 e remuxa o áudio original.
5. O resultado é salvo como novo ativo de vídeo no projeto. O arquivo de origem permanece preservado.

O seletor lista somente os modelos que o ComfyUI reporta como instalados. Modelos como RealESRGAN e UltraSharp podem ser usados quando instalados e compatíveis com o nó padrão de upscaling.

## API

- `GET /api/video-ai-upscaling/status` — disponibilidade do ComfyUI e modelos instalados.
- `POST /api/video-ai-upscaling/run` com `{ projectId, objectId, model }` — executa a inferência e grava o novo vídeo no armazenamento do projeto.

Por segurança operacional, cada operação aceita vídeos de até 5 minutos e o backend rejeita modelos que não constem na lista do próprio ComfyUI. O consumo de GPU depende do checkpoint, resolução, quantidade de frames e VRAM disponível. A função processa cada frame sequencialmente, preservando a ordem temporal; não faz interpolação de quadros nem gera novos movimentos.

**Importante:** super-resolução é reconstrução probabilística. O modelo pode sintetizar detalhes plausíveis que não estavam recuperáveis no original; inspecione o resultado antes de substituir ou publicar o clipe.
