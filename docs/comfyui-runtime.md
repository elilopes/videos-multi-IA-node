# Runtime interno do ComfyUI

O MultiAI Film Studio usa uma instalação gerenciada do ComfyUI como runtime principal e mantém uma instalação externa como fallback opcional.

## Runtime gerenciado

- API local reservada: `http://127.0.0.1:8189`.
- O código é baixado do repositório oficial `Comfy-Org/ComfyUI` em ZIP; Git não é necessário.
- No Windows x64, o instalador baixa o instalador oficial do Python 3.13.17, valida a assinatura Authenticode da Python Software Foundation e instala o Python em `.multiai-runtime/python`.
- O instalador não altera o PATH do Windows nem a instalação de Python já existente no usuário.
- As dependências ficam em `venv`, dentro da pasta gerenciada do ComfyUI. Se existir um ambiente virtual legado baseado no Python do sistema, ele é renomeado como backup `venv.legacy-backup-*` antes da migração; o conteúdo antigo não é apagado.
- O instalador detecta GPUs NVIDIA por `nvidia-smi` e escolhe o índice PyTorch pela capacidade CUDA informada pelo driver: cu130 para compute capability 7.5+, cu128 para 6.x e cu118 para gerações anteriores. Sem NVIDIA detectada, instala PyTorch CPU.
- Depois instala `requirements.txt` do ComfyUI, instala os nós MultiAI e valida Torch/TorchVision.
- Modelos/checkpoints de geração não são baixados automaticamente por essa etapa. Eles permanecem sob controle do gerenciador de modelos e do usuário.

O diretório do runtime é definido por `MULTIAI_COMFYUI_PATH`; `MULTIAI_COMFYUI_INTERNAL_PATH` adiciona um diretório alternativo de instalação gerenciada para detecção. A porta pode ser alterada com `MULTIAI_COMFYUI_INTERNAL_URL`.

## Fallback externo

- Por padrão, o fallback fica desativado.
- O endereço inicial detectado é `http://127.0.0.1:8188`.
- A detecção consulta `/system_stats` e verifica o formato de resposta do ComfyUI; não instala, modifica ou inicia a instalação externa.
- Quando habilitado, o fallback só recebe novos jobs se o runtime interno estiver indisponível.
- O backend registra o runtime que aceitou cada `prompt_id` e mantém a afinidade das consultas de histórico, fila e arquivos de saída. Esse registro é persistido por até 24 horas, evitando que um job externo seja consultado por engano no runtime interno após uma recuperação ou reinicialização do backend.
- O MultiAI nunca reenvia automaticamente um job que já foi submetido.

Servidores externos remotos exigem HTTPS e a configuração explícita `MULTIAI_COMFYUI_ALLOW_REMOTE=true` no backend.

## Limites atuais

O provisionamento autônomo de Python e dependências está implementado para Windows x64. Em Linux/macOS, esta etapa usa uma instalação já existente/configurada; o provisionamento autônomo nesses sistemas ainda não está habilitado. Em Windows, a detecção automática de aceleração nesta versão cobre NVIDIA; sem NVIDIA, o instalador seleciona CPU. A compatibilidade de CUDA também depende do driver instalado.

## Licença do upstream

O código do ComfyUI é obtido do repositório oficial em tempo de instalação, sem incorporar uma cópia modificada ao bundle do MultiAI. O upstream é licenciado sob GNU GPL v3; o arquivo LICENSE e os avisos originais são mantidos no diretório baixado. Consulte as obrigações da GPL-3.0 antes de redistribuir uma instalação combinada ou modificada.


## PyTorch GPU detection and CPU fallback

The managed runtime probes the **actual PyTorch installation**, not just the operating-system GPU inventory. It checks CUDA (including compatible NVIDIA/ROCm builds), Apple MPS and Intel XPU through PyTorch APIs. The result includes the active backend, device name, available devices and CUDA device memory when PyTorch exposes it. Probe results are cached briefly to avoid repeatedly importing PyTorch during status refreshes.

ComfyUI starts without the `--cpu` flag only when the installed PyTorch reports a usable accelerator. If no compatible GPU backend is available, it starts with `--cpu`; the runtime status and diagnostics explicitly report CPU mode. A GPU listed by Windows or a driver utility is not considered usable by PyTorch until this runtime probe succeeds.

**Mobile limitation:** a mobile browser is an interface, not a PyTorch execution runtime. Browser GPU APIs (including WebGPU) do not make a PyTorch CUDA/MPS/XPU device available to the Python process. Hardware is therefore reported for the machine hosting the ComfyUI/Python backend. Android/iOS browser sessions use the configured backend; this release does not provision ComfyUI/PyTorch directly on Android or iOS. A phone running a compatible external Python/ComfyUI service can be connected as a remote server, subject to the server's own PyTorch support.

