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
