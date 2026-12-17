# Ingestão dos vídeos Libras enviados ao projeto

## Fontes cadastradas

Os dois arquivos enviados pelo usuário devem ficar localmente em `data/libras/raw/` (não versionar MP4s no Git):

- `75-SINAIS-EM-LIBRAS-Os-Mais-Usados-no-Dia-a-Dia-para-Iniciantes-Básico-Sinais-Ar_002_720p.mp4` — `libras_video_002`, 1.350,542 s, 1280×720, 23,976 fps.
- `100-VERBOS-MAIS-USADOS-EM-LIBRAS-Mais-que-100-Sinais-Verbos-da-Libras-para-In_001_720p.mp4` — `libras_video_006`, 1.699,097 s, 1280×720, 25 fps.

O vídeo de 75 sinais já constava no catálogo. O vídeo de 100 verbos foi adicionado como `permission_pending`: a solicitação de uso não comprova titularidade, licença ou consentimento do sinalizante. Não incluir esse item no treinamento até registrar a autorização aplicável. Os arquivos não são enviados ao GitHub.

## Etapas de preparação

Instale FFmpeg e dependências:

```bash
python -m pip install -r tools/libras/requirements-video.txt
```

Gere candidatos de fronteira para cada vídeo (a ferramenta usa pausas/energia de movimento; não identifica palavras nem glosas):

```bash
python tools/libras/propose_video_segments.py --catalog tools/libras/catalog_authorized_videos.json --input-dir data/libras/raw --output data/libras/annotations/75-sinais-candidates.csv --video-id libras_video_002
python tools/libras/propose_video_segments.py --catalog tools/libras/catalog_authorized_videos.json --input-dir data/libras/raw --output data/libras/annotations/100-verbos-candidates.csv --video-id libras_video_006
```

Revise os CSVs manualmente, assistindo aos vídeos. Para cada sinal, corrija `start_seconds` e `end_seconds`, preencha:

- `source_ptbr`: palavra ou expressão efetivamente sinalizada;
- `gloss`: glosa Libras revisada;
- `category`: categoria, por exemplo `verbos`, `saudações`, `família`, `tempo` ou `cotidiano`;
- `description`: descrição objetiva do sinal, incluindo configuração/movimento/orientação/localização quando conhecida;
- `boundary_status=human_checked` após verificar os limites.

Não inferir a palavra ou a glosa pelo título do vídeo, nem preencher descrições biomecânicas por suposição. Registrar `region` e `variant` quando conhecidos. A revisão deve ser feita por pessoa fluente em Libras, preferencialmente pessoa surda nativa.

Extraia somente os segmentos anotados:

```bash
python tools/libras/extract_annotated_segments.py --catalog tools/libras/catalog_authorized_videos.json --annotations data/libras/annotations/75-sinais-candidates.csv --input-dir data/libras/raw --output-dir data/libras/segments/75-sinais
python tools/libras/extract_annotated_segments.py --catalog tools/libras/catalog_authorized_videos.json --annotations data/libras/annotations/100-verbos-candidates.csv --input-dir data/libras/raw --output-dir data/libras/segments/100-verbos
```

O extrator exige limites verificados e texto/glosa não vazios. Os segmentos ainda não aprovados permanecem `not_evaluated`. A aprovação linguística é distinta da autorização de direitos.

## Biblioteca de reprodução e treinamento

Cada registro em `corpus.jsonl` liga palavra-fonte, glosa, categoria, descrição, vídeo original, sinalizante, intervalo e caminho do clipe. Esse índice é a base da biblioteca de consulta. Antes de disponibilizar reprodução no avatar, mapear a glosa aprovada para um clipe/animação compatível com o rig MultiAI; o MP4 de referência pode ser exibido como material de referência, mas não se transforma automaticamente em movimento do avatar 3D.

O pipeline atual de treinamento textual aprende Português→glosas; ele não aprende vídeo→sinal nem gera animação. Reconhecimento visual exige dataset adicional de frames/poses (mãos, corpo, face e sequência temporal), rótulos revisados e avaliação separada. Geração de movimentos exige retargeting para o rig do avatar e validação linguística/biomecânica. Não declarar esses modelos treinados apenas porque os vídeos foram segmentados.

Consulte também `docs/LIBRAS-VIDEO-CORPUS-PIPELINE.md`, `docs/LIBRAS-DATASET-GOVERNANCE.md` e `docs/LIBRAS-ANIMATION-PIPELINE.md`.
