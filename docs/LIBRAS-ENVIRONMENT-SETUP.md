# Configuração do ambiente neural, Blender e MMS-Player

## O que fica pronto nesta etapa

O script `scripts/setup-libras-environment.ps1` prepara o ambiente local Windows:
- clona o MMS-Player oficial em `data/libras/MMS-Player`;
- verifica Blender 4.2.23 LTS;
- cria um ambiente Python 3.11 isolado;
- instala PyTorch, Transformers, SentencePiece, Accelerate e SacreBLEU;
- baixa o checkpoint-base `google/mt5-small` para `models/libras-neural/base-model`;
- grava no `.env` os caminhos `BLENDER_BIN`, `MMS_PLAYER_MAIN`, `MMS_DICTIONARY_DIR`, `MULTIAI_LIBRAS_NEURAL_PATH` e `PYTHON`.

Execute no PowerShell, na raiz do repositório:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\setup-libras-environment.ps1 -BlenderExe "C:\Program Files\Blender Foundation\Blender 4.2\blender.exe"
```

Se o Blender estiver em outro local, informe o caminho real de `blender.exe`. O script exige Blender 4.2.23, conforme a versão documentada pelo MMS-Player. Reinicie o MultiAI depois da configuração para que o backend recarregue o `.env`.

O instalador não baixa nem instala o dicionário de sinais: esse pacote é separado e precisa ser verificado quanto à língua, licença e compatibilidade do rig. O diretório vazio não habilita renderização.

## Modelo neural português → glosa Libras

O checkpoint-base `google/mt5-small` é um modelo multilíngue pré-treinado, licenciado Apache 2.0. Ele **não é um tradutor de Libras pronto**. O script `tools/libras/train_libras_neural.py` faz o ajuste fino a partir de um corpus paralelo revisado.

CSV obrigatório:

```csv
pt-br,libras-gloss,split,signer_id
```

Cada linha precisa conter uma frase/expressão em português, sua sequência de glosas revisada, o split e um `signer_id` pseudônimo. `split` aceita `train`, `validation` ou `test`. O treino exige pelo menos 10 pares e amostras em todos os três conjuntos. O script bloqueia qualquer `signer_id` repetido entre splits; cada partição precisa conter pessoas sinalizantes distintas. Isso evita vazamento de identidade e exige uma amostra de dados diversificada.

Com o corpus pronto:

```powershell
$data = ".\data\libras\ptbr-libras-parallel.csv"
$python = ".\data\libras\neural-venv\Scripts\python.exe"
& $python .\tools\libras\train_libras_neural.py --dataset $data --output .\models\libras-neural --epochs 8 --batch-size 2
```

O script produz `models/libras-neural/checkpoint` e `model-manifest.json`, incluindo sacreBLEU, chrF e perda de teste. O backend reconhece o checkpoint, mas mantém `humanReview.status=not_evaluated`. A tradução continua marcada como experimental até aprovação por pelo menos duas pessoas revisoras independentes, incluindo pessoa surda nativa e profissional fluente. O endpoint de revisão exige métricas e ao menos 100 amostras de teste.

Os vídeos didáticos com sinais isolados, por si sós, não constituem automaticamente um corpus paralelo de frases em português e glosas. O dataset do mT5 deve conter pares alinhados, não apenas arquivos de vídeo ou palavras soltas.

## Blender e MMS-Player

O MMS-Player oficial é clonado de `https://github.com/DFKI-SignLanguage/MMS-Player`. O backend chama `main.py` no modo background, com `--source-mms-file`, `--dictionary-dir`, `--use-relative-time`, `--export-mp4` e `--export-preview-json`.

O MMS Player é distribuído sob GPL-3.0 e se declara um protótipo de pesquisa, não um sistema pronto para produzir vídeos de língua de sinais com qualidade linguística certificada. A própria documentação recomenda Blender 4.2.23 LTS e alerta que uma versão 4.2.1 apresenta problema no render em background.

## Dicionário de animações Libras

Não há dicionário Libras instalado por esta configuração. O pacote de dicionário publicado junto ao MMS-Player precisa ter sua língua e seus direitos verificados antes de qualquer uso; não presuma que um dicionário de outra língua de sinais seja Libras.

Para habilitar a renderização, prepare:
1. Um diretório `MMS_DICTIONARY_DIR` com os arquivos de dicionário compatíveis com MMS-Player.
2. Um manifesto `data/libras/animation-manifest.json` (ou o caminho em `MULTIAI_LIBRAS_ANIMATION_MANIFEST_PATH`) com `language=pt-BR-LIBRAS`, `rigProfile=multiai-upper-body-v1`, licença, fonte, atribuição, confirmação dos direitos de uso e adaptação para a finalidade declarada; comercialização e redistribuição só quando também autorizadas, e mapeamentos revisados `gloss → mmsGloss`.
3. Os clipes/entradas MMS correspondentes às glosas realmente existentes no dicionário.

O manifesto é importado por `POST /api/libras/animation-manifest`. A validação do servidor exige direitos explicitamente confirmados e pelo menos um mapeamento. O preflight verifica Blender 4.2.23, `main.py`, diretório preenchido e manifesto com direitos e mapeamentos. Ainda é necessário validar que cada `mmsGloss` existe de fato no dicionário e que o movimento representa Libras corretamente.

Não crie mapeamentos fictícios só para liberar o botão. Sem dicionário e manifesto válidos, a renderização permanece bloqueada.

## Estado e diagnósticos

Consulte `GET /api/libras/status` após autenticar a sessão. A resposta mostra separadamente estado do corpus textual, checkpoint neural, Blender/MMS e manifesto de animações.

## Licenças e uso

- mT5-small: Apache 2.0 no repositório/model card da Google.
- MMS-Player: GPL-3.0; respeite a licença ao redistribuir o software.
- Dicionário/avatares/clipes: licença independente; a licença do MMS-Player não concede direitos sobre esses assets.
- Conteúdo Libras: exige revisão por pessoas surdas nativas e profissionais fluentes; métricas automáticas não substituem avaliação linguística.
