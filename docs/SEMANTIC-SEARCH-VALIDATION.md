# Validação de embeddings e busca semântica

O índice vetorial cobre conversas/mensagens, memórias, cenas, storyboards, personagens, roteiros, arquivos/documentos, ativos, histórico de geração/edição, versões de timeline e eventos do projeto. Ele é atualizado automaticamente após cada mutação persistida em `projectData.sync`, `appendEvent` ou criação de projeto. Exclusões sincronizadas removem os chunks ausentes; a exclusão de um projeto remove seus vetores e metadados. A indexação continua incremental por hash e usa a identidade/revisão do checkpoint como chave de modelo.

## Checkpoints reais

Configure o modelo no servidor:

- GGUF/llama.cpp: `MULTIAI_GGUF_EMBEDDING_MODEL=<id-importado>`
- Hugging Face Transformers ou SentenceTransformers: `MULTIAI_TRANSFORMERS_EMBEDDING_MODEL=<id-registrado>`

Reinicie o servidor para carregar o modelo configurado e executar a reindexação necessária. A aplicação não baixa automaticamente checkpoints para esse teste.

Para executar uma validação real ponta a ponta, mantenha o servidor ativo e configure:

- `MULTIAI_TEST_PROJECT_ID`: projeto existente com registros indexáveis.
- `MULTIAI_TEST_EMBEDDING_ENGINE`: `gguf` ou `transformers`.
- `MULTIAI_TEST_EMBEDDING_MODEL`: ID local do checkpoint já importado/registrado.
- Opcional: `MULTIAI_TEST_BASE_URL`, `MULTIAI_EMBEDDING_TEST_QUERY`, `MULTIAI_EMBEDDING_TEST_POSITIVE`, `MULTIAI_EMBEDDING_TEST_NEGATIVE`.

Execute `npm run test:real-embeddings`. O teste chama o endpoint real de embeddings, valida dimensão e finitude dos vetores, compara uma paráfrase com texto não relacionado, solicita reindexação e confirma que a busca usa vetores. Para validar os dois runtimes, repita o comando para cada engine/checkpoint. Esse teste não usa mocks.

## Recuperação e limites

Os testes unitários `server/vector-index.test.mjs` cobrem indexação incremental, remoção, troca de modelo e isolamento do cache por modelo, persistência, migração, recuperação de arquivo corrompido e as coleções de storyboard/documentos/histórico. A recuperação semântica do contexto usa `js-tiktoken` quando disponível e fallback conservador por caracteres, com orçamento de tokens explícito; a resposta inclui o método de contagem.
