# Tradutor neural Português–LIBRAS

## Estado e limites

O runtime neural é opcional e local. Não há pesos LIBRAS treinados incluídos no repositório. O modelo OPUS-MT Português→Galego é somente uma inicialização experimental, não um tradutor LIBRAS pronto.

## Corpus e direitos

Cada segmento precisa registrar URL/origem, título, titular, licença, permissão, gravação, vídeo, pessoa sinalizante e intérprete/capturador. IDs pessoais devem ser pseudônimos. Só registros com `permission_status=authorized` entram nos splits para treinamento. Uma URL pública ou incorporação do YouTube não equivale a autorização para download, extração de frames ou treinamento.

Consulte `docs/LIBRAS-DATASET-GOVERNANCE.md` para fontes, limites de licença, metadados e exemplos. O registro CAPES do Dicionário Online Bilíngue da UFV indica CC0 1.0 para o item registrado; confirme a cobertura dos arquivos específicos antes da ingestão.

## Preparação e separação sem vazamento

Ambiente recomendado: Python 3.10–3.12, PyTorch adequado ao hardware, Transformers, Datasets, SentencePiece e Accelerate.

1. Monte `data/libras/corpus.jsonl`, um objeto por segmento, seguindo `tools/libras/prepare_dataset.py`.
2. Gere os conjuntos:
   ```bash
   python tools/libras/prepare_dataset.py --input data/libras/corpus.jsonl --output data/libras/prepared
   ```
3. Treine exclusivamente com os splits autorizados e separados por vídeo/gravação/sinalizante/intérprete:
   ```bash
   pip install torch transformers datasets sentencepiece accelerate
   python tools/libras/train_ptbr_libras.py --prepared-dir data/libras/prepared --base-model Helsinki-NLP/opus-mt-pt-gl --output models/libras-neural
   ```
4. Avalie somente o teste reservado:
   ```bash
   python tools/libras/evaluate_ptbr_libras.py --test models/libras-neural/heldout-test.jsonl --checkpoint models/libras-neural/checkpoint --output models/libras-neural/evaluation-metrics.json
   ```

O preparador mantém no mesmo conjunto quaisquer segmentos que compartilhem `video_id`, `recording_id`, `signer_id` ou `interpreter_id`. Se não houver pelo menos três componentes independentes, ele interrompe. A proporção 80/10/10 é uma meta; pode variar para impedir vazamento. O modo legado `--csv` continua disponível apenas para experimentos e não garante separação por pessoa/vídeo.

## Revisão opcional e variantes

A revisão por pessoas surdas nativas ou especialistas fluentes é opcional no nível do corpus. O estado padrão é `not_evaluated`; `approved` significa que a amostra foi revisada e aprovada no contexto registrado. Registre revisor pseudônimo, data e observações quando houver revisão. Não interprete ausência de revisão como erro.

Registre `region` e `variant` sempre que conhecidos. Variantes regionais/lexicais não são classificadas automaticamente como incorretas. Uma aprovação não significa que o sinal seja universal em todas as regiões ou contextos.

A revisão linguística do dataset é separada da autorização de direitos autorais. BLEU/chrF são métricas auxiliares e não substituem avaliação linguística. A qualidade da tradução textual também não certifica a qualidade da animação/pose.

## Referências
- PROPOR 2024: https://aclanthology.org/2024.propor-1.7/
- Corpus pt-br2libras-gloss: https://data.mendeley.com/datasets/ryj88ckjww/1 (verifique a licença e a versão específica)
- Modelo-base experimental: https://huggingface.co/Helsinki-NLP/opus-mt-pt-gl
