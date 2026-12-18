# ComfyUI — configuração e operação

## Requisitos

- Uma instância ComfyUI em execução, local ou em servidor remoto.
- Workflows API e custom nodes necessários disponíveis na instância. Os pesos podem ser baixados e instalados automaticamente quando o backend Node está no mesmo computador/volume do ComfyUI; para instâncias remotas, o instalador local não acessa o disco remoto.
- Workflows visuais do editor ou prompts em **API format**. O estúdio converte automaticamente workflows visuais compatíveis usando o catálogo de nós retornado por /object_info; o formato API é interno à execução.

## Iniciar uma instância local

Instale o ComfyUI seguindo a documentação oficial e inicie o servidor na porta padrão:

```bash
python main.py --listen 127.0.0.1 --port 8188
```

Em máquinas sem CUDA, MPS ou XPU, inicie com `--cpu`:

```bash
python main.py --cpu --listen 127.0.0.1 --port 8188
```

O botão **Iniciar** do MultiAI verifica o backend de aceleração no ambiente Python do ComfyUI e acrescenta `--cpu` automaticamente quando nenhum acelerador compatível está disponível. Se o ComfyUI já estiver respondendo, o sistema reutiliza a instância existente em vez de tentar iniciar uma segunda cópia.

Para acessar a partir de outro dispositivo, use um endereço de rede protegido, firewall e autenticação no proxy reverso. Não exponha a porta 8188 diretamente à internet.

## Transporte HTTP pelo backend Node

O navegador não acessa diretamente a porta do ComfyUI. Todas as chamadas passam pelo proxy do backend Node em `/api/comfyui/proxy/*`. Chamadas same-origin para loopback (`localhost`, `127.0.0.1`, `::1`) podem testar e usar o ComfyUI local sem sessão MultiAI e sem API Key; esse bypass é restrito ao proxy e a URLs loopback. O restante da aplicação continua protegido pela autenticação MultiAI., incluindo diagnóstico, inventário de modelos, fila, envio de workflow, histórico, interrupção, download de saídas e upload multipart de imagens em `/upload/image`. Isso elimina a necessidade de habilitar CORS no ComfyUI e mantém a API Key fora do IndexedDB e dos requests do navegador.

Por padrão, o proxy aceita somente HTTP em loopback (`localhost`, `127.0.0.1` ou `::1`). Para uma instância remota, use HTTPS e configure explicitamente `MULTIAI_COMFYUI_ALLOW_REMOTE=true` no ambiente do backend. Proteja o servidor remoto com autenticação e TLS; não exponha a porta 8188 diretamente à internet.

## Conectar

1. Abra **Sistema → ComfyUI**.
2. Informe a URL base, por exemplo `http://127.0.0.1:8188`.
3. Selecione **Local sem autenticação** para `127.0.0.1`/`localhost` (sem API Key e sem sessão MultiAI para as chamadas ao ComfyUI local). Para um servidor remoto, selecione **Servidor remoto protegido**; use HTTPS, mantenha a sessão MultiAI e informe a API Key somente se o servidor exigir. A chave remota é armazenada criptografada no cofre do backend.
4. Clique em **Testar conexão e detectar recursos**. A conexão só é marcada como ativa quando `/system_stats`, `/queue` e `/object_info` retornam HTTP bem-sucedido e estruturas válidas. A URL configurada é enviada ao proxy backend em cada chamada; HTTP é permitido apenas para loopback.
5. Confirme os dados retornados por `/system_stats`, `/queue` e `/object_info`.

A lista de modelos mostra opções anunciadas pelos loaders padrão do ComfyUI (Checkpoint, UNET, VAE e LoRA). Modelos gerenciados por custom nodes podem não aparecer nessa lista.

## Workflows

1. No ComfyUI, salve o workflow normalmente pelo editor visual (**Save**). Não é necessário exportar manualmente em **Save (API Format)** para workflows compatíveis.
2. Importe o JSON visual diretamente na aba **Workflows**. O estúdio preserva o arquivo original e consulta o endpoint /object_info da instância conectada.
3. Clique em **Converter workflow visual para API**. Quando a conversão for segura, o estúdio gera e mantém o prompt API como representação interna de execução.
4. Revise os diagnósticos. Nós desconhecidos/customizados, valores dinâmicos não identificados, nós desativados, conexões inválidas e subgrafos não suportados são apontados por nó/entrada; corrija o workflow e converta novamente. Um grafo com erros não é enviado ao endpoint /prompt.
5. Workflows já exportados em API format continuam podendo ser importados e executados diretamente.
6. Revise o grafo convertido e preencha os IDs dos nós e os nomes exatos das entradas que receberão prompt, prompt negativo, largura, altura, frames e seed.
4. Configure um nó **Load Image** para a imagem de entrada opcional.
5. Configure um segundo nó **Load Image** para a referência visual do personagem (ID e entrada).
6. Configure um terceiro nó **Load Image** para o último frame da cena anterior (ID e entrada).
7. Os três nós precisam ser distintos. O estúdio envia cada imagem para `/upload/image` e injeta o nome retornado na entrada mapeada.
8. Salve o workflow e execute na aba **Gerar**.

