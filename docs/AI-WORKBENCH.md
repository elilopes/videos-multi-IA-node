# AI Workbench — Personas, Crew Mode, Split Chat e Agent Studio

O AI Workbench é uma área por projeto do MultiAI Film Studio. Todos os registros usam projectId e são sincronizados pelo backend central Node com o snapshot do projeto.

## Personas

Cada projeto recebe sete personas iniciais editáveis: Roteirista, Analista de roteiro, Diretor cinematográfico, Diretor de arte, Supervisor de continuidade, Engenheiro de prompts e Produtor técnico. O usuário pode criar, editar e excluir personas, configurar instruções de sistema e escolher provedor/modelo preferencial. Sem preferência explícita, a persona utiliza o roteador de modelos.

## Crew Mode

Crie equipes com personas existentes e escolha um coordenador. Uma rodada Crew envia a mesma solicitação aos agentes em sequência. Cada agente recebe o contexto do projeto e as contribuições anteriores. A rodada só ocorre quando o usuário a inicia e fica registrada no histórico Agent Runs.

## Split Chat

Envia o mesmo prompt em paralelo aos provedores de texto habilitados: OpenAI, Gemini, Claude e OpenAI-compatible/Ollama/LM Studio. As respostas, latência e erros são exibidos lado a lado e salvos como comparação do projeto. O sistema não inventa resultados para provedores desativados ou sem credenciais.

## Agent Studio

O coordenador cria um plano de duas a seis tarefas, vinculadas a personas da equipe. O plano permanece em rascunho até o usuário clicar em Aprovar e executar. As tarefas são executadas em sequência; resultados anteriores são fornecidos às etapas seguintes. Cada etapa registra provedor e modelo efetivos. Falhas interrompem a execução e preservam resultados parciais.

Quando o plano contém um prompt de vídeo, o usuário pode revisá-lo e enviá-lo explicitamente ao orquestrador de vídeo existente. A primeira integração oferece Kling 4.0 e Runway Gen-4.5 em modo manual. O job é associado ao projeto e à biblioteca de vídeos; o Agent Studio não declara a geração concluída antes do estado informado pelo orquestrador.

## Roteamento de modelos

- Manual: tenta primeiro o provedor preferencial do projeto; o fallback para outros provedores habilitados pode ser desativado.
- Automático: respeita o provedor preferencial da persona, quando habilitado, e depois classifica os provedores habilitados por histórico local de latência e falhas recentes.
- O histórico de saúde do roteador é armazenado no navegador; não contém credenciais.
- O identificador do modelo é registrado por resposta/etapa. Para OpenAI-compatible, usa o modelo definido na configuração do provedor, com possibilidade de sobrescrita por persona.
- A disponibilidade efetiva depende de credenciais válidas no cofre Node e da disponibilidade do serviço. Provedor habilitado na interface não significa que a credencial esteja válida.

## Persistência e segurança

As coleções personas, crews, comparisons e agentRuns foram adicionadas à sincronização central de projeto. O servidor recebe registros do projeto autenticado e armazena-os no repositório central de dados. Credenciais nunca são copiadas para esses registros; as chamadas passam pelo endpoint autenticado de provedores, que usa o cofre de credenciais do backend.

As respostas dos agentes são propostas e resultados de análise. Não alteram automaticamente personagens, memórias permanentes, ativos, cenas ou workflows. A geração de vídeo é uma ação separada que exige clique explícito do usuário.

## Limites atuais

- Provedores de texto integrados ao Workbench: OpenAI, Gemini, Claude e OpenAI-compatible.
- Comparação Split Chat usa chamadas paralelas independentes, não uma competição com votação automática.
- O roteador de texto usa saúde/latência observadas; ainda não calcula preço por token nem faz benchmark automático de qualidade.
- A geração de vídeo é encaminhada aos adaptadores existentes do orquestrador; nesta primeira interface, os destinos diretos são Kling e Runway. A compatibilidade e os limites de cada conta/modelo continuam valendo.
- Não há execução de código arbitrário por agentes nem ferramentas MCP genéricas habilitadas automaticamente.


