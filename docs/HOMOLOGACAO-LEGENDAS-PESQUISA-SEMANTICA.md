# Homologação real: legendas e pesquisa semântica

Esta homologação separa contratos automatizados de inferência real. Testes com embeddings determinísticos, serviços mockados, fixtures e verificações estáticas **não** contam como inferência real nem como homologação ponta a ponta.

## 1. Legendas — fluxo real

Pré-requisitos:
- Servidor MultiAI em execução e acessível em `MULTIAI_TEST_BASE_URL`.
- Projeto de teste existente em `MULTIAI_TEST_PROJECT_ID`.
- Arquivo de áudio/vídeo real em `MULTIAI_TEST_MEDIA_PATH`.
- Python 3.10, 3.11 ou 3.12 e acesso à rede para instalar faster-whisper, se necessário.
- FFmpeg disponível no host.

Execução (instalação real habilitada):
```bash
MULTIAI_TEST_BASE_URL=http://127.0.0.1:3000 \
MULTIAI_TEST_PROJECT_ID=projeto-de-teste \
MULTIAI_TEST_MEDIA_PATH=/caminho/para/amostra.wav \
MULTIAI_TEST_INSTALL_RUNTIME=1 \
npm run test:real-subtitles
```

O teste executa upload HTTP real, verifica a instalação do faster-whisper/FFmpeg, cria e cancela um job, executa transcrição real, consulta o job até estado terminal, baixa os assets persistidos e valida o conteúdo SRT/VTT. O teste falha se o job não terminar em `succeeded`, se o cancelamento não resultar em `cancelled` ou se os arquivos não puderem ser recuperados.

## 2. Pesquisa semântica — embeddings reais

Pré-requisitos:
- Servidor em execução com engine GGUF ou Transformers e checkpoint de embeddings configurado.
- Projeto de teste populado com conteúdo semanticamente pesquisável.
- `MULTIAI_TEST_PROJECT_ID`, `MULTIAI_TEST_EMBEDDING_ENGINE` e `MULTIAI_TEST_EMBEDDING_MODEL` configurados.
- O modelo informado deve ser exatamente o checkpoint ativo no servidor.

Execução:
```bash
MULTIAI_TEST_BASE_URL=http://127.0.0.1:3000 \
MULTIAI_TEST_PROJECT_ID=projeto-de-teste \
MULTIAI_TEST_EMBEDDING_ENGINE=transformers \
MULTIAI_TEST_EMBEDDING_MODEL=modelo-ativo \
npm run test:real-embeddings
```

O teste compara embeddings de paráfrase e texto não relacionado, solicita reindexação do projeto e consulta o endpoint de pesquisa. Agora exige `vectorAvailable=true` e estratégia `hybrid-semantic-rerank`; fallback lexical não é aceito como sucesso semântico.

## 3. Classificação dos resultados

| Classificação | Critério |
|---|---|
| Aprovado | Execução real concluída e verificações de ponta a ponta satisfeitas. |
| Falho | O teste iniciou com dependências e dados válidos, mas uma asserção ou operação falhou. |
| Bloqueado por dependências | Faltam servidor, projeto, mídia, checkpoint, runtime, FFmpeg, Python compatível ou configuração. |
| Não executado | Não houve tentativa de execução real nesta sessão/CI. |

## 4. Limites do CI padrão

O workflow Build executa testes de contrato, persistência e runtime com fixtures e valida a sintaxe dos scripts reais. Ele não possui credenciais, projeto de teste, mídia de referência ou checkpoint de embeddings provisionados. Portanto, esses testes padrão não aprovam inferência real. A homologação real deve ser executada no ambiente configurado acima e seu JSON de saída deve ser anexado ao registro de release.

Não reutilize resultados de testes simulados para preencher a categoria “Aprovado” da homologação real.