## Official visual editor

The ComfyUI tab named **Editor visual** embeds the official visual frontend served by the configured ComfyUI instance. It retains the upstream node graph, typed sockets, connections, node widgets, workflow loading/saving and queue controls rather than translating the editor into a separate MultiAI imitation. The iframe connects to the ComfyUI origin, so the official frontend establishes its native WebSocket connection at `/ws` for execution progress and events. Use an address reachable from the browser device; for remote HTTPS deployments, configure HTTPS/WSS. A remote API key stored only in the MultiAI backend is not exposed to the iframe; servers that require browser-side authentication must provide their own supported frontend authentication.

The existing MultiAI workflow library and API-format execution remain available as separate integrated workflows. The embedded editor does not replace project history or the MultiAI routing layer.


### Same-origin editor gateway

For the managed internal runtime (port 8189), the visual editor is served through `/api/comfyui/editor/` on the MultiAI origin. The Node backend proxies the upstream HTML, CSS, JavaScript, static assets and ComfyUI API requests, rewriting root-relative frontend asset URLs into the editor mount. The frontend derives its API base path from the iframe URL, so its API calls stay under this mount. The WebSocket upgrade at `/api/comfyui/editor/ws` is authenticated against the MultiAI session, origin-checked, and tunneled to the selected ComfyUI runtime's native `/ws` endpoint. The backend injects the ComfyUI API key from the encrypted credential vault; it is never placed in the iframe URL or browser JavaScript.

The proxy accepts only the fixed editor mount and rejects traversal, encoded query/fragment separators and unsupported WebSocket paths. It preserves the routing affinity for both legacy ComfyUI routes and the newer `/api/history`, `/api/view`, `/api/queue` routes. The legacy API proxy remains available for MultiAI workflow execution.

When the user selects a separately configured remote ComfyUI URL or a local server on a different port, the editor continues to open that configured URL directly; that server must be reachable from the browser and provide its own frontend authentication as needed. The same-origin gateway currently targets the MultiAI-managed runtime/fallback routing, not arbitrary per-user remote endpoints.


## Preferências de inicialização e seleção do runtime

Na aba ComfyUI, o usuário pode declarar se já existe uma instalação ComfyUI iniciada no computador e informar seu endereço. Quando essa opção está marcada, o roteador prioriza a instalação existente enquanto sua API estiver respondendo; se ela ficar indisponível, o runtime interno/fallback segue as regras configuradas. A declaração não substitui a verificação real de `/system_stats`.

A opção **configurar automaticamente e iniciar o runtime interno** fica desativada por padrão. Ao selecionar **Não**, o backend não provisiona nem inicia o runtime por conta própria; os botões manuais de instalar, iniciar e parar continuam disponíveis na interface. Quando habilitada, o backend Node verifica a instalação gerenciada ao iniciar; se estiver ausente, provisiona ComfyUI, Python e dependências suportadas, e inicia o servidor. Isso pode consumir bastante espaço em disco, memória, rede e tempo de CPU/GPU. O processo ocorre no computador que hospeda o backend Node, não no dispositivo que apenas acessa a interface pelo navegador. Os modelos/checkpoints continuam fora da instalação automática.


## Conversão de workflows visuais e entradas de mídia

O conversor consulta `/object_info`, preserva o JSON visual original e só envia o prompt quando nós, widgets, conexões, slots e tipos de socket passam na validação. Valores COMBO fora das opções do servidor continuam bloqueados, exceto quando a entrada está explicitamente mapeada para um arquivo que será enviado na mesma execução.

No painel de execução do projeto:
- Imagens e máscaras usam o endpoint padrão `/upload/image`.
- Vídeos têm adaptadores explícitos para `VHS_LoadVideo.video` e `VHS_LoadVideoFFmpeg.video`.
- Áudios têm adaptador explícito para `VHS_LoadAudioUpload.audio`.
- Cada arquivo precisa de um mapeamento `nodeId.inputName=nome-do-arquivo`; caminhos retornados pelo upload, incluindo subpastas, são preservados.
- Outros custom nodes não são tratados como compatíveis por suposição. Eles precisam de um adaptador específico, e o painel interrompe a execução antes de enviar um grafo incompleto.