## Permissões e ferramentas reais do estúdio

Cada persona possui permissões individuais, configuradas no editor de Personas. As permissões são persistidas no registro da persona e sincronizadas com o Node central. Personas antigas recebem, por compatibilidade, apenas permissões de consulta (project.inspect e project.search) até que o usuário habilite outras ferramentas.

| Ferramenta | Recurso real | Tipo de operação |
|---|---|---|
| project.inspect | Banco do projeto: cenas, personagens, roteiros, ativos, mídia gerada, vídeos, execuções ComfyUI, configurações de produção, sequências e eventos | Consulta |
| project.search | Busca lexical/vetorial do histórico central do projeto | Consulta |
| script.analyze | Endpoint existente /api/script-studio; salva análise estruturada em Roteiros | Análise persistida; aprovação individual obrigatória |
| script.import_assets | Serviço existente importScriptAssets; cria/reutiliza personagens e ativos e adiciona cenas ao storyboard | Alteração; aprovação individual obrigatória |
| storyboard.create_scenes | Store real de cenas do projeto e eventos da timeline | Alteração; aprovação individual obrigatória |
| library.create_assets | Store real projectAssets e eventos do projeto | Alteração; aprovação individual obrigatória |
| video.submit | Orquestrador existente /api/video-orchestrator/plan e /api/video-orchestrator/jobs; registra o vídeo em db.videos | Job externo; aprovação individual obrigatória |
| comfyui.submit | Workflow API e mapeamentos salvos em db.comfySettings; envia para a API /prompt do ComfyUI e registra em db.comfyRuns | Job local/remoto; aprovação individual obrigatória |

O coordenador pode incluir uma ferramenta por tarefa no plano JSON. O Agent Studio valida o ID da ferramenta contra o registro interno e verifica a permissão da persona antes de executá-la. Ferramentas somente de consulta são executadas após a aprovação do plano; qualquer ferramenta que persista análise, crie, importe ou envie jobs fica em estado aguardando aprovação e exige um segundo clique específico. O resultado real é anexado à tarefa e disponibilizado às etapas seguintes. Não existe execução de ferramentas arbitrárias sugeridas pelo modelo.

A análise de roteiro usa o provedor/modelo efetivo da persona por meio do backend existente e só persiste o documento após aprovação individual. A importação usa a análise salva mais recente quando não é fornecido um documentId. A criação de cenas e ativos valida a estrutura recebida, associa todos os registros ao projectId ativo, registra eventos e sincroniza o snapshot central. A ferramenta video.submit verifica os provedores Kling/Runway habilitados, planeja e envia o job ao orquestrador existente, registra o vídeo e sincroniza o projeto; o estado generating só é registrado após aceitação do job pelo serviço. A ferramenta comfyui.submit valida projeto/cena, workflow API, nó e entrada do prompt, aplica somente os mapeamentos configurados e envia o grafo à API /prompt; o prompt_id é salvo no histórico ComfyUI. A instância precisa estar acessível pelo navegador e aceitar a chamada CORS; a chave de API digitada apenas em memória no painel ComfyUI não é compartilhada com agentes. Os ativos duplicados são ignorados/reutilizados quando aplicável.

As permissões são restritivas por padrão: personas existentes e novas começam com consulta de projeto e pesquisa do histórico. O usuário deve habilitar explicitamente as ferramentas de análise, importação, storyboard ou biblioteca no editor da persona. A permissão não substitui a confirmação humana exigida por uma ferramenta mutável.


## Timeline e pós-produção assistidas por agentes

O Agent Studio também oferece ferramentas para o editor de sequência e montagem:

