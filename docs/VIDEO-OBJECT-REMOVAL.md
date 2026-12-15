# Remoção generativa de objetos em vídeo

O painel Remoção generativa permite selecionar um vídeo do projeto ou enviar um arquivo e desenhar a máscara-semente diretamente sobre o frame de referência no player. Também aceita uma máscara PNG externa, desde que tenha exatamente a mesma resolução em pixels do vídeo selecionado. A sobreposição do canvas acompanha a área real do frame mesmo quando o player usa `object-fit: contain`, evitando deslocamento do pincel nas barras de letterbox. A máscara fica vinculada à identidade do vídeo selecionado e é invalidada quando a origem muda. O player oferece reprodução e busca temporal para escolher o frame de referência; ao começar a pintar, a reprodução é pausada para manter o frame estável. A máscara é exportada como PNG (branco = remover, preto = preservar) e enviada ao workflow API configurado no ComfyUI. O workflow propaga a máscara temporalmente (tracking), trata oclusões e reconstrói os frames (video inpainting).

## Contrato do workflow

Importe um workflow em formato API no painel ComfyUI e configure os mapeamentos dos nós no Editor de Produção:
- Vídeo de entrada: nó que carrega o vídeo original (por exemplo, VHS Load Video / Load Video (Upload)).
- Máscara-semente: nó de imagem/máscara que recebe o PNG desenhado no frame de referência.
- Prompt (opcional): nó e campo que recebem instruções de reconstrução.
- Saída: o workflow deve produzir um arquivo de vídeo (VHS Video Combine ou equivalente) no histórico do ComfyUI.

O grafo precisa conter efetivamente:
1. Rastreamento temporal da máscara (SAM2, Track-Anything ou outro tracker compatível).
2. Propagação temporal e tratamento de oclusões.
3. Video inpainting temporal (por exemplo, ProPainter ou E2FGVI, conforme os nós/modelos instalados).
4. Codificação do vídeo final.

O editor não instala modelos nem inventa nós: envia entradas aos nós mapeados e procura recursivamente, no histórico do ComfyUI, um artefato final com extensão MP4, WebM, MOV ou MKV. Sequências de imagens PNG/JPEG não são aceitas como vídeo final. A extensão e o MIME do artefato são preservados ao armazenar o resultado. Um workflow que contenha apenas Load Image + blur não satisfaz o pipeline.

## Prévia de tracking e revisão manual

O Editor de Produção também oferece o painel **Tracking visual · revisão das máscaras**. Ele usa um workflow API separado, configurável pelo usuário, com nós de entrada de vídeo e máscara-semente. O workflow precisa publicar uma imagem por frame/amostra temporal em `outputs` do histórico ComfyUI; o painel baixa essas imagens, permite navegar entre elas e desenhar correções brancas sobre a máscara selecionada. Cada correção pode ser baixada individualmente em PNG.

Esta revisão não declara que a máscara está correta e não injeta automaticamente os PNGs corrigidos no workflow de inpainting. O contrato de sequência varia entre custom nodes (batch de imagens, diretório, lista de arquivos ou outro formato); por isso, a ligação com o inpainting final precisa ser configurada e validada para o nó efetivamente instalado. Até essa integração, use as máscaras corrigidas exportadas apenas em um workflow cuja entrada de sequência corresponda ao formato produzido. Se o workflow retornar apenas vídeo ou imagens de preview do vídeo, e não máscaras, a revisão não representa tracking de máscara válido.

## Execução e preservação
- Antes de enviar o job, o editor verifica se a máscara é decodificável, tem as mesmas dimensões do vídeo e contém ao menos uma região branca visível (branco = remover; preto = preservar). Cliques repetidos durante a validação ou execução não criam jobs concorrentes para a mesma ação.

O original não é sobrescrito.
- O vídeo reconstruído é importado como um novo item da biblioteca do projeto e armazenado no Node Object Storage.
- O processamento usa a fila e o histórico reais do ComfyUI; o registro local acompanha os estados queued/running/completed/failed, e falhas e timeouts são reportados.
- O vídeo pode então substituir manualmente o clipe correspondente na timeline.
- A máscara PNG é uma máscara-semente. A propagação ao longo dos frames deve ser feita pelos nós de tracking presentes no workflow.

## Rede e limites
O navegador precisa alcançar a URL do ComfyUI e a instância precisa permitir CORS para a origem do estúdio. O vídeo de entrada é limitado a 250 MiB pelo armazenamento do projeto e pelo limite de upload do ComfyUI. A saída também é limitada a 250 MiB no armazenamento central. Configure os modelos, custom nodes e VRAM adequados no host ComfyUI.