**Subgrafos:** o conversor expande recursivamente definições aninhadas em qualquer nível até o limite de segurança de 64 níveis e 50.000 nós expandidos. Cada instância recebe IDs de nós isolados; conexões entre instâncias irmãs, entradas/saídas expostas, passthrough direto entre uma entrada e uma saída virtual, valores literais de entradas não conectadas e saídas encadeadas são recompostos antes da validação do grafo final. Cadeias de passthrough entre subgrafos irmãos são resolvidas recursivamente até uma saída concreta, incluindo cadeias com múltiplas instâncias e fan-out para vários destinos. Ciclos entre instâncias são detectados e bloqueados com diagnóstico `recursive_passthrough_chain`. A resolução também possui limite de 256 saltos para impedir cadeias patológicas. Os testes automatizados cobrem uma cadeia com três instâncias irmãs e fan-out para múltiplos destinos, além de um ciclo entre duas instâncias. Quando a cadeia termina em valor literal sem saída de nó, o valor é propagado para entradas internas; uma saída externa ligada a literal é bloqueada porque o formato `/prompt` exige uma saída de nó. Referências circulares, profundidade excessiva, excesso de nós, definições incompletas, portas inválidas e conexões quebradas geram diagnósticos e bloqueiam o envio. Widgets promovidos (`proxyWidgets`) são resolvidos pela ordem serializada dos pares `[nodeId, widgetName]`, que é a ordem correspondente a `widgets_values` da instância; a lista `definition.widgets` é tratada como metadado descritivo, não como autoridade para reordenar valores. O conversor aceita `proxyWidgets` como array e também a forma JSON em string encontrada em workflows legados, valida mapeamentos malformados/duplicados e aplica valores pelo nome sem depender da ordem de widgets do nó interno. Em subgrafos aninhados, o valor é encaminhado pela ordem de `proxyWidgets` da instância filha, usando metadados da definição como fallback. Casos sem alvo ou valor resolvível geram diagnóstico explícito e bloqueiam o envio. A normalização também aceita os formatos de exportação 0.4 e o graph-document atual (schema version 1): definições em `definitions.subgraphs` como array ou mapa por ID; referências de instância por UUID no campo `type` ou por `subgraphs` como array/mapa; conexões em tuplas LiteGraph ou objetos com `origin_id`, `origin_slot`, `target_id`, `target_slot`; coleções vazias opcionais omitidas; e valores nomeados em `widgets_values_named`. Para os formatos atuais, os limites virtuais são identificados por `inputNode.id` e `outputNode.id` (normalmente `-10` e `-20`); os aliases legados `inputs` e `outputs` continuam aceitos. A interface `inputs`/`outputs` pode estar ausente quando vazia. Os nós internos são clonados antes da aplicação dos valores da instância, evitando modificar o documento de origem durante a conversão. Os testes de compatibilidade usam as estruturas publicadas pelo Comfy-Org: [blueprint oficial](https://github.com/Comfy-Org/workflow_templates/blob/main/docs/BLUEPRINTS.md), [fixture oficial de subgrafos aninhados](https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/src/lib/litegraph/src/__fixtures__/nestedSubgraphProxyWidgets.ts) e [contrato de serialização atual](https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/packages/graph-model/src/serialisation.ts). A expansão é uma conversão para o formato de execução e não altera o JSON visual original salvo na biblioteca.

## Inventário dinâmico de nós (Etapa 5.1)

O backend consulta `/object_info` no runtime selecionado pelo roteador ComfyUI e normaliza o catálogo sem manter uma lista fixa de classes. O endpoint `GET /api/comfyui/nodes/catalog` aceita `search`, `category`, `page`, `pageSize` (máximo 100) e `refresh=1`. O cache é isolado por runtime/URL, tem validade padrão de 60 segundos e, se o runtime ficar indisponível, pode apresentar o último inventário válido explicitamente marcado como desatualizado.

Cada entrada registra classe, nome de exibição, categoria ComfyUI original, módulo, descrição, entradas obrigatórias/opcionais, widgets, opções COMBO, defaults, limites, `forceInput`, tipos de socket e saídas. O schema original é preservado para não descartar tipos dinâmicos e metadados específicos de custom nodes. A classificação MultiAI (imagem, vídeo, áudio, máscara, controle, pós-processamento, modelos, utilitários e outros) é heurística baseada em classe, categoria, descrição e tipos; não substitui a semântica declarada pelo custom node.

O endpoint `POST /api/comfyui/nodes/diagnose` recebe `{ workflow, format }` e compara as classes do workflow visual ou API com o inventário ativo. Retorna as classes ausentes e os IDs dos nós afetados, com orientação para localizar o pacote responsável. Se não houver resposta atual do runtime e nenhum cache válido, o endpoint retorna indisponibilidade em vez de afirmar que os nós estão ausentes.

A interface ComfyUI apresenta busca, filtro por categoria, contagens e detalhes de entradas/saídas. Na biblioteca de workflows há uma ação para verificar classes ausentes antes da execução. A consulta do inventário não instala custom nodes nem altera workflows.
