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
