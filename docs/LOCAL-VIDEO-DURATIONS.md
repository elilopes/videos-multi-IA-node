# Duração dos modelos de vídeo locais

Esta matriz distingue o limite documentado do modelo, o preset de workflow e o limite que o hardware consegue processar. O estúdio não deve extrapolar o limite de uma variante para outra.

| Modelo / variante | Duração por geração | Condições |
|---|---:|---|
| Wan 2.1 | ~5 s | Workflow padrão: 81 frames a 16 FPS. |
| Wan 2.2 | ~5 s | Preset padrão de 81 frames; confirme o workflow/checkpoint específico. |
| CogVideoX 2B / 5B | 6 s | CogVideoX 2B/5B padrão; 8 FPS. |
| CogVideoX 1.5 5B | Até 10 s | 81 ou 161 frames a 16 FPS; T2V/I2V conforme checkpoint. |
| Stable Video Diffusion XT | ~3,6 s | 25 frames; 7 FPS. SVD base (14 frames) é mais curto. |
| HunyuanVideo 1.5 | 5–10 s | Relatório técnico indica 5 a 10 segundos; 1080p depende de super-resolução e pode ter limite inferior. |
| LTX-Video 0.9.8 13B | até 60 s | Requer workflow multi-scale/long-shot compatível; não generalizar para 2B ou qualquer workflow. |
| LTX-2.5 Fast local | até 20 s | 720p/1080p a 24/25 FPS; 10 s em 1440p/4K ou 48/50 FPS. |
| LTX-2.3 Fast local | até 20 s | Durações acima de 10 s somente em 720p/1080p a 24/25 FPS. |
| LTX-2.5 Pro | até 10 s | A variante Pro está documentada como API; o runtime local do projeto usa Fast. |

Para os demais modelos do catálogo (Mochi, SkyReels, MiniMax H3, Pyramid-Flow, Open-Sora e OnlyFlow), a duração máxima não é declarada aqui como um número universal: depende da variante, do modo (T2V/I2V/V2V), do pipeline oficial e da configuração de frames. OnlyFlow é um pipeline de fluxo óptico/V2V, não um gerador T2V genérico.

## O que significa “máximo”

- O máximo é por geração individual, não por projeto ou filme final.
- Composição FFmpeg pode unir várias cenas e produzir um vídeo de minutos ou horas; isso não significa que o modelo gerou toda a duração em uma única inferência.
- Workflows de extensão/autoregressivos podem produzir segmentos longos, mas precisam manter contexto temporal e ser validados separadamente.
- Mais frames, resolução e FPS aumentam VRAM, RAM, armazenamento e tempo de inferência. O hardware pode obrigar a usar duração menor que o teto do modelo.
- O painel Modelos Offline exibe os máximos documentados quando conhecidos e identifica explicitamente os casos ainda não estabelecidos.

## Fontes técnicas

- [Wan 2.1 no ComfyUI](https://comfy.org/hub/workflows/wan-2-1-text-to-video-105559626c80/) — 81 frames a 16 FPS.
- [CogVideoX model cards e código oficial](https://github.com/zai-org/CogVideo) — 2B/5B padrão em 6 segundos; CogVideoX1.5-5B em 5 ou 10 segundos a 16 FPS.
- [Stable Video Diffusion no Diffusers](https://huggingface.co/docs/diffusers/main/using-diffusers/svd) — 14/25 frames, vídeos de 2–4 segundos.
- [HunyuanVideo 1.5 technical report](https://openreview.net/pdf/ce1eab30ecce66e8dfe014657c70f2916db22b95.pdf) — 5–10 segundos.
- [LTX-Video oficial](https://github.com/Lightricks/LTX-Video) — LTXV 0.9.8 long-shot até 60 segundos e LTX-2.5 como geração atual.
- [LTX-2.5 support matrix](https://docs.ltx.io/models/ltx-2-5/) — Fast até 20 segundos nas resoluções/FPS indicadas.
- [LTX-Desktop local tools](https://github.com/Lightricks/LTX-Desktop/blob/main/docs/tools-and-options.md) — duração local dependente do hardware e resolução.
