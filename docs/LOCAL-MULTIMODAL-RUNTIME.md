# Runtime multimodal local do Multi IA

O backend unifica tarefas locais por meio de `server/multimodal-runtime.mjs`. Ele coordena o runtime llama.cpp para LLMs GGUF e o runtime faster-whisper já utilizado pelo Studio de legendas. As rotas locais não encaminham conteúdo para provedores externos.

## Modalidades

| Modalidade | Implementação | Requisito |
|---|---|---|
| Chat | llama.cpp / llama-server | Modelo GGUF de geração de texto |
| Visão | llama.cpp com `--mmproj` | Modelo multimodal compatível + projetor mmproj GGUF correspondente |
| Embeddings | llama.cpp com `--embedding --pooling mean` | Modelo GGUF treinado para embeddings |
| Áudio de entrada | faster-whisper + FFmpeg | Runtime local de legendas instalado e mídia no armazenamento do projeto |
| Agentes | Planejamento com LLM local; agente de edição criativa integrado | Modelo de chat local; aprovação humana antes de aplicar operações |

A síntese de voz (TTS) local não é fornecida por este runtime. Recursos de geração de voz existentes permanecem em seus respectivos adaptadores.

## Instalação e seleção de modelos

1. Configure `MULTIAI_LLAMA_SERVER_PATH` para o executável `llama-server` instalado para a plataforma.
2. Importe o modelo GGUF pelo painel Runtime nativo de LLMs.
3. Para visão, registre o projetor compatível no painel, informando o mesmo ID do modelo LLM e o caminho do arquivo mmproj GGUF.
4. Para embeddings locais, configure `MULTIAI_GGUF_EMBEDDING_MODEL=<id-do-modelo>` no ambiente do backend. O modelo precisa ter sido treinado para embeddings; um modelo de chat comum não se torna um modelo de embeddings por ativar a flag.
5. Para transcrição, instale o runtime faster-whisper e FFmpeg no Studio de legendas.

O backend mantém um modelo carregado por vez no processo llama-server. Trocar entre chat, visão e embeddings descarrega o processo anterior e inicia o novo modo. Se o mesmo GGUF for usado em mais de uma tarefa, haverá recarga ao alternar. O índice vetorial mantém o identificador do modelo de embedding; ao trocar o modelo, execute a reindexação do projeto para evitar misturar dimensões ou espaços vetoriais.

## API local

- `GET /api/local-ai/multimodal/status`: estado do runtime, áudio e capacidades.
- `POST /api/local-ai/chat`: chat local; corpo com `model` e `messages`.
- `POST /api/local-ai/vision`: chat multimodal; mensagens podem conter partes `text` e `image_url` com data URLs PNG, JPEG ou WebP.
- `POST /api/local-ai/embeddings`: vetores locais; corpo com `input` e, opcionalmente, `model`.
- `POST /api/local-ai/audio/transcriptions`: inicia transcrição local de uma mídia já armazenada; retorna um job.
- `POST /api/local-ai/agents/plan`: gera plano estruturado de ferramentas sem executá-las; o resultado exige aprovação humana.
- `POST /api/local-ai/gguf/projector`: registra um projetor multimodal GGUF para um modelo registrado.

## Segurança e limites

- O llama-server escuta somente em `127.0.0.1`.
- O backend valida o cabeçalho GGUF, o SHA-256 dos arquivos importados e os limites de tamanho de entrada.
- Imagens enviadas ao runtime local ficam no processo local; use apenas formatos de imagem aceitos pela rota.
- A rota de transcrição aceita somente IDs de projeto/mídia existentes e verifica o MIME do objeto.
- O planejador de agentes não executa ferramentas. Alterações de projeto, timeline e geração de mídia continuam sujeitas à aprovação humana.
- A capacidade real depende da arquitetura do modelo, do projetor, da versão do llama.cpp, da memória disponível e do suporte de GPU/driver. A integração de API não substitui testes de inferência com checkpoints reais.
