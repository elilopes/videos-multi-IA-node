# Biblioteca de workflows ComfyUI

A aba Sistema → ComfyUI → Workflows contém links para exemplos mantidos pelos próprios autores dos modelos e pelo projeto ComfyUI. O estúdio não redistribui esses arquivos nem presume que os custom nodes estejam instalados.

## Workflows oficiais disponíveis

| Família | Workflow | Finalidade | Fonte |
|---|---|---|---|
| LTX-2.5 | T2V / I2V Two Stage Distilled | Texto/imagem para vídeo, duas etapas, vídeo e áudio | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json |
| LTX-2.5 | T2V / I2V Single Stage Distilled | Geração em uma etapa | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_T2V_I2V_Single_Stage_Distilled.json |
| LTX-2.5 | A2V Two Stage | Áudio para vídeo | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_A2V_Two_Stage_Distilled.json |
| LTX-2.5 | T2A Single Stage | Texto para áudio | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_T2A_Single_Stage_Distilled.json |
| LTX-2.5 | IC-LoRA Inpaint | Inpainting localizado de vídeo | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_ICLoRA_Inpaint_Two_Stage_Distilled.json |
| LTX-2.5 | IC-LoRA Outpaint | Expansão de quadro | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_ICLoRA_Outpaint_Two_Stage_Distilled.json |
| LTX-2.5 | IC-LoRA Union Control | Controle por profundidade, pose e bordas | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_ICLoRA_Union_Control_Distilled.json |
| LTX-2.5 | V2V IC-LoRA | Transformação de vídeo para vídeo | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_V2V_ICLoRA_Single_Stage_Distilled.json |
| Wan 2.1 | Fun Control | Controle de movimento/guia com custom nodes Wan | https://github.com/Comfy-Org/example_workflows/tree/main/wan2.1_fun_control |
| HunyuanVideo | T2V / I2V | Geração por texto e imagem | https://github.com/Comfy-Org/example_workflows/tree/main/hunyuan-video |
| Wan 2.1 | Fun Inpainting | Edição localizada por máscara | https://github.com/Comfy-Org/example_workflows/tree/main/wan2.1_fun_inp |
| Wan 2.1 | First / Last Frame | Condicionamento por quadro inicial e final | https://github.com/Comfy-Org/example_workflows/tree/main/wan2.1_flf2v |
| Várias famílias | Catálogo oficial ComfyUI | Wan 2.1/2.2, LTX, HunyuanVideo, CogVideoX, Mochi e mais | https://comfy.org/workflows/tag/video-generation/ |

## Biblioteca persistente por projeto no MultiAI Film Studio

A aba **Workflows** também mantém uma biblioteca local vinculada ao projeto ativo. Ela permite:

- Salvar o workflow atual sem substituir os arquivos importados.
- Manter o JSON visual original e o grafo API convertido em campos separados.
- Atualizar uma entrada existente pelo nome dentro do mesmo projeto, com incremento de revisão.
- Carregar novamente um workflow salvo, duplicar, exportar ou excluir.
- Manter workflows de projetos diferentes separados.

Os registros são armazenados no IndexedDB do navegador (Dexie), na tabela `comfyWorkflows`. Portanto, nesta etapa a biblioteca é persistente no mesmo perfil/navegador e não deve ser considerada sincronizada entre dispositivos ou usuários. A sincronização multiusuário deverá ser conectada à camada de armazenamento de projetos do backend em uma etapa posterior.

## Execução integrada nos módulos do estúdio

O componente de execução de workflows por projeto é reutilizado nas áreas de conversa, roteiro, produção, storyboard e timeline. Ele:

- Lista workflows locais do projeto e workflows disponíveis na pasta configurada.
- Permite selecionar uma cena e enviar um prompt sem sair do módulo de produção.
- Injeta o resumo de contexto narrativo da cena quando a memória visual do projeto está ativada.
- Usa o mapeamento explícito de nó/entrada do prompt configurado na página ComfyUI; não tenta adivinhar nós.
- Envia o grafo API pelo proxy autenticado e acompanha o histórico do servidor.
- Registra a execução na tabela de jobs do projeto e marca a cena como em geração/concluída/falha.
- Arquiva automaticamente saídas de vídeo MP4/WebM/MOV/M4V na biblioteca de mídia do projeto. Outras saídas continuam disponíveis no histórico ComfyUI.

O componente aceita workflows API e workflows visuais. Para um workflow visual, consulta `/object_info` no servidor ativo e converte o grafo no momento da execução; se a validação encontrar nós, conexões ou widgets não suportados, bloqueia o envio e mostra os diagnósticos. O JSON visual original não é alterado. A integração ainda reutiliza a configuração global de mapeamento de prompt; mapeamentos independentes por workflow e seleção de imagens/controles específicos de cada grafo continuam como evolução posterior.

## Armazenamento em pasta configurável

Em **Configurações → Gerais → Biblioteca ComfyUI — pasta de workflows**, o usuário pode informar um caminho absoluto no computador que executa o backend Node.js. O backend testa a criação e a escrita da pasta antes de ativar a configuração.

