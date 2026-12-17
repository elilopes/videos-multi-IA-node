# Tradutor neural Português–LIBRAS

## Estado e limites

O runtime neural é opcional e local. Ele só aceita inferência quando existe checkpoint em `models/libras-neural/checkpoint` e `model-manifest.json` com aprovação humana explícita. Não há pesos incluídos no repositório e nenhum checkpoint é anunciado como validado.

O corpus `pt-br2libras-gloss` é licenciado CC BY-SA 4.0 segundo sua ficha Mendeley. O operador deve importar a versão autorizada e conservar atribuição, licença e histórico de alterações. O script exige declarar a licença e o identificador do corpus.

## Treinamento

Ambiente isolado recomendado: Python 3.10–3.12, PyTorch, Transformers, Datasets, SentencePiece e Accelerate.

```bash
pip install torch transformers datasets sentencepiece accelerate
python tools/libras/train_ptbr_libras.py --csv data/libras/pt-br2libras-gloss.csv --base-model Helsinki-NLP/opus-mt-pt-gl --output models/libras-neural --license "CC BY-SA 4.0"
```

O OPUS-MT Português→Galego é apenas inicialização por transferência de aprendizado; não é um tradutor LIBRAS pronto. O script separa treino/validação/teste deterministicamente, treina e grava o teste reservado. A avaliação automática deve calcular sacreBLEU e chrF no conjunto de teste sem usá-lo para ajustar hiperparâmetros.

## Avaliação linguística obrigatória

Cada amostra deve ser revisada independentemente por pelo menos dois revisores surdos nativos de LIBRAS ou profissionais fluentes, com adjudicação de divergências. Registrar:
- preservação semântica e omissões/inserções;
- ordem e estrutura gramatical de LIBRAS;
- referências espaciais, concordância e classificadores;
- negação, interrogativas, números, nomes próprios e datilologia;
- marcadores não manuais (sobrancelhas, olhar, cabeça, boca e tronco);
- naturalidade, variantes regionais e gravidade de erros.

O script `tools/libras/evaluate_ptbr_libras.py` calcula sacreBLEU e chrF no teste reservado. O template `tools/libras/human-review-template.csv` registra as avaliações. A rota autenticada `/api/libras/neural/review` só grava a aprovação com pelo menos dois revisores identificados, métricas reportadas e no mínimo 100 amostras testadas. A aprovação é uma declaração auditável do operador, não uma verificação independente da identidade dos revisores. Não se deve marcar `humanReview.approved=true` apenas porque BLEU/chrF são altos.

## Inferência

O backend usa Transformers com `local_files_only=true`, sem baixar pesos automaticamente durante uma tradução. O resultado sempre fica com `reviewStatus=pending`, exige revisão e não libera composição final. O processo de inferência é isolado em subprocesso Python com timeout.

## Referências

- De Martino & Christinele, PROPOR 2024: https://aclanthology.org/2024.propor-1.7/
- Corpus: https://data.mendeley.com/datasets/ryj88ckjww/1
- Modelo-base candidato: https://huggingface.co/Helsinki-NLP/opus-mt-pt-gl
