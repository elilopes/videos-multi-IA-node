# Inserção generativa de objetos em vídeo

O painel **Adicionar objeto ao vídeo · ComfyUI** fica no Editor de Produção e envia um workflow API configurado pelo usuário. Ele preserva o vídeo original e importa a saída como um novo vídeo do projeto.

## Fluxo no estúdio

1. Selecione um vídeo pronto do projeto ou envie um arquivo.
2. Envie uma imagem de referência (PNG/WebP transparente recomendado; JPEG também é aceito), escolha uma imagem da biblioteca do projeto ou deixe o workflow gerar o objeto a partir do prompt. Para a opção por texto, mapeie o input do prompt e configure o nó gerador dentro do workflow.
3. Descreva a integração visual e informe o intervalo de aparição em segundos e escolha se os inputs do workflow recebem segundos ou frames (com FPS configurável para conversão).
4. Informe posição X/Y e escala em percentuais, caso o workflow tenha inputs para esses parâmetros.
5. Importe o workflow API do ComfyUI e mapeie os IDs dos nós e os nomes exatos dos inputs.
6. Use **Testar conexão e validar workflow**. O estúdio consulta `/object_info` e confirma se os tipos de nós e os inputs mapeados existem na instalação conectada. Corrija os mapeamentos antes de executar.
7. Salve a configuração e execute. O estúdio envia os arquivos, cria um job, consulta `/history/{prompt_id}`, procura um artefato final MP4/WebM/MOV/MKV e baixa o resultado por `/view`.
8. O resultado é gravado no Node Object Storage e registrado como novo item na biblioteca de vídeos. O painel apresenta uma prévia do vídeo concluído e permite adicioná-lo à timeline da sequência ativa.

## Contrato esperado do workflow

O workflow precisa conter nós reais que atendam às funções abaixo. Os nomes das classes e dos nós variam entre extensões do ComfyUI; por isso, o estúdio não presume nomes de nós nem fornece um grafo fictício:

- **Entrada de vídeo:** aceita o arquivo enviado e decodifica os frames.
- **Entrada do objeto:** carrega a imagem de referência enviada.
- **Composição temporal:** insere o objeto durante o intervalo definido e mantém coerência entre frames.
- **Posicionamento:** usa X/Y e escala quando os inputs estiverem mapeados.
- **Tracking e composição de cena:** acompanha movimento de câmera/objeto e resolve perspectiva, profundidade, oclusões, sombras, reflexos e iluminação.
- **Saída de vídeo:** codifica e publica um arquivo MP4, WebM, MOV ou MKV em `outputs` do histórico do ComfyUI.

O workflow pode usar modelos de vídeo/inpainting/composição compatíveis instalados no host. A escolha e a instalação desses modelos/nós são responsabilidade da configuração local do ComfyUI.

### Nós-base conhecidos para entrada e saída de vídeo

Uma instalação com **ComfyUI-VideoHelperSuite (VHS)** pode usar o nó API `VHS_LoadVideo` para carregar o arquivo de vídeo enviado (input `video`) e `VHS_VideoCombine` para codificar a sequência final. O painel injeta o nome retornado pelo upload no input do loader. Esses nós resolvem apenas I/O de vídeo: ainda é necessário conectar entre eles o pipeline de geração/composição temporal adequado ao objeto e à cena. O workflow API deve ser exportado da própria instalação e validado pelo botão do painel.


## Mapeamento dos inputs

O nó/input de vídeo é obrigatório. O nó/input da imagem é obrigatório somente quando uma referência visual for enviada ou selecionada. Sem imagem de referência, o painel exige um prompt e um nó/input de prompt mapeado para que o workflow gere o objeto. Os campos de início, fim, X, Y e escala são opcionais. O intervalo é informado em segundos no painel; se o workflow receber frames, o estúdio converte usando o FPS definido. Quando mapeados, os valores são injetados diretamente no input indicado. Os nomes e tipos precisam corresponder exatamente ao workflow API exportado pelo ComfyUI. Antes do envio, o painel consulta /object_info, valida a existência de cada class_type e confere se os inputs configurados aparecem tanto no workflow quanto na definição do nó instalado. A validação de metadados não garante que o workflow produza uma composição visual correta; a execução e a inspeção do vídeo continuam necessárias.

O JSON do workflow e o mapeamento ficam salvos nas configurações locais do navegador, no registro `comfySettings`. O job guarda um snapshot do workflow enviado.

## Limites e validação

- Vídeo de entrada: 250 MiB.
- Imagem de referência: 30 MiB.
- Vídeo de saída: 250 MiB.
- Polling máximo: 12 minutos.
- O estúdio só considera concluído quando encontra um arquivo de vídeo final. Uma sequência de imagens não é aceita como resultado final.
- A URL do ComfyUI deve estar acessível pelo navegador e permitir CORS para a origem do estúdio.
- O upload usa `POST /upload/image` para armazenar os arquivos no diretório de entrada do ComfyUI. O workflow precisa usar um loader que aceite o arquivo de vídeo enviado; extensões de vídeo podem ter convenções próprias de carregamento.
- A autenticação do ComfyUI não é encaminhada por este painel; instâncias que exigem autenticação podem rejeitar as chamadas.

## O que ainda depende do ambiente ComfyUI

O painel executa o workflow real e não gera tracking, sombras, oclusões ou perspectiva por conta própria. Para uma composição convincente, o workflow deve implementar esses recursos. Não há garantia de qualidade sem testar com os modelos, custom nodes, versões e hardware da instalação ComfyUI utilizada.

O resultado é salvo como novo vídeo; o original não é sobrescrito. Após atualizar a lista de vídeos do projeto, o resultado pode ser selecionado como fonte de um clipe na timeline.

## Critérios de aceitação para validar uma instalação

Antes de considerar a função operacional no seu ambiente, execute um teste com um vídeo curto e uma imagem de objeto com fundo transparente. Confira:

- O teste de conexão consegue ler /object_info.
- O workflow usa os IDs, classes e inputs presentes na instalação.
- O vídeo e a imagem são recebidos pelos respectivos loaders.
- O objeto aparece apenas no intervalo selecionado, sem alterar o restante do clipe indevidamente.
- O objeto acompanha o movimento e respeita oclusões em frente/atrás de elementos da cena.
- Escala, perspectiva, iluminação, sombras e reflexos permanecem coerentes ao longo dos frames.
- O ComfyUI publica um arquivo de vídeo final; o estúdio baixa, armazena e reproduz esse arquivo.
- A prévia salva corretamente na biblioteca e pode ser adicionada à sequência ativa da timeline.

Se qualquer critério visual falhar, a correção é feita no workflow/modelos do ComfyUI; a validação de /object_info cobre apenas a compatibilidade estrutural dos nós e inputs.

## Geração do objeto por texto

Para criar um objeto sem arquivo de referência, configure o workflow com um nó de prompt conectado ao gerador de imagem/objeto e conecte a saída desse gerador ao compositor temporal. No painel, deixe a imagem de referência vazia e mapeie o nó e o input de prompt. O estúdio envia a descrição no input indicado. O modelo e o grafo de geração precisam estar instalados no ComfyUI; o painel não inventa nem instala esses modelos automaticamente.
