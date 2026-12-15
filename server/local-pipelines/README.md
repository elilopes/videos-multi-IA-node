# Adaptadores de pipelines nativos locais

O runtime nativo é um contrato de plugin para executar o pipeline oficial de cada família sem ComfyUI. Um modelo só será considerado pronto quando o adaptador específico estiver instalado, os pesos forem encontrados e a validação do ambiente passar.

## Estrutura

Crie um diretório por ID registrado em `server/local-video-runtime.mjs`:

```
server/local-pipelines/<model-id>/
  pipeline.py
  requirements.txt
```

- `requirements.txt`: versões fixas e compatíveis com a implementação oficial. Não use intervalos flutuantes em produção.
- `pipeline.py`: deve expor `generate(payload: dict)`. O payload inclui `modelId`, `runtime`, `prompt`, `durationSeconds`, `sourceImage`, `referenceImages`, resolução, proporção e `outputPath`.
- O adaptador deve gravar um MP4 em `payload["outputPath"]`; se falhar, lance uma exceção com mensagem acionável.
- Não baixe ou execute código arbitrário fornecido pelo usuário. Os adaptadores devem ser código versionado e revisado no repositório.
- Pesos devem ficar em `modelos/<model-id>/`. Opcionalmente, inclua `multiai-model.json` com `{"revision":"<commit-ou-tag>","files":[{"path":"weights.safetensors","sha256":"<sha256>"}]}`. O backend valida os hashes declarados.

O instalador cria ambientes separados em `data/local-ai/venvs/diffusers` e `data/local-ai/venvs/native`, grava `multiai-runtime-lock.json` com versões fixadas e executa `pip check`.

## Limites atuais

O contrato e a infraestrutura de execução/validação estão implementados. Adaptadores nativos específicos ainda precisam ser adicionados individualmente para cada modelo; não existe fallback automático para um pipeline diferente. O catálogo marca Diffusers como selecionável somente para CogVideoX e Stable Video Diffusion, cujas classes são chamadas pelo worker genérico atual. A execução desses pipelines ainda depende de pesos compatíveis, GPU/memória e teste real.