| Ferramenta | Operação | Aprovação |
|---|---|---|
| timeline.inspect | Consulta sequências, clipes, parâmetros de imagem/áudio e versões existentes | Não; somente leitura |
| timeline.edit | Atualiza a montagem completa de uma sequência: ordem e associação de clipes, duração, transições, brilho, contraste, saturação e ganho de áudio | Sim, por tarefa |
| timeline.restore_version | Restaura uma versão selecionada da sequência | Sim, por tarefa |

A persona precisa receber a permissão correspondente em seu editor. A ferramenta de edição valida se a sequência, as cenas e os vídeos pertencem ao projeto ativo e limita os valores dos parâmetros audiovisuais. Antes de aplicar qualquer edição, cria um snapshot imutável da sequência atual. A restauração também cria um checkpoint do estado que será substituído, de modo que a operação pode ser revertida sem apagar versões anteriores.

As versões são registradas no IndexedDB e sincronizadas na coleção `timelineVersions` do backend Node, permitindo recuperar o histórico em outros dispositivos após a sincronização do projeto. Cada registro guarda número da versão, sequência, clipes, motivo, origem (usuário/agente/restauração), persona responsável quando aplicável e timestamp. A execução mutável permanece sujeita a aprovação humana individual; a aprovação geral do plano não autoriza automaticamente alterações na timeline.

As operações cobrem os controles audiovisuais que já existem no editor. Elas não prometem renderização de efeitos/transições que o exportador WebM ainda não implemente: o pipeline atual aplica brilho, contraste, saturação, ganho de áudio e fade visual, enquanto dissolve/wipe permanecem descritores de montagem até que o renderizador ofereça esses efeitos.


## Exportação WebM, objetos e pós-produção sonora

O exportador WebM do editor renderiza as transições `dissolve` e `wipe` no canvas durante a reprodução dos clipes. A transição usa o último frame do clipe anterior como base visual e revela o próximo clipe progressivamente (mistura alfa ou varredura horizontal). O fade continua disponível. A reprodução e a exportação dependem de MediaRecorder, codecs WebM e URLs de vídeo acessíveis por CORS.

### Objetos na composição

O editor permite inserir objetos por imagem PNG/WebP com transparência, posicionamento percentual e intervalo temporal. Também permite criar máscaras retangulares temporizadas que ocultam regiões com desfoque durante a renderização. Os arquivos são enviados ao armazenamento privado do backend Node e seus metadados são sincronizados no projeto.

**Limite técnico importante:** a máscara implementada oculta a região com desfoque; ela não reconstrói o fundo nem executa remoção sem vestígios por inpainting generativo. Para remoção generativa de objetos em vídeo é necessário um pipeline de video inpainting com segmentação/tracking temporal (máscara consistente entre frames), modelo compatível e endpoint de execução. O projeto ainda não possui esse pipeline configurado, portanto a interface não apresenta a máscara como remoção generativa.

### Áudio e mixagem

A sequência suporta trilhas independentes `music`, `sfx` e `narration`, com início na timeline, duração, ganho, fade-in, fade-out e mute. Os arquivos de áudio são enviados para `/api/storage/objects/:id` no backend Node; a exportação decodifica os arquivos e agenda as fontes no AudioContext, misturando-as com o áudio original de cada clipe. A mixagem final é incorporada ao WebM via MediaRecorder/Opus.

### Ferramentas de agentes

`timeline.inspect` retorna clipes, trilhas sonoras e edições visuais. `timeline.edit` aceita os arrays completos `audioTracks` e `visualEdits`, além da montagem de clipes. Cada edição exige a permissão da persona e aprovação individual; a versão anterior preserva clipes, trilhas e composições. `timeline.restore_version` restaura o pacote inteiro e cria checkpoint do estado substituído. Agentes podem planejar mixagem, sincronização e sobreposições/máscaras; não podem alegar inpainting de vídeo enquanto o pipeline generativo não estiver instalado e configurado.