### Memória visual e continuidade entre cenas

1. Cadastre o personagem no projeto e adicione uma imagem de referência nítida. A imagem é persistida no registro do personagem; pode ser substituída na aba Gerar.
2. Associe o personagem à cena no storyboard. Na aba **Produção multi-IA**, ative **Memória visual do personagem** neste projeto. Depois, na aba **Gerar**, selecione o projeto, a cena e o personagem principal. Se a memória estiver desativada, a imagem do personagem não será enviada.
3. Em **Produção multi-IA**, ative separadamente **Continuidade automática entre cenas** e **Usar último frame da cena anterior**. Essa opção é independente da memória visual do personagem.
4. Na aba **Workflows**, mapeie os campos **Nó Load Image do personagem** e **Nó Load Image da continuidade** para os dois nós específicos do grafo.
5. Gere as cenas na ordem do storyboard. Ao concluir uma saída de vídeo compatível, o estúdio baixa o arquivo, decodifica o frame final no navegador, reduz a imagem para no máximo 1024 px e salva o JPEG no registro da cena.
6. Ao gerar a cena seguinte, o frame salvo da cena imediatamente anterior é enviado ao nó de continuidade. Se o frame anterior não existir, o estúdio bloqueia o envio em vez de fingir que a continuidade foi aplicada.

Quando a memória visual estiver ativada, a bíblia visual e a descrição do personagem também são anexadas ao prompt. Quando estiver desativada, esses dados não são anexados. O condicionamento visual efetivo depende do workflow/modelo: o workflow precisa realmente consumir as imagens dos nós Load Image. Nesta versão, a imagem de referência é aplicada ao personagem principal selecionado para a cena.

O estúdio não tenta adivinhar a arquitetura sem metadados. A conversão usa as definições reais de /object_info, preserva o JSON visual original e não envia um prompt incompleto. Campos de geração que não sejam reconhecidos continuam exigindo mapeamento explícito. O workflow pode conter nós personalizados que precisam estar instalados e carregados no servidor.

## Proxy, URL e upload de referências

A URL base configurada na aba **Conectar** é usada em todas as chamadas. O backend valida o protocolo e o formato da URL antes de encaminhar a requisição. O proxy mantém o caminho-base configurado, preserva query strings e encaminha o corpo da requisição em streaming, sem carregar uploads inteiros em memória. Isso inclui os formulários multipart usados para enviar imagem de entrada, referência do personagem e último frame da cena anterior.

Para instalações remotas, configure `MULTIAI_COMFYUI_ALLOW_REMOTE=true` somente quando necessário e use uma URL HTTPS. O backend não aceita HTTP remoto. A API Key fica no cofre criptografado do Node e é acrescentada pelo proxy no header `X-API-Key`; o endpoint de leitura de credencial retorna apenas `configured`, nunca o segredo.

## Execução e histórico

O envio usa `POST /prompt`; o acompanhamento consulta `/queue` e `/history/{prompt_id}` periodicamente. A interrupção solicita `POST /interrupt`. As execuções e URLs de saída são registradas no IndexedDB local e podem ser associadas a um projeto. Ao reconectar ao mesmo servidor, o estúdio retoma a consulta do primeiro job local ainda marcado como queued/running e reconcilia o status com `/history/{prompt_id}`. Se o servidor ComfyUI tiver perdido o histórico ou estiver indisponível, o erro é apresentado; o estúdio não inventa conclusão.

Quando o job termina, cada saída identificada é exibida no histórico. **Baixar e salvar no projeto** baixa o binário real pela rota `/view`, valida resposta HTTP e tamanho não vazio, armazena o Blob no IndexedDB na tabela `generatedAssets` (com projeto, job, nome, MIME type, tamanho e data) e inicia o download local. O arquivo continua disponível no armazenamento local do navegador/Tauri mesmo se a URL temporária do servidor mudar. O armazenamento é por dispositivo/perfil e não sincroniza automaticamente com nuvem.

A aplicação só marca a execução como concluída quando o histórico do ComfyUI reporta sucesso. Falhas e respostas HTTP são exibidas sem converter erros em sucesso. Para jobs que tenham snapshot de workflow salvo, o histórico oferece **Tentar novamente com o mesmo workflow**; a nova tentativa recebe outro `prompt_id` e fica registrada separadamente, mantendo o job original. Referências de imagem enviadas ao ComfyUI podem precisar ser reenviadas se o servidor tiver sido reiniciado ou se seus arquivos temporários tiverem sido removidos.

## Instalação automática de modelos no diretório real do ComfyUI

Na configuração de cada modelo offline, escolha **ComfyUI** como runtime. Use **Detectar diretório real do ComfyUI** para confirmar a instalação encontrada pelo backend Node e, em seguida, **Baixar e instalar no ComfyUI automaticamente**. O downloader consulta a fonte oficial, baixa o snapshot para `modelos/<model-id>/`, verifica SHA-256 e instala os arquivos reconhecidos nas pastas de modelo correspondentes:

