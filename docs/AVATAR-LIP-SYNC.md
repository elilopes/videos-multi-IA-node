# Avatar & Lip Sync Studio

## Runtime e adaptadores

O módulo mantém três adaptadores independentes, cada um com repositório, versão Python, PyTorch/CUDA e checkpoints próprios:

| Motor | Operações | Ambiente | GPU/VRAM de referência |
|---|---|---|---|
| MuseTalk 1.5 | Imagem+áudio e vídeo+áudio | Python 3.10, PyTorch 2.0.1, CUDA 11.8 | NVIDIA; planejar pelo menos 8 GB |
| EchoMimicV3 Flash | Imagem+áudio | Python 3.10/3.11, PyTorch 2.1.2+, CUDA 12.1 | 12 GB anunciado pelo projeto |
| LatentSync 1.6 | Vídeo+áudio | Python 3.10.13, PyTorch 2.5.1, CUDA 12.1 | 18 GB para 1.6; 8 GB para 1.5 |

A detecção de hardware usa `nvidia-smi` e consulta PyTorch dentro do ambiente de cada motor. O status de instalação só fica pronto quando Python/PyTorch, código oficial e checkpoints esperados são encontrados. O status não afirma que uma inferência real foi validada em GPU.

## Instalador

- O usuário inicia explicitamente a instalação pelo painel do projeto.
- Cada motor recebe seu próprio `venv` em `data/avatar-lipsync/venvs/:engine`.
- Código-fonte e checkpoints ficam em `models/avatar-lipsync/:engine`.
- O instalador baixa repositórios e pesos oficiais e grava manifest/runtime após concluir os passos.
- Nesta versão, a instalação automatizada é suportada em Linux/WSL2; Windows nativo retorna incompatibilidade explícita.
- MuseTalk usa o script oficial `download_weights.sh`; EchoMimicV3 usa o perfil Flash; LatentSync usa checkpoints 1.6 do Hugging Face.

## Execução e fila

- Fila global serializada para evitar concorrência de modelos pesados na mesma GPU.
- Jobs de instalação e inferência têm estados, progresso, timestamps, logs limitados e cancelamento.
- Jobs são persistidos em JSON local com permissões restritas e recuperados após reinício; jobs interrompidos são marcados como falha, não retomados falsamente.
- Os logs são apresentados no painel; o MP4 só fica disponível quando o runner termina com sucesso e um arquivo MP4 é encontrado.
- A saída é disponibilizada por endpoint autenticado de download do job.

## API

- `GET /api/avatar-lipsync/catalog`
- `GET /api/avatar-lipsync/hardware`
- `GET /api/avatar-lipsync/status?engine=musetalk`
- `POST /api/avatar-lipsync/install` — inicia instalação em background.
- `POST /api/avatar-lipsync/jobs` — valida assets do projeto e enfileira inferência.
- `GET /api/avatar-lipsync/jobs/:id` — estado, progresso e logs.
- `DELETE /api/avatar-lipsync/jobs/:id` — cancela job.
- `GET /api/avatar-lipsync/jobs/:id/output` — baixa o MP4 concluído.
- `POST /api/avatar-lipsync/preflight` — valida arquivos e prontidão do runtime.

## Limitações explícitas

- A inferência depende de GPU NVIDIA compatível e dos pesos licenciados/baixados. Não há fallback silencioso para CPU.
- O progresso é derivado dos estágios e percentuais emitidos pelo runner; se o runner não emitir percentuais, o painel mostra o estágio e o último progresso conhecido.
- A fila é serializada dentro de uma instância Node; não é ainda um sistema distribuído para múltiplos servidores.
- MuseTalk e LatentSync usam os CLIs oficiais. EchoMimicV3 usa o CLI oficial Flash. Ajustes de caminhos de checkpoints podem ser necessários conforme a revisão dos repositórios upstream.
- Não foram executados testes de inferência com GPU nesta etapa; o CI valida a lógica de servidor e o build, não a disponibilidade de CUDA no equipamento do usuário.

## Seleção de pessoas em vídeos

- MuseTalk e LatentSync (adaptadores com operação vídeo+áudio) usam o detector YuNet do OpenCV Zoo, instalado no ambiente Python isolado de cada motor.
- A análise amostra o vídeo em intervalos de aproximadamente 0,25 s (limite de 2.400 amostras), associa detecções em tracks temporais e apresenta miniaturas, confiança e intervalo observado. A associação combina IoU, distância do centro previsto, escala e histograma HSV local; o histograma é uma pista visual transitória, não reconhecimento biométrico de identidade.
- O usuário escolhe explicitamente o track da pessoa. O backend mantém o resultado da análise e exige o par `faceScanId` + `faceTrackId` ao enfileirar a inferência; IDs de análise expiram com a reinicialização do serviço.
- O rastreador estima o movimento global da câmera com Lucas–Kanade + `estimateAffinePartial2D` (RANSAC), compensa pan/tilt/zoom moderado e mantém uma velocidade residual do rosto para prever a posição durante oclusões de até 8 s. Ao reaparecer, a detecção é associada usando movimento, sobreposição, escala e aparência local. O vídeo é recortado com trajetória temporal suavizada (smoothstep), a inferência atua nesse recorte e FFmpeg recompõe o resultado sobre o vídeo original usando máscara elíptica com feather.
- Se o recorte necessário também contiver o centro de outro rosto rastreado, o job é bloqueado para evitar aplicar a fala à pessoa errada. A compensação de câmera depende de textura de fundo suficiente; cortes de cena, motion blur extremo, oclusões acima de 8 s, cruzamentos longos e rostos visualmente semelhantes ainda podem quebrar um track. O sistema não faz reconhecimento facial de identidade. Em movimentos rápidos ou zooms agressivos, revise a seleção e a prévia antes de publicar.
- EchoMimicV3 permanece imagem+áudio; não é apresentado como motor vídeo+áudio.

## Muxagem e biblioteca de mídia

- O backend sempre usa FFmpeg para gerar o MP4 final, substituir a faixa de áudio pelo áudio de voz selecionado, alinhar timestamps e codificar H.264/AAC com `faststart`.
- Para vídeo+áudio, o áudio original é substituído; a composição final mantém o vídeo original e aplica o resultado do lip sync somente à região rastreada.
- O MP4 validado é enviado ao object storage do projeto. O backend grava automaticamente um registro `assets` no Project Data com URL interna, MIME, tamanho, nome e origem `local`.
- O painel também hidrata a biblioteca IndexedDB e sincroniza o snapshot, para o arquivo aparecer em **Biblioteca de mídia** sem upload manual.

## Endpoint adicional

- `POST /api/avatar-lipsync/faces` — recebe `projectId`, `videoId` e `engine`; retorna `scanId` e candidatos de rosto para seleção.
- A submissão de um job vídeo+áudio exige `options.faceScanId` e `options.faceTrackId`.
