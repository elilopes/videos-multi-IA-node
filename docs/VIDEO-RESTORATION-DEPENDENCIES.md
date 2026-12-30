# Gerenciador de dependências para restauração de vídeo

## Endpoints disponíveis

- `GET /api/video-restoration-dependencies/catalog`: catálogo dos componentes allowlisted.
- `GET /api/video-restoration-dependencies/status`: status de repositórios, ambientes virtuais, imports Python, PyTorch, CUDA/GPU e pesos esperados.
- `POST /api/video-restoration-dependencies/install` com `{"component":"sam2"}`, `propainter` ou `e2fgvi`: clona o repositório oficial e instala dependências Python curadas em um venv isolado por componente.
- `POST /api/video-restoration-dependencies/verify-weights`: calcula SHA-256 dos checkpoints presentes e grava um inventário local. Não compara automaticamente o hash com o publicado pelo fornecedor.

## Política de instalação

- O Python-base é selecionado por `MULTIAI_PYTHON`; cada componente recebe seu próprio venv com `--system-site-packages`.
- PyTorch e CUDA não são substituídos automaticamente.
- Pesos grandes não são baixados automaticamente. O status lista os nomes esperados e o diretório para instalação autorizada.
- Fontes, pesos e ambientes são armazenados em `data/video-restoration/sources`, `data/video-restoration/weights` e `data/video-restoration/venvs`, ou no caminho definido por `MULTIAI_VIDEO_RESTORATION_PATH`.

## Limite funcional

A instalação de SAM2, ProPainter ou E2FGVI e de suas dependências não cria, por si só, um operador nativo de vídeo. O gerenciador não detecta extensões de runtimes externos e não valida grafos externos. A execução só poderá ser habilitada quando existirem adaptadores nativos registrados no engine MultiAI, com contratos de entrada/saída, gerenciamento de memória e testes reais de segmentação, tracking e inpainting.

A presença de um repositório, dependências ou checkpoint não deve ser apresentada como pipeline de restauração pronto.


## Adaptadores de inferência nativos MultiAI

O catálogo do editor de workflows registra os seguintes operadores nativos:

- `video.restoration.sam2.track`: extrai frames com FFmpeg, inicializa o preditor oficial de vídeo SAM 2, recebe uma máscara inicial, pontos positivos/negativos ou uma caixa e propaga a segmentação entre frames. Gera uma sequência de máscaras PNG indexadas por frame.
- `video.restoration.propainter.inpaint`: executa `inference_propainter.py` do repositório oficial com o vídeo e a sequência/máscara informada. Exige os três checkpoints de inferência (`ProPainter.pth`, `raft-things.pth` e `recurrent_flow_completion.pth`). Os arquivos aprovados pelo usuário são ligados ao diretório de pesos do repositório para impedir download automático.
- `video.restoration.e2fgvi.inpaint`: executa `test.py` oficial com vídeo, diretório de máscaras por frame e checkpoint E2FGVI ou E2FGVI-HQ. A variante base segue a resolução de entrada do modelo; a variante HQ aceita resolução configurada.

Os operadores são executados no workflow nativo existente. Vídeos resultantes e máscaras SAM2 são persistidos como assets do projeto quando o workflow termina. Os pesos devem estar em `data/video-restoration/weights/<componente>`; checkpoints informados manualmente também precisam permanecer dentro desse diretório.

## Contratos e limites atuais

- SAM2 exige configuração oficial relativa ao diretório `sam2/configs` e uma entrada inicial (`seedMaskPath`, `points` + `labels` ou `box`). O tracking propaga do frame de referência para frente.
- ProPainter aceita uma máscara de imagem ou diretório, conforme o formato aceito pelo script oficial.
- E2FGVI exige diretório com máscara PNG por frame e checkpoint correspondente ao modelo selecionado.
- FFmpeg precisa estar disponível no PATH para extração de frames SAM2.
- Os adaptadores não baixam checkpoints. Ausência de qualquer peso obrigatório gera erro explícito antes de iniciar o script oficial.
- A integração inicial está no editor de workflows e na persistência de assets; ainda não há controles de restauração diretamente na timeline, revisão visual interativa das máscaras, propagação reversa/edição incremental de prompts SAM2, nem reserva/reconciliação de VRAM específica para estes três processos.
- Os testes adicionados cobrem registro dos nós, validação de entradas e encaminhamento ao runtime. Eles não substituem homologação de inferência real com checkpoints e GPU/CPU compatíveis.
