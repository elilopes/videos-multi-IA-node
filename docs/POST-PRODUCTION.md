# Renderização final e pós-produção

## Arquitetura de renderização

O navegador é a interface de edição e pré-visualização da timeline. Ele envia ao backend somente referências de ativos do projeto e os parâmetros da sequência; não codifica o arquivo final nem usa MediaRecorder/canvas.captureStream para exportação.

A renderização final é executada pelo serviço Node.js com FFmpeg/ffprobe. O endpoint autenticado POST /api/video-post-production/render recebe IDs de objetos já enviados ao armazenamento Node do mesmo projeto. O backend resolve os objetos por projectId, valida seus metadados e nunca aceita caminhos de arquivo arbitrários enviados pelo navegador.

## Pipeline audiovisual único

1. O editor envia os vídeos usados pelos clipes para /api/storage/objects/:id e transmite ao endpoint de renderização os parâmetros da timeline, trilhas de áudio e visualEdits.
2. O backend resolve os objetos do projeto, valida os streams com ffprobe e rejeita referências inexistentes, arquivos vazios ou formatos incompatíveis.
3. Cada clipe é normalizado para resolução de saída, FPS, SAR e pixel format; brilho, contraste e saturação são aplicados com filtros eq.
4. Overlays são resolvidos pelo assetId no object storage do mesmo projeto. O backend aceita somente ativos com MIME image/*, limita cada imagem a 50 MiB, dimensiona a imagem para a região percentual definida e compõe sua transparência com o vídeo no intervalo startAt/duration.
5. Mascaramentos básicos continuam disponíveis como regiões retangulares percentuais. Como opção avançada, `pixel-mask` recebe um PNG arbitrário em escala de cinza: pixels com luminância ≥128 selecionam a região a alterar e pixels abaixo desse limiar preservam o vídeo. O backend valida MIME, tamanho e proporção da máscara, associa o efeito ao `clipId` específico e aplica `maskedmerge` no FFmpeg; a máscara pode cobrir silhuetas, áreas irregulares e múltiplas regiões desconectadas. A intensidade controla o desfoque aplicado à região selecionada. Nenhum processamento visual final depende de canvas no navegador.
6. As transições entre clipes usam xfade (fade, dissolve ou wipe); cortes usam concatenação. Os efeitos visuais são compostos no fluxo de cada clipe antes da transição, respeitando a posição temporal da sequência e o vídeo associado.
7. O áudio original dos clipes respeita o ganho individual. Trilhas de música, efeitos e narração são posicionadas no relógio global da sequência, com volume, fade-in, fade-out e mixagem limitada.
8. Um único filter_complex reúne normalização, correção de cor, overlays, máscaras, transições e mixagem audiovisual. O backend codifica MP4 H.264, com AAC quando houver áudio, yuv420p e faststart.
9. Após a codificação, ffprobe valida stream de vídeo, resolução e duração. O backend persiste o MP4 no object storage do mesmo projeto e o editor registra o ativo final na biblioteca de mídia.

## Ferramentas avançadas opcionais

- **Máscara arbitrária por pixels:** importe PNG (até 30 MiB) no editor avançado. A imagem precisa ter a mesma proporção do vídeo associado. Branco (luminância ≥128) aplica o efeito e preto preserva. O arquivo é armazenado no projeto e renderizado pelo backend; o recurso não exige tracking.
- **Rastreamento temporal de objetos:** o painel avançado `VideoMaskTrackingReviewPanel` executa um workflow API configurado no ComfyUI, propaga a máscara-semente, permite revisar/corrigir cada frame e publicar a sequência para inpainting. Requer tracker compatível e nós instalados. A validação do workflow não garante precisão do tracking.
- **Inpainting generativo:** o painel avançado `VideoObjectRemovalPanel` executa workflow temporal configurado no ComfyUI, aceita a sequência revisada e importa o vídeo reconstruído como novo ativo, preservando o original. Requer modelo/workflow de video inpainting e nó de saída de vídeo. O resultado não é simulado nem substituído por um filtro FFmpeg.
- **Inserção generativa:** permanece opcional em painel separado; o resultado pode ser adicionado como novo clipe à timeline.
- Tracking e inpainting são operações generativas independentes da renderização FFmpeg. Quando concluídos, seus vídeos/ativos podem ser editados e renderizados na timeline final com o pipeline unificado.

## Validações e limites

- Até 100 clipes, 40 trilhas de áudio e 200 overlays/mascaramentos por exportação.
- As referências de vídeo, áudio e imagens precisam existir no armazenamento Node do projeto; o endpoint não aceita caminhos locais enviados pelo cliente.
- Cada imagem de overlay deve ter MIME image/* e no máximo 50 MiB. Máscaras arbitrárias exigem PNG de até 30 MiB e proporção compatível com o vídeo. As coordenadas x/y/width/height dos efeitos retangulares são percentuais do quadro e não podem ultrapassar seus limites.
- O upload de cada ativo continua sujeito ao limite de 250 MiB do object store.
- A renderização final requer FFmpeg compilado com libx264 e AAC. Se os encoders não estiverem disponíveis, o erro é retornado sem marcar o job como concluído.
- O workflow de CI instala FFmpeg/ffprobe no runner Ubuntu e executa mídia sintética para validar transições, filtros de cor, overlays, mascaramentos retangulares e por pixels, mixagem de áudio e MP4 final. Isso não substitui a validação de mídia real de cada projeto.

## Teste local

```bash
npm run test:server
npm run build
```

Instale FFmpeg completo (incluindo ffprobe) e confirme que ambos respondem no mesmo ambiente em que o backend Node é iniciado.
