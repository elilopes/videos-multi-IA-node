# Gerenciador de dependências para restauração de vídeo

O backend expõe:

- `GET /api/video-restoration-dependencies/catalog`: catálogo dos componentes.
- `GET /api/video-restoration-dependencies/status`: detecção de fontes, venv, imports Python, PyTorch, CUDA/GPU, pesos esperados e diretórios de nós ComfyUI.
- `POST /api/video-restoration-dependencies/install` com `{"component":"sam2"}`, `propainter` ou `e2fgvi`: clona somente o repositório oficial allowlisted e instala dependências Python curadas em um venv isolado por componente.
- `POST /api/video-restoration-dependencies/validate-workflow` com o grafo API: detecta tipos de nós que mencionam SAM2, ProPainter ou E2FGVI.
- `POST /api/video-restoration-dependencies/validate-pipeline` com o grafo API: valida a presença e a conectividade dos estágios de entrada de vídeo, máscara/segmentação, inpainting temporal e saída de vídeo.
- `POST /api/video-restoration-dependencies/verify-weights` com `{\"component\":\"sam2\"}`: calcula SHA-256 dos checkpoints presentes e grava um inventário local; não compara com hashes oficiais do publicador.

A interface está na aba ComfyUI → Restauração IA.

## Política de instalação

- O Python-base é selecionado por `MULTIAI_PYTHON`; cada componente recebe seu próprio venv com `--system-site-packages`, para reutilizar PyTorch/CUDA já instalado sem substituí-lo.
- PyTorch e CUDA não são atualizados automaticamente. O diagnóstico testa importação e alocação CUDA, informa versão e GPU.
- Pesos grandes não são baixados automaticamente. O status lista os nomes esperados e o diretório para que o operador possa baixar o checkpoint oficial. A ação explícita de SHA-256 gera um inventário local de integridade, mas não comprova a origem nem substitui um hash publicado pelo fornecedor.
- O instalador clona fontes oficiais em `data/video-restoration/sources`, guarda pesos em `data/video-restoration/weights` e cria venvs em `data/video-restoration/venvs` (ou no caminho configurado por `MULTIAI_VIDEO_RESTORATION_PATH`).
- A instalação de fontes e bibliotecas Python não instala automaticamente wrappers de nós ComfyUI. O status detecta pacotes de nós presentes; a validação do workflow procura os tipos de nó no grafo importado.

## O que ainda exige integração específica

SAM2, ProPainter e E2FGVI são projetos com interfaces e requisitos diferentes. A presença dos repositórios, dependências e checkpoints não equivale a uma cadeia de inpainting pronta. Para declarar um componente como pronto, ainda é necessário ter:

1. wrapper/nó ComfyUI compatível com a versão instalada;
2. checkpoint oficial no caminho correto;
3. workflow com nós de segmentação, propagação de máscara, inpainting e composição temporal conectados;
4. teste real em um vídeo de referência, com validação de frames, codec e sincronismo.

A validação estrutural da cadeia verifica os caminhos de conexão do nó de vídeo até o inpainting, da máscara até o inpainting e do inpainting até a saída final. Ela ainda não comprova compatibilidade de tensores, semântica da máscara, precisão de tracking, VRAM disponível nem qualidade do inpainting. Um teste curto com vídeo real continua obrigatório. Não marque o recurso como operacional apenas porque a instalação Python terminou.

## Continuidade em provedores online

O orquestrador monta o contexto do projeto no momento da submissão e aplica um adaptador neutro antes do adaptador do provedor:

- Kling: texto e imagens de referência `refer_image`, respeitando os limites do modelo e o orçamento de 8 MiB.
- Veo: texto e até três imagens de referência.
- Runway: texto; no modo I2V, uma única imagem inicial. Referências adicionais não são enviadas.
- Replicate/fal.ai: texto sempre; o adaptador infere campos comuns como `image`, `image_url`, `frame` e `reference_image` quando eles aparecem no `modelInput`. Para nomes não convencionais, o chamador pode informar `continuityMapping` com os campos exatos. Campos de imagem já preenchidos são preservados.

O relatório de continuidade do job informa quantas referências foram aplicadas e quais limitações ocorreram. O prompt inclui o contexto textual aprovado, respeitando os limites de cada adaptador. A aceitação da imagem pelo endpoint não garante que o modelo preserve perfeitamente a identidade visual.
