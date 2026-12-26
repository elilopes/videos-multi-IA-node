# Instalação nativa no Windows

## Inicialização

No Windows 10/11, execute `Iniciar-MultiAI-Windows.bat`. O arquivo chama `Instalar-MultiAI-Windows.ps1`, que:

1. Verifica Node.js LTS/npm, Git for Windows, FFmpeg e Python.
2. Quando um pré-requisito está ausente, tenta instalá-lo com WinGet (Node.js LTS, Git, FFmpeg e Python 3.12).
3. Seleciona Python 3.10, 3.11 ou 3.12 e define `MULTIAI_PYTHON` para o processo que inicia o backend.
4. Instala as dependências Node quando necessário e inicia o backend e a interface.

É possível executar o PowerShell diretamente:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Instalar-MultiAI-Windows.ps1
```

O WinGet precisa estar disponível para instalar automaticamente pré-requisitos ausentes. O instalador não altera políticas de execução permanentemente.

## Instalação dos modelos

A página Modelos Offline continua responsável por baixar os snapshots oficiais, validar SHA-256, criar ambientes Python isolados e executar o preflight. No Windows, os ambientes virtuais usam `Scripts\python.exe`; em Linux/macOS usam `bin/python`.

O runtime nativo pode ser instalado diretamente no Windows para os modelos cujos repositórios e dependências não estejam marcados como Linux-only. Os modelos com requisito explícito de Linux permanecem bloqueados no Windows nativo, com mensagem clara; exemplos no catálogo atual incluem HunyuanVideo 13B/1.5, LTX-2.3, OnlyFlow, SkyReels-A1 e Open-Sora 2.0. Isso é uma limitação dos pipelines oficiais/dependências, não do inicializador Windows.

Pyramid-Flow exige Python 3.8.10 separado; defina `MULTIAI_PYTHON_PYRAMID` apontando para esse executável antes de iniciar o backend. A instalação nativa de cada modelo continua isolada e não altera o Python global.

## Saída de vídeo e biblioteca do projeto

Após uma geração local bem-sucedida (Diffusers, adaptador nativo ou pipeline local nativo), o backend transmite o MP4 ao object storage central, cria o registro na coleção `assets` do projeto e devolve a URL interna do objeto. A biblioteca de mídia hidrata os registros do snapshot do projeto ao atualizar, portanto o MP4 aparece sem upload manual adicional. Os arquivos de validação de runtime não são publicados na biblioteca.

O object storage atual limita cada objeto a 250 MiB. Os MP4s maiores precisam de um limite de armazenamento aumentado antes da publicação.

## Ollama

O gerenciador consulta `http://127.0.0.1:11434` e lista os modelos instalados via `/api/tags`. A detecção não baixa pesos e não envia prompts. Para usar um modelo Ollama em chat, roteiro ou agentes, configure o provider OpenAI-compatible com Base URL `http://127.0.0.1:11434/v1` e o nome exato do modelo. Ollama é runtime de linguagem; não executa diretamente os adaptadores de geração de vídeo Wan/LTX.

A descoberta fica restrita a loopback para evitar que a verificação local seja usada para acessar hosts remotos.