- `models/checkpoints`: checkpoints únicos `.safetensors` na raiz do snapshot e `.ckpt`.
- `models/diffusion_models`: componentes transformer/UNet e pesos Diffusers `.safetensors`; `.gguf` também é encaminhado para esta pasta, dependendo do custom node GGUF instalado.
- `models/text_encoders`: CLIP, T5 e encoders de texto.
- `models/vae`: componentes VAE.
- `models/loras` e `models/controlnet`: componentes identificados por nome/caminho.

O backend tenta criar hard links para evitar duplicar arquivos grandes; se os diretórios estiverem em volumes diferentes ou o sistema não permitir hard links, faz cópia com verificação SHA-256 e checagem de espaço livre. O relatório `comfyui-install.json` registra cada arquivo instalado, destino, categoria, hash e método. Arquivos não reconhecidos são listados como ignorados. Arquivos existentes com mesmo conteúdo são reutilizados; arquivos diferentes recebem nomes com hash para não sobrescrever pesos.

### Detecção segura de caminho

A detecção ocorre exclusivamente no backend Node. Primeiro consulta `MULTIAI_COMFYUI_PATH` ou `COMFYUI_PATH`; depois verifica locais comuns junto ao projeto e ao diretório do usuário. Uma instalação válida precisa conter `main.py` e `models/`. O caminho é canonicalizado com `realpath`; diretórios de destino que resolvam para fora da raiz do ComfyUI são recusados. O navegador não pode enviar caminhos arbitrários do sistema de arquivos. Se a instalação estiver em local não convencional, defina `MULTIAI_COMFYUI_PATH` no `.env` do backend Node e reinicie o servidor.

**Limite de compatibilidade:** baixar um repositório Diffusers não transforma automaticamente seus pesos em checkpoint monolítico ComfyUI. O instalador só move formatos e componentes reconhecíveis; não converte pesos, não instala custom nodes, não inventa arquivos ausentes e não cria workflows. Alguns modelos exigem nodes específicos, versões de arquitetura, encoders, VAE ou arquivos separados. Após a instalação, atualize a lista de modelos e use o mapeador automático de loaders na aba Workflows. Workflows customizados podem continuar exigindo configuração específica.

**ComfyUI remoto:** a instalação direta só funciona quando o backend Node está na mesma máquina/volume da instância ComfyUI. Uma URL remota não concede acesso ao sistema de arquivos remoto; nesse cenário, instale um agente de arquivos autenticado no host remoto ou execute o backend Node junto ao ComfyUI.

## Limites desta integração

- A aplicação envia workflows ComfyUI já configurados; instala automaticamente os componentes locais reconhecidos quando o runtime ComfyUI é selecionado, mas não instala custom nodes automaticamente.
- GPU/VRAM só são exibidos quando a instância os informa por `/system_stats`.
- Interpolação, upscaling, auditoria audiovisual e reenquadramento podem ser realizados por workflows específicos importados, mas a orquestração automática em cadeia ainda requer adaptadores de pós-produção.
- A extração automática do último frame só é executada quando a continuidade entre cenas está ativada e requer uma saída de vídeo no histórico do ComfyUI e um codec que o navegador consiga decodificar. Se a extração falhar, a geração permanece concluída, mas a cena não ganha referência temporal; a próxima geração que exigir continuidade será bloqueada.
- A compatibilidade de áudio, vídeo, dimensões e duração depende dos nós e modelos usados no workflow.

## API oficial

- [ComfyUI](https://github.com/comfyanonymous/ComfyUI)
- [API server routes](https://github.com/comfyanonymous/ComfyUI/blob/master/server.py)
- [Documentação de custom nodes](https://docs.comfy.org/)


## Configuração automática dos checkpoints

1. Conecte e diagnostique a instância ComfyUI.
2. Importe um workflow em formato API na aba Workflows.
3. Escolha a família de modelo no seletor **Modelo a configurar automaticamente**.
4. Clique em **Detectar e configurar checkpoints automaticamente**.
5. Revise os loaders e os componentes não encontrados antes de executar.

O mapeador consulta os endpoints padrão `/models/{folder}` para checkpoints, diffusion_models, unet, vae, text_encoders, clip e loras. Atualiza entradas de loaders comuns no JSON API e salva o workflow na configuração local. O sistema não sobrescreve conexões, nodes ou parâmetros que não reconhece.

O mapeamento só pode selecionar arquivos já instalados e expostos pela instância ComfyUI. A API padrão não fornece instalação remota genérica de checkpoints. Se um arquivo não estiver listado, instale-o na pasta correspondente do ComfyUI e atualize o diagnóstico. Workflows que usam custom nodes, nomes de loaders não padrão ou modelos divididos em muitos componentes podem exigir revisão manual dos itens reportados. A automação não fabrica workflows nem instala custom nodes.
