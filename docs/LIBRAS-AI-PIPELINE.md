# Pipeline de IA para Libras

Esta entrega adiciona quatro partes à Central de Treinamento e Biblioteca de Libras.

## 1. Identificação assistida de intervalos

A ação **Analisar vídeo e sugerir intervalos** chama `POST /api/libras/segments/propose`. O backend usa OpenCV/NumPy para estimar mínimos locais de movimento e propõe intervalos candidatos.

- Dependências Python: `opencv-python-headless` e `numpy`.
- Os limites são sugestões de pré-anotação, não reconhecimento semântico.
- A ferramenta não determina palavra, glosa, configuração de mão ou significado.
- A pessoa revisora deve conferir cada intervalo no player, preencher metadados e aprovar.

Se as dependências Python não estiverem instaladas, a API informa que o detector está indisponível.

## 2. Treinamento de modelo visual

Foi adicionado `tools/libras/train_visual_model.py`, um baseline supervisionado para classificar clipes isolados por glosa. Ele ajusta um ResNet18 pré-treinado, calcula embeddings de oito quadros por clipe e faz média temporal.

Estrutura esperada:

```text
dataset/
  train/GLOSS/*.mp4
  validation/GLOSS/*.mp4
  test/GLOSS/*.mp4
```

Execução:

```bash
python -m pip install torch torchvision opencv-python-headless numpy
python tools/libras/train_visual_model.py --dataset ./dataset --output ./models/libras-visual --epochs 12
```

O treino exige pelo menos duas classes e dados em cada split. **Separe os splits por pessoa sinalizante** para evitar vazamento de identidade. O classificador é para sinais isolados já segmentados; não reconhece frases contínuas, não localiza automaticamente limites e não é o mesmo modelo do tradutor texto→glosa. O manifesto registra contagens, acurácia top-1 no teste e limitações.

O checkpoint visual é independente do runtime texto→glosa. Depois de copiar `model.pt` e `model-manifest.json` para `models/libras-visual/`, o endpoint `POST /api/libras/visual/recognize` classifica intervalos já recortados e retorna as principais glosas com confiança. A Central oferece essa ação ao lado de cada intervalo candidato. A inferência é por clipe isolado; não reconhece uma sequência contínua em vídeo longo.

## Configuração do modelo neural e do ambiente

A configuração local do ambiente está em [LIBRAS-ENVIRONMENT-SETUP.md](./LIBRAS-ENVIRONMENT-SETUP.md). O instalador Windows clona MMS-Player, valida Blender 4.2.23, cria um ambiente Python 3.11, instala as dependências e baixa mT5-small como checkpoint-base. mT5-small não é um tradutor Libras pronto: o ajuste fino requer corpus paralelo pt-br/glosa e o script `tools/libras/train_libras_neural.py`. O checkpoint gerado fica pendente de avaliação linguística humana.

## 3. Texto para animação 3D

A aba **Texto → Libras 3D** consulta o runtime neural texto→glosa já existente e apresenta os segmentos com revisão obrigatória. A ação de preparar sequência usa o manifesto MMS de animações com licença e direitos confirmados. A renderização usa o endpoint Blender/MMS-Player e só é solicitada após a confirmação de revisão por dois identificadores de revisores independentes.

Pré-requisitos do backend:
- checkpoint mT5 ajustado com corpus pt-br/glosa;
- avaliação automática e revisão linguística independente;
- manifesto `data/libras/animation-manifest.json` com mapeamentos de glosas e direitos de uso e adaptação confirmados; comercialização/redistribuição somente quando expressamente autorizadas;
- Blender 4.2.23, MMS-Player e dicionário de animações Libras configurados por `BLENDER_BIN`, `MMS_PLAYER_MAIN` e `MMS_DICTIONARY_DIR`.

A saída MMS é uma animação renderizada pelo motor configurado; não é retargeting automático para qualquer GLB enviado pelo usuário. Glosas ausentes no manifesto são bloqueadas, não inventadas. O preflight não habilita o render até detectar um diretório de dicionário preenchido e um manifesto Libras com direitos confirmados. O pacote de dicionário disponibilizado pelo MMS-Player deve ter língua e direitos verificados; não se presume que ele seja Libras.

## 4. Visualizador 3D no editor

A aba **Visualizador 3D** usa Three.js, GLTFLoader e OrbitControls para abrir o avatar GLB/GLTF armazenado no projeto, orbitar, aproximar e inspecionar o modelo dentro do editor. O visualizador é uma prévia geométrica e pode reproduzir keyframes cadastrados no editor quando o mapeamento dos ossos corresponde ao esqueleto do GLB. O retargeting automático de animações MMS para qualquer rig GLB ainda depende de um adaptador compatível e de validação do esqueleto.

## Verificação e limites

A disponibilidade efetiva depende do ambiente de execução: Python/OpenCV/NumPy, PyTorch/torchvision, Transformers, Blender e MMS-Player são instalados pelo script local de preparação, não pelo commit. Os dois vídeos de referência previamente enviados precisam estar importados na Central para aparecerem no seletor de análise. Mantenha vídeos e checkpoints fora do Git; use o armazenamento de objetos do projeto ou o diretório local de modelos.
