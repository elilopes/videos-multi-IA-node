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

## Validação estrutural antes de executar

Os painéis de tracking e de inpainting oferecem botões de pré-validação. Eles consultam `/object_info` na instância ComfyUI configurada, verificam se os IDs dos nós existem no workflow API, se as classes estão instaladas e se os inputs mapeados são declarados por essas classes. A validação do inpainting também exige `MultiAIMaskSequenceLoader` quando uma sequência revisada da origem atual será usada. Isso evita iniciar jobs com mapeamentos incompatíveis, mas não prova que os nós façam tracking semântico, inpainting temporal ou sincronização correta.

## Prévia de tracking e revisão manual

O Editor de Produção também oferece o painel **Tracking visual · revisão das máscaras**. Ele usa um workflow API separado, configurável pelo usuário, com nós de entrada de vídeo e máscara-semente. O workflow precisa publicar uma imagem por frame/amostra temporal em `outputs` do histórico ComfyUI; o painel baixa essas imagens, permite navegar entre elas e desenhar correções brancas sobre a máscara selecionada. Cada correção pode ser baixada individualmente em PNG.

A revisão permite guardar correções por frame e publicar a sequência revisada no ComfyUI. Antes do upload, cada imagem é normalizada para PNG, todas as dimensões são comparadas e cada máscara precisa conter pixels brancos de remoção. A sequência fica registrada nas configurações locais e também como evento na timeline central do projeto, com projeto, identidade da origem, URL do ComfyUI, dimensões, ordem e nomes dos arquivos enviados. O painel de inpainting consulta a timeline para recuperar a sequência em outra sessão/dispositivo quando a instância ComfyUI configurada é a mesma. Ao iniciar o inpainting, o painel atualiza as configurações, confere projeto, identidade da origem, instância ComfyUI, resolução, quantidade declarada, nomes únicos e índices contínuos (0…N-1), e injeta os nomes na ordem publicada — sem reordenar uma sequência inválida — no input configurado do nó de sequência. A máscara-semente continua sendo enviada separadamente.

**Contrato do nó de sequência oficial:** o repositório inclui `comfyui/custom_nodes/ComfyUI-MultiAI-MaskSequenceLoader`. Instale essa pasta em `ComfyUI/custom_nodes/ComfyUI-MultiAI-MaskSequenceLoader` e reinicie o ComfyUI. Adicione o nó **MultiAI Mask Sequence Loader** ao workflow. No painel de inpainting, informe o ID API desse nó e o input `filenames_json`. O estúdio envia um JSON array serializado como string; o nó valida os caminhos sob o diretório `input`, confere dimensões e retorna um tensor `MASK` em lote `[frames, height, width]`. Conecte a saída `masks` ao input de máscara em lote do nó de video inpainting. O `Load Image` padrão não substitui esse loader. O custom node não executa tracking nem inpainting: ele apenas carrega a sequência revisada no formato batch. Se a sequência não corresponder ao vídeo atual, ela não será aplicada. Se o workflow retornar apenas vídeo ou imagens de preview do vídeo, e não máscaras, a revisão não representa tracking de máscara válido.

## Sequência temporal revisada no inpainting

1. No painel de tracking, execute o workflow e navegue pelos resultados.
2. Em cada frame que exigir ajuste, desenhe a região de remoção em branco e clique em **Guardar correção deste frame** antes de mudar de frame. Frames não editados mantêm a máscara do tracker.
3. Clique em **Publicar sequência para inpainting**. O estúdio converte e valida cada máscara, envia PNGs numerados ao ComfyUI e grava os metadados da sequência no IndexedDB.
4. Instale e adicione o **MultiAI Mask Sequence Loader** ao workflow. No painel de remoção, configure o ID do nó e o input `filenames_json`. Salve o mapeamento. Ao executar com a mesma origem e a mesma instância ComfyUI, o JSON array ordenado é injetado no workflow junto com vídeo e máscara-semente.
5. O nó customizado valida a contagem e a resolução esperadas, mas o workflow ainda é responsável por associar cada máscara ao frame correspondente, sincronizar a taxa de amostragem e executar o tratamento temporal. O estúdio não consegue verificar a semântica interna do nó nem garantir sincronização se o workflow usar outra taxa de amostragem.

## Prévia final e timeline

Depois que o workflow terminar e um arquivo de vídeo for recuperado, o painel valida o artefato antes de persistir: o navegador precisa decodificar os metadados, a resolução deve corresponder exatamente à origem e a duração deve permanecer dentro de uma tolerância de 2% ou 1 segundo (o maior valor). Arquivos vazios, MIME explicitamente não-vídeo, codecs não decodificáveis, dimensões divergentes e duração incompatível são rejeitados e registrados como falha do job. O painel exibe um player de prévia e um relatório com resolução, duração e tamanho do arquivo. O resultado é armazenado como novo vídeo na biblioteca do projeto, mantendo o original; os registros de vídeo e asset são gravados em uma transação local. Se houver uma sequência de produção ativa com um clipe da mesma cena de origem, use **Adicionar resultado à timeline** para inserir a nova versão como clipe adicional ao final da sequência; a gravação cria automaticamente um snapshot da versão anterior. Para uploads sem `sceneId` ou sequências sem clipe correspondente, o resultado permanece na biblioteca e o editor informa que não há vínculo suficiente para inserção automática. Se não existir clipe de origem na sequência ativa, o vídeo permanece disponível na biblioteca para seleção manual.

## Execução e preservação
- Antes de enviar o job, o editor verifica se a máscara é decodificável, tem as mesmas dimensões do vídeo e contém ao menos uma região branca visível (branco = remover; preto = preservar). Cliques repetidos durante a validação ou execução não criam jobs concorrentes para a mesma ação.

O original não é sobrescrito.
- O vídeo reconstruído é importado como um novo item da biblioteca do projeto e armazenado no Node Object Storage.
- O processamento usa a fila e o histórico reais do ComfyUI; o registro local acompanha os estados queued/running/completed/failed, e falhas e timeouts são reportados.
- O vídeo pode ser adicionado à timeline pela ação de prévia, ou selecionado manualmente na biblioteca.
- A máscara PNG é uma máscara-semente. A propagação ao longo dos frames deve ser feita pelos nós de tracking presentes no workflow.

## Rede e limites
O navegador precisa alcançar a URL do ComfyUI e a instância precisa permitir CORS para a origem do estúdio. O vídeo de entrada é limitado a 250 MiB pelo armazenamento do projeto e pelo limite de upload do ComfyUI. A saída também é limitada a 250 MiB no armazenamento central. Configure os modelos, custom nodes e VRAM adequados no host ComfyUI.