- Cada projeto recebe uma subpasta identificada pelo ID do projeto.
- Cada workflow é armazenado como um arquivo JSON independente, identificado pelo ID do workflow.
- O salvamento pela biblioteca mantém o IndexedDB do navegador e grava uma cópia na pasta quando ela está configurada.
- Ao abrir a biblioteca, os workflows da pasta são mesclados com os registros locais; registros locais mais recentes são sincronizados para a pasta.
- Desativar a pasta não apaga os arquivos já gravados.
- O caminho pertence ao host Node.js. Se o backend estiver em outro computador/servidor, a pasta será criada nesse host, não no dispositivo móvel ou navegador cliente.
- A interface web usa caminho absoluto digitado. Um seletor de diretório nativo será disponibilizado na integração desktop; navegadores não revelam o caminho real escolhido pelo usuário por meio do seletor de arquivos comum.

A biblioteca em pasta funciona como cópia persistente/portável dos JSONs. A sincronização em nuvem multiusuário continua sendo uma etapa separada.

## Etapa 4 — conversão automática e validação segura

A conversão do formato visual para o formato de execução API usa o catálogo real de nós fornecido pelo endpoint `/object_info` do ComfyUI conectado. O JSON visual original permanece preservado em separado; a conversão gera uma cópia API que pode ser revisada e executada sem substituir a fonte.

A leitura de controles considera os schemas reais de `/object_info`: tipos primitivos (`INT`, `FLOAT`, `STRING`, `BOOLEAN`), entradas `COMBO` com opções declaradas como lista ou configuração, controles explicitamente marcados como widgets e entradas `forceInput` que devem permanecer como conexões. Valores `COMBO` são conferidos contra as opções anunciadas pelo servidor. O índice dos widgets é mantido mesmo quando um controle está conectado a outro nó, evitando deslocar os valores seguintes.

Antes de aceitar o grafo, o conversor valida:

- Tipos de nós disponíveis no servidor, incluindo custom nodes carregados.
- Conexões, IDs duplicados, nós inexistentes e slots de entrada/saída.
- Entradas obrigatórias e valores de widgets na ordem definida pelo schema do nó.
- Nós desativados/bypass e definições de subgrafos.
- Valores de widgets dinâmicos ou customizados que não possam ser associados com segurança às entradas conhecidas.

Nós desconhecidos, subgrafos não suportados, conexões inconsistentes e widgets sem mapeamento bloqueiam a conversão. O estúdio apresenta o código do diagnóstico, o nó e a entrada envolvidos quando essas informações existem. Nenhum grafo parcial ou com parâmetros ambíguos é enviado para `/prompt`.

A conversão depende da versão do ComfyUI e dos custom nodes instalados: o resultado é validado contra o `/object_info` do servidor ativo, não contra uma lista fixa embutida no estúdio. Workflows complexos devem ser homologados no próprio servidor antes de uso em produção.

## Como importar corretamente

1. Abra a fonte oficial e baixe o workflow no formato visual/editor.
2. Abra o JSON no ComfyUI conectado e confira a lista de nós ausentes, modelos, LoRAs, encoders e arquivos de entrada.
3. Instale somente os custom nodes e pesos exigidos pelo workflow. O instalador de pesos do estúdio não instala código de custom nodes.
4. No ComfyUI, use **Save (API Format)**. O formato visual/editor não é o grafo de execução aceito por POST /prompt.
5. Importe o JSON API na aba Workflows do estúdio.
6. Revise os mapeamentos explícitos de prompt, prompt negativo, dimensões, frames, seed e imagens. O estúdio não altera nós ou parâmetros não mapeados.
7. Execute primeiro um teste curto e confira o histórico e os arquivos reais de saída.

## Compatibilidade e segurança

- Workflows LTX 2.5 podem exigir ComfyUI atualizado, ComfyUI-LTXVideo e checkpoints separados em diffusion_models, text_encoders e vae.
- Workflows Wan, HunyuanVideo e outros modelos podem exigir versões específicas do ComfyUI, custom nodes, VAE e text encoders.
- Um workflow pode conter caminhos locais, imagens de exemplo ou nomes de checkpoints inexistentes na máquina. Revise antes de executar.
- O estúdio não baixa nem executa automaticamente repositórios arbitrários de custom nodes.
- O workflow precisa produzir um arquivo de vídeo para ser usado no fluxo de geração de vídeo; saídas apenas de imagem/áudio não são convertidas artificialmente em vídeo.

## Referências

- ComfyUI: https://github.com/Comfy-Org/ComfyUI
- ComfyUI workflows oficiais: https://github.com/Comfy-Org/workflows
- LTXVideo custom nodes e workflows: https://github.com/Lightricks/ComfyUI-LTXVideo
- LTX 2.5 workflow guide: https://docs.ltx.io/open-source-model/integration-tools/comfy-ui/


### Upload de referências de imagem no painel do projeto

O painel de execução permite selecionar imagens, máscaras e quadros estáticos inicial/final. Cada arquivo é enviado ao endpoint padrão `/upload/image` do ComfyUI como arquivo de entrada. Para conectar o arquivo a um widget do grafo API, informe um mapeamento por linha no formato `nodeId.inputName=nome-do-arquivo`; o painel valida se o nó e a entrada existem antes de enviar `/prompt`. O workflow original não é alterado.

O envio direto cobre imagens aceitas pelo endpoint padrão do ComfyUI. Vídeos não são enviados por esse mecanismo: nós como VHS e outros custom nodes podem implementar protocolos distintos, e o estúdio não deve presumir um endpoint ou formato universal. Para esses casos, use arquivos já presentes na pasta de entrada do servidor até que um adaptador específico do nó seja implementado. Conexões de sockets IMAGE/MASK/VIDEO continuam sendo preservadas pela conversão visual quando já existem no grafo.
