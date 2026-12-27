# Contratos de IA — v1

Contratos independentes de HTTP, Tauri IPC, Node.js, navegador e sistema operacional. AiTaskRequestV1 define requestId idempotente, tarefa multimodal, provedor/modelo, parâmetros, contexto e modo sync/job. AiTaskResponseV1 normaliza estado, texto/embeddings/mídia, job, uso e erro. ProviderHttpRequestV1/ProviderHttpResponseV1 descrevem transporte autenticado; a credencial é resolvida no cofre do host e nunca integra o payload.

Regras: não converter timeout em sucesso; não inventar progresso; erros não expõem credenciais; jobs usam estados enumerados; dados grandes devem usar referências de mídia; mudanças incompatíveis criam v2. Schemas normativos: task-request.schema.json e task-response.schema.json.
