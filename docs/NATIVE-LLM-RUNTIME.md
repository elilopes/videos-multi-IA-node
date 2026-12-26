# Runtime nativo de LLMs GGUF

O Multi IA executa modelos GGUF localmente por meio de um processo filho gerenciado do llama.cpp (llama-server). Não é necessário instalar nem iniciar Ollama.

## Recursos

- Importação de arquivos .gguf locais para data/models/gguf (ou MULTIAI_GGUF_PATH).
- Registro com ID estável, nome, versão informada, versão do formato GGUF, contagens do cabeçalho, quantização identificada pelo nome do arquivo e SHA-256.
- Validação estrutural do cabeçalho e integridade do arquivo antes de carregar.
- Versionamento do registro por ID; o hash identifica exatamente os pesos registrados.
- Carregamento de um modelo por vez, servidor limitado a 127.0.0.1, descarregamento e encerramento do processo.
- API local compatível com OpenAI Chat Completions para inferência gerenciada.

## Preparação do backend

Instale uma distribuição compatível do llama.cpp que forneça llama-server e configure:

- MULTIAI_LLAMA_SERVER_PATH: caminho absoluto do executável (ou nome disponível no PATH).
- MULTIAI_GGUF_PATH: diretório opcional da biblioteca GGUF.

O runtime não instala binários nativos automaticamente nem baixa pesos sem solicitação. Isso evita baixar executáveis incompatíveis com CPU/GPU/driver. O backend llama.cpp deve ser compilado/selecionado para a plataforma e aceleração desejadas (CUDA, Vulkan, Metal ou CPU).

## Endpoints

- GET /api/local-ai/runtime — estado do runtime e modelos.
- POST /api/local-ai/gguf/import — { "sourcePath": "C:/models/model-Q4_K_M.gguf", "id": "model-q4", "name": "Model Q4", "modelVersion": "1.0" }.
- GET /api/local-ai/gguf/models — biblioteca registrada.
- POST /api/local-ai/gguf/:id/validate — valida hash e cabeçalho.
- POST /api/local-ai/gguf/:id/load — carrega modelo; aceita contextSize e gpuLayers.
- POST /api/local-ai/gguf/unload — descarrega e encerra o processo.
- POST /api/local-ai/chat — { "messages": [{ "role": "user", "content": "..." }] }.

A importação recebe um caminho local acessível ao processo Node; em instalações remotas/contêineres, esse caminho pertence ao host do backend, não ao navegador. Q4/Q5/Q8 são propriedades dos pesos já quantizados: o runtime detecta o rótulo no nome do arquivo, mas não altera a precisão nem converte pesos automaticamente. A quantização real é preservada no próprio GGUF e validada por hash.

## Segurança e limites

- O servidor filho escuta somente em loopback; nunca exponha llama-server diretamente na rede.
- Um modelo pode consumir muita RAM/VRAM; valide a máquina e o tamanho do contexto antes de carregar.
- O runtime confirma o contêiner GGUF, não certifica arquitetura/tokenizer nem qualidade semântica. llama.cpp verifica compatibilidade ao carregar.
- Não há suporte a Ollama nem dependência de sua API.
