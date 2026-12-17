# Dataset LIBRAS: governança, divisão e revisão

## Objetivo
Preparar corpus para Português brasileiro → glosas LIBRAS e avaliação de sequências de sinais. O preparo não baixa vídeos, não extrai frames e não presume que URL pública conceda direitos.

## Metadados por segmento
Use JSONL (um objeto por linha) conforme os campos obrigatórios em `tools/libras/prepare_dataset.py`:
- `recording_id`, `video_id`: IDs estáveis da gravação e do vídeo.
- `signer_id`: pessoa sinalizante, usando pseudônimo estável.
- `interpreter_id`: intérprete/capturador que opera a webcam, usando pseudônimo estável. Se for a mesma pessoa sinalizante, use o mesmo pseudônimo.
- `source_url`, `source_title`, `source_owner`, `license`, `rights_evidence_url`: proveniência e evidência documental da permissão/licença.
- `permission_status`: `authorized`, `permission_pending` ou `blocked`. Só `authorized` entra nos splits prontos para treinamento.
- `capture_method`: registra `webcam` ou vídeo de origem. `region`, `variant`: preservam variações geográficas/lexicais; não são rótulos de erro.
- `reviewer_status`: `approved` ou `not_evaluated`; padrão `not_evaluated`.
- `start_seconds`, `end_seconds`: limites do segmento.

Use IDs pseudônimos, não nomes. Mantenha termos de consentimento e documentos pessoais fora do repositório.

## Divisão sem vazamento
```bash
python tools/libras/prepare_dataset.py --input data/libras/corpus.jsonl --output data/libras/prepared
```
O algoritmo forma componentes conectados: segmentos que compartilham vídeo, gravação, pessoa sinalizante ou pessoa intérprete ficam no mesmo conjunto. Distribui componentes inteiros em treino, validação e teste. Se não houver pelo menos três componentes independentes, interrompe em vez de criar teste contaminado. A proporção alvo é 80/10/10, podendo variar para preservar identidades. O manifesto registra contagens e a verificação de vazamento.

## Revisão opcional
Estados: `approved` e `not_evaluated`. A aprovação é contextual, não certifica que uma variante seja universal. Revisão humana e autorização de direitos autorais são controles independentes.

## Fontes indicadas para catalogação inicial
- INES: https://dicionario.ines.gov.br/ — autoria/créditos disponíveis; licença de reutilização dos vídeos precisa de confirmação escrita antes de extração/treinamento.
- UFV/CEAD: https://sistemas.cead.ufv.br/capes/dicionario/ — o registro CAPES do Dicionário Online Bilíngue Libras/Português indica CC0 1.0; confirmar que os itens utilizados estão cobertos pelo registro.
- PDF hospedado por EFIVEST: https://efivest.com.br/wp-content/uploads/2019/09/Dicionario-LIBRAS.pdf — titularidade e licença não confirmadas; não ingerir até verificar créditos e autorização.
- UFF: https://librasacademica.uff.br/dicionario/ — a plataforma informa uso livre e descreve fontes; confirmar se cobre cópia de vídeos, extração de pose e treinamento/redistribuição de modelos.
- UFSC: https://www.glossario.libras.ufsc.br/ — glossário acadêmico; licença dos vídeos/dados precisa ser verificada por item.
- YouTube: URLs podem ser registradas como referências. Não baixar, extrair frames nem treinar sem autorização aplicável e conformidade com os Termos do YouTube.

## URLs do YouTube fornecidas para triagem
- https://www.youtube.com/watch?v=7yepxfXKF4M
- https://www.youtube.com/watch?v=u2HfaiHEO_g
- https://www.youtube.com/watch?v=Ulvh5ecGPEM
- https://www.youtube.com/watch?v=qkSfTWwds8c
- https://www.youtube.com/watch?v=VPvTowmMMxw

Todos ficam como `permission_pending` até verificar licença/autorização do vídeo específico. Link público não prova permissão de treinamento.

## Separação das tarefas
O modelo seq2seq aprende texto → glosa. O pipeline de vídeo/pose (mãos, corpo, face e tempo) é uma tarefa separada; a aprovação linguística não substitui validação biomecânica/visual do avatar.
