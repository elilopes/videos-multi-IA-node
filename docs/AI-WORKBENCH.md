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
