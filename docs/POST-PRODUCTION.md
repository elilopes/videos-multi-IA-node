# Renderização final e pós-produção

## Renderização MP4 no backend

O editor oferece dois caminhos de exportação:

- **MP4 H.264/AAC (FFmpeg):** renderização no backend Node, independente do navegador. Exige ffmpeg e ffprobe no PATH do backend (ou FFMPEG_PATH / FFPROBE_PATH).
- **WebM no navegador:** mantém o caminho anterior baseado em MediaRecorder, útil para sobreposições e mascaramentos visuais que ainda não fazem parte do renderizador FFmpeg.

O endpoint autenticado POST /api/video-post-production/render recebe somente IDs de objetos já enviados ao armazenamento Node do mesmo projeto. O backend nunca aceita caminhos de arquivo arbitrários fornecidos pelo navegador.

## Pipeline MP4

1. O editor envia os vídeos usados pelos clipes para /api/storage/objects/:id.
2. O backend resolve os objetos pelo projectId, valida o stream com ffprobe e rejeita arquivos que não contenham vídeo.
3. Cada clipe é normalizado para a resolução de saída, FPS, SAR e pixel format.
4. Brilho, contraste e saturação são aplicados por clipe com filtros eq.
5. As transições entre clipes usam xfade (fade, dissolve ou wipe); cortes usam concatenação sem sobreposição.
6. O áudio original dos clipes respeita o ganho individual. Trilhas de música, efeitos e narração são posicionadas no relógio global da sequência, com volume, fade-in, fade-out e mixagem limitada.
7. O arquivo é codificado como MP4 H.264, com AAC quando houver áudio, yuv420p e faststart. Após a validação, o backend persiste o arquivo no object storage do mesmo projeto e o editor registra o ativo final na biblioteca de mídia do projeto.
8. O backend reabre o MP4 com ffprobe e só retorna sucesso se houver stream de vídeo, resolução esperada e duração válida.

## Limites explícitos

- O renderizador MP4 atual aceita sequências de até 100 clipes e até 40 trilhas de áudio por exportação.
- Os arquivos de origem precisam estar disponíveis no armazenamento Node do projeto; uploads individuais respeitam o limite de 250 MiB do object store.
- A exportação MP4 ainda não aplica visualEdits (overlays e mascaramentos de região). O editor preserva a exportação WebM do navegador para sequências com esses efeitos e bloqueia o MP4 para não descartar silenciosamente as alterações.
- A renderização final requer FFmpeg compilado com libx264 e AAC. Se o binário não oferecer esses encoders, o erro é retornado sem marcar o job como concluído.
- O workflow de CI instala FFmpeg/ffprobe no runner Ubuntu e executa a geração de clipes sintéticos, transições, filtros de cor, mixagem de áudio e validação do MP4. Ele não substitui a validação de mídia real de cada projeto.

## Teste local

npm run test:server
npm run build

Instale FFmpeg completo (incluindo ffprobe) e confirme que ambos respondem no mesmo ambiente em que o backend Node é iniciado.
