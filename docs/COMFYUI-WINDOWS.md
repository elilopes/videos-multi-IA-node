# ComfyUI no Windows — instalação e gerenciamento

O MultiAI Film Studio inclui um gerenciador local do ComfyUI executado pelo backend Node.js.

## Instalação pela interface

1. Abra **ComfyUI → Conexão**.
2. Consulte o painel **Instalação local do ComfyUI**.
3. Se nenhuma instalação válida for encontrada, selecione **Instalar automaticamente**.
4. O gerenciador baixa o código do repositório oficial, prepara um ambiente virtual Python isolado, instala PyTorch e as dependências declaradas pelo ComfyUI.
5. Ao terminar, tenta iniciar o servidor em `http://127.0.0.1:8188` e verifica `/system_stats`.

O cancelamento interrompe o processo de instalação em execução. Logs recentes ficam disponíveis no próprio painel.

## Comandos npm

```powershell
npm run comfyui:status
npm run comfyui:install
```

O comando de instalação também tenta iniciar o servidor ao concluir. Para uso pela interface, prefira deixar o backend Node ativo: ele mantém o processo ComfyUI sob gerenciamento e disponibiliza os endpoints de status, instalação, cancelamento, inicialização e encerramento.

## Detecção de instalações existentes

A busca verifica caminhos configurados por `MULTIAI_COMFYUI_PATH` e `COMFYUI_PATH`, além de pastas usuais no perfil do usuário, como:

- `%USERPROFILE%\MultiAI\ComfyUI`
- `%USERPROFILE%\ComfyUI`
- `%USERPROFILE%\Documents\ComfyUI`
- `%USERPROFILE%\AI\ComfyUI`
- `%LOCALAPPDATA%\MultiAI\ComfyUI`

Uma instalação é reconhecida pela presença de `main.py`. Ambientes Python locais `venv`, `.venv` e `python_embeded` são reutilizados quando encontrados.

## Requisitos e observações

- Windows 10/11, Git (recomendado) e Python 3 instalados e disponíveis no PATH. Se Git não estiver disponível, o gerenciador tenta baixar o ZIP oficial do GitHub.
- O ComfyUI e suas dependências Python não são pacotes npm. O npm fornece os comandos operacionais do MultiAI; a instalação do runtime Python é feita com `venv` e `pip`.
- PyTorch é instalado pelo índice padrão do pip. A disponibilidade de CUDA depende da versão de PyTorch distribuída para a plataforma, do driver NVIDIA e da GPU; o gerenciador não força uma versão CUDA arbitrária.
- O servidor inicia vinculado a `127.0.0.1`, sem exposição à rede local.
- O gerenciador não remove nem sobrescreve uma pasta de instalação preexistente que não contenha um ComfyUI válido.
- A atualização automática do ComfyUI e de custom nodes não é executada nesta primeira etapa.

## Endpoints internos

- `GET /api/comfyui/runtime`
- `POST /api/comfyui/runtime/install`
- `POST /api/comfyui/runtime/cancel`
- `POST /api/comfyui/runtime/start`
- `POST /api/comfyui/runtime/stop`

O runtime usa o repositório oficial: https://github.com/comfyanonymous/ComfyUI
