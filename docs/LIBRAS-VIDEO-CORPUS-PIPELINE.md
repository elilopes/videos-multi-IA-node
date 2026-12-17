# Pipeline local de vídeos LIBRAS

## Escopo e limites

O catálogo **tools/libras/catalog_authorized_videos.json** registra cinco vídeos e cinco identidades pseudônimas. A autorização foi registrada como declaração do usuário para treinamento e avaliação interna; o documento escrito, o titular, os limites de uso comercial, redistribuição dos pesos e consentimento de imagem/voz ainda não foram anexados ou verificados. Não interpretar esse registro como licença pública ou autorização para redistribuir vídeos/modelos.

Os MP4s não são versionados no Git. Coloque os arquivos originais em **data/libras/raw/** usando os nomes de arquivo definidos no catálogo. A versão 720p substitui a versão 144p correspondente do vídeo 2; não cadastrar ambas como exemplos distintos.

## 1. Ambiente

Instale FFmpeg e as dependências opcionais:

\`\`\`bash
python -m pip install -r tools/libras/requirements-video.txt
python -m pip install -r tools/libras/requirements-training.txt
\`\`\`

O treinamento requer PyTorch compatível com o hardware. Não é executado automaticamente durante a preparação.

## 2. Propor limites candidatos

\`\`\`bash
python tools/libras/propose_video_segments.py \\
  --catalog tools/libras/catalog_authorized_videos.json \\
  --input-dir data/libras/raw \\
  --output data/libras/annotations/segments-candidates.csv
\`\`\`

O algoritmo usa mínimos locais de energia de movimento como candidatos de fronteira. Isso não equivale a reconhecimento de sinais: pausas, transições coarticuladas e movimentos internos podem produzir limites falsos. Confira e corrija manualmente **start_seconds** e **end_seconds** no CSV. Preencha **source_ptbr** com a palavra/frase efetivamente sinalizada e **gloss** com a glosa proposta. Não inferir a glosa apenas pelo título do vídeo.

## 3. Extrair segmentos anotados

Depois de corrigir os limites e inserir texto/glosa:

\`\`\`bash
python tools/libras/extract_annotated_segments.py \\
  --catalog tools/libras/catalog_authorized_videos.json \\
  --annotations data/libras/annotations/segments-candidates.csv \\
  --input-dir data/libras/raw \\
  --output-dir data/libras/segments
\`\`\`

Por padrão, o script só extrai linhas com texto e glosa e exige **reviewer_status=approved**. Para manter rascunhos não revisados, use **--allow-unreviewed-gloss**; eles permanecem **not_evaluated**. A revisão humana é opcional, mas o estado não revisado nunca é convertido automaticamente em aprovado.

## 4. Preparar splits fixos por sinalizante

O split inicial usa 3 pessoas no treino, 1 na validação e 1 no teste:

\`\`\`bash
python tools/libras/prepare_dataset.py \\
  --input data/libras/segments/corpus.jsonl \\
  --output data/libras/prepared \\
  --split-map tools/libras/signer-split-map.json
\`\`\`

Todos os segmentos de uma pessoa permanecem no mesmo conjunto. IDs de intérprete/capturador não informados são ignorados na regra de agrupamento, sem inventar que são iguais ou diferentes. Se posteriormente for identificado que a mesma pessoa operou/capturou gravações em mais de um conjunto, registre o pseudônimo e refaça o split para impedir vazamento.

## 5. Treinar o modelo textual experimental

\`\`\`bash
python tools/libras/train_ptbr_libras.py \\
  --prepared-dir data/libras/prepared \\
  --output data/libras/model
\`\`\`

Este treinador aprende Português→glosas, não aprende diretamente vídeo→LIBRAS nem animação de avatar. O checkpoint padrão **Helsinki-NLP/opus-mt-pt-gl** é Português→Galego, não um modelo LIBRAS pré-treinado; o fine-tuning é experimental e depende de pares supervisionados confiáveis. O script bloqueia splits vazios e treino com menos de 20 segmentos. Não executar até que as anotações sejam preparadas.

## 6. Avaliar sem métricas automáticas de correção

\`\`\`bash
python tools/libras/evaluate_ptbr_libras.py \\
  --test data/libras/model/heldout-test.jsonl \\
  --checkpoint data/libras/model/checkpoint \\
  --output-dir data/libras/model/human-evaluation
\`\`\`

A avaliação gera previsões e uma planilha opcional de revisão humana. Não calcula BLEU, chrF, acurácia ou qualquer pontuação automática como evidência de correção linguística. O conjunto de teste permanece separado e não deve ser usado para ajustar o modelo.

## Validação cruzada

Com cinco sinalizantes, o split fixo fornece apenas três identidades para treino. Para estimar generalização com maior robustez, faça cinco execuções Leave-One-Signer-Out, reservando uma pessoa por vez para teste e mantendo a seleção de hiperparâmetros em identidades distintas. Relate resultados por sinalizante e por variante regional, sem transformar divergência lexical em erro automaticamente.
