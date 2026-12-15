# Inserção generativa de objetos em vídeo

O painel **Adicionar objeto ao vídeo · ComfyUI** fica no Editor de Produção e envia um workflow API configurado pelo usuário. Ele preserva o vídeo original e importa a saída como um novo vídeo do projeto.

## Fluxo no estúdio

1. Selecione um vídeo pronto do projeto ou envie um arquivo.
2. Envie uma imagem de referência do objeto (PNG/WebP transparente é recomendado; JPEG também é aceito).
3. Descreva a integração visual e informe o intervalo de aparição em segundos.
4. Informe posição X/Y e escala em percentuais, caso o workflow tenha inputs para esses parâmetros.
5. Importe o workflow API do ComfyUI e mapeie os IDs dos nós e os nomes exatos dos inputs.
6. Salve a configuração e execute. O estúdio envia os arquivos, cria um job, consulta `/history/{prompt_id}`, procura um artefato final MP4/WebM/MOV/MKV e baixa o resultado por `/view`.
7. O resultado é gravado no Node Object Storage e registrado como novo item na biblioteca de vídeos. O painel apresenta uma prévia do vídeo concluído.

## Contrato esperado do workflow

O workflow precisa conter nós reais que atendam às funções abaixo. Os nomes das classes e dos nós variam entre extensões do ComfyUI; por isso, o estúdio não presume nomes de nós nem fornece um grafo fictício:

- **Entrada de vídeo:** aceita o arquivo enviado e decodifica os frames.
- **Entrada do objeto:** carrega a imagem de referência enviada.
- **Composição temporal:** insere o objeto durante o intervalo definido e mantém coerência entre frames.
- **Posicionamento:** usa X/Y e escala quando os inputs estiverem mapeados.
- **Tracking e composição de cena:** acompanha movimento de câmera/objeto e resolve perspectiva, profundidade, oclusões, sombras, reflexos e iluminação.
- **Saída de vídeo:** codifica e publica um arquivo MP4, WebM, MOV ou MKV em `outputs` do histórico do ComfyUI.

O workflow pode usar modelos de vídeo/inpainting/composição compatíveis instalados no host. A escolha e a instalação desses modelos/nós são responsabilidade da configuração local do ComfyUI.

## Mapeamento dos inputs

Os campos obrigatórios são nó e input de vídeo e nó e input da imagem do objeto. Os campos de prompt, início, fim, X, Y e escala são opcionais. Quando mapeados, os valores são injetados diretamente no input indicado. Os nomes e tipos precisam corresponder exatamente ao workflow API exportado pelo ComfyUI.

O JSON do workflow e o mapeamento ficam salvos nas configurações locais do navegador, no registro `comfySettings`. O job guarda um snapshot do workflow enviado.

## Limites e validação

- Vídeo de entrada: 250 MiB.
- Imagem de referência: 30 MiB.
- Vídeo de saída: 250 MiB.
- Polling máximo: 12 minutos.
- O estúdio só considera concluído quando encontra um arquivo de vídeo final. Uma sequência de imagens não é aceita como resultado final.
- A URL do ComfyUI deve estar acessível pelo navegador e permitir CORS para a origem do estúdio.
- O upload usa `POST /upload/image`, conforme o contrato de upload já usado pelo painel de remoção. Alguns loaders customizados podem exigir adaptação para receber vídeo por esse endpoint.
- A autenticação do ComfyUI não é encaminhada por este painel; instâncias que exigem autenticação podem rejeitar as chamadas.

## O que ainda depende do ambiente ComfyUI

O painel executa o workflow real e não gera tracking, sombras, oclusões ou perspectiva por conta própria. Para uma composição convincente, o workflow deve implementar esses recursos. Não há garantia de qualidade sem testar com os modelos, custom nodes, versões e hardware da instalação ComfyUI utilizada.

O resultado é salvo como novo vídeo; o original não é sobrescrito. Após atualizar a lista de vídeos do projeto, o resultado pode ser selecionado como fonte de um clipe na timeline.
