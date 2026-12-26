# Homologação real Diffusers em NVIDIA CUDA

A matriz é executada pelo workflow manual `.github/workflows/diffusers-cuda-validation.yml`, exclusivamente em runner Linux self-hosted com as labels `self-hosted, linux, x64, gpu, nvidia, cuda`.

## Pré-requisitos do runner

- GPU NVIDIA física ou instância cloud com GPU NVIDIA anexada.
- Driver NVIDIA funcional e `nvidia-smi` disponível.
- `ffprobe` disponível no PATH.
- Node.js 22.
- Espaço em disco para checkpoints, componentes, cache Python e vídeos gerados.
- Ambiente Python compatível com o gerenciador MultiAI. O runtime pode provisionar o ambiente, mas o runner precisa ter acesso à internet ou aos wheels/cache necessários.

Não use runner CPU com labels artificiais. O script verifica `torch.cuda.is_available()` no runtime Python e exige que o worker confirme `device=cuda`.

## Manifesto privado

Mantenha o manifesto fora do Git e dos artefatos públicos, no filesystem do runner. O caminho é informado ao iniciar o workflow em `matrix_manifest`; o padrão é `/opt/multiai/gpu-test-matrix.json`.

Exemplo estrutural (substitua cada caminho por arquivos reais, previamente baixados e licenciados, dentro de `modelsRoot`):

```json
{
  "modelsRoot": "/mnt/multiai/models",
  "outputRoot": "/home/runner/work/videos-multi-IA-node/videos-multi-IA-node/artifacts/cuda-validation",
  "cases": [
    {
      "id": "cog2",
      "modelId": "cog2",
      "modelPath": "cogvideox/2b",
      "vaePath": "cogvideox/2b/vae",
      "loras": [{"path": "loras/cogvideox/detail.safetensors", "weight": 0.7}],
      "control": {"adapter": "cogvideox-fun-control", "videoPath": "controls/cogvideox-control.mp4"},
      "scheduler": "ddim"
    },
    {
      "id": "cog5",
      "modelId": "cog5",
      "modelPath": "cogvideox/5b",
      "vaePath": "cogvideox/5b/vae",
      "loras": [{"path": "loras/cogvideox/detail.safetensors", "weight": 0.7}],
      "control": {"adapter": "cogvideox-fun-control", "videoPath": "controls/cogvideox-control.mp4"},
      "scheduler": "ddim"
    },
    {
      "id": "cog15",
      "modelId": "cog15",
      "modelPath": "cogvideox/1.5",
      "vaePath": "cogvideox/1.5/vae",
      "loras": [{"path": "loras/cogvideox/detail.safetensors", "weight": 0.7}],
      "control": {"adapter": "cogvideox-fun-control", "videoPath": "controls/cogvideox-control.mp4"},
      "scheduler": "ddim"
    },
    {
      "id": "svd",
      "modelId": "svd",
      "modelPath": "stable-video-diffusion",
      "vaePath": "stable-video-diffusion/vae",
      "loras": [{"path": "loras/svd/detail.safetensors", "weight": 0.7}],
      "imagePath": "controls/svd-input.png",
      "scheduler": "euler"
    },
    {
      "id": "wan",
      "modelId": "wan",
      "modelPath": "wan/base",
      "vaePath": "wan/vae",
      "loras": [{"path": "loras/wan/detail.safetensors", "weight": 0.7}],
      "scheduler": "flowmatch_euler"
    },
    {
      "id": "wan-vace",
      "modelId": "wan-vace",
      "modelPath": "wan/vace",
      "vaePath": "wan/vae",
      "loras": [{"path": "loras/wan/detail.safetensors", "weight": 0.7}],
      "control": {"adapter": "wan-vace", "videoPath": "controls/wan-vace-control.mp4"},
      "scheduler": "flowmatch_euler"
    },
    {
      "id": "hunyuan",
      "modelId": "hunyuan",
      "modelPath": "hunyuan-video",
      "vaePath": "hunyuan-video/vae",
      "loras": [{"path": "loras/hunyuan/detail.safetensors", "weight": 0.7}],
      "scheduler": "flowmatch_euler"
    },
    {
      "id": "ltx",
      "modelId": "ltx",
      "modelPath": "ltx-video",
      "vaePath": "ltx-video/vae",
      "loras": [{"path": "loras/ltx/detail.safetensors", "weight": 0.7}],
      "scheduler": "flowmatch_euler"
    },
    {
      "id": "animatediff-controlnet",
      "modelId": "animatediff-controlnet",
      "modelPath": "animatediff/base",
      "vaePath": "animatediff/vae",
      "loras": [{"path": "loras/animatediff/detail.safetensors", "weight": 0.7}],
      "control": {
        "adapter": "animatediff-controlnet",
        "imagePath": "controls/animatediff-control.png",
        "controlnetPath": "animatediff/controlnet",
        "motionAdapterPath": "animatediff/motion-adapter"
      },
      "scheduler": "euler"
    }
  ]
}
```

Os caminhos do exemplo são ilustrativos, não checkpoints fornecidos pelo repositório. Cada VAE e LoRA deve ser compatível com o checkpoint correspondente; o carregamento e a geração são a validação final.

## Contratos de controle

- AnimateDiff: ControlNet + MotionAdapter + imagem de controle.
- CogVideoX 2B/5B/1.5: CogVideoX Fun Control com vídeo de controle.
- Wan VACE: vídeo de controle e máscara opcional.
- SVD, Wan base, HunyuanVideo e LTX: não recebem ControlNet genérico neste registro. A matriz testa a geração com checkpoint, VAE e LoRA e não inventa suporte inexistente no pipeline upstream.

## Resultado

O workflow grava `cuda-diffusers-matrix-report.json` e os MP4s gerados em `artifacts/cuda-validation`, publicando-os como artefato do GitHub Actions. Uma arquitetura só passa se o worker confirmar CUDA, carregar os componentes reais, concluir inferência e produzir vídeo validado pelo ffprobe. Falhas ficam registradas por arquitetura; nenhuma falha é convertida em aprovação.
