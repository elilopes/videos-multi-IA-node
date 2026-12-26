# Melhoria de vídeo com IA

## Estado atual

A rota `GET /api/video-ai-enhancement/status` existe, mas informa `available: false` e identifica o runtime pretendido como `native-diffusers`. A rota `POST /api/video-ai-enhancement/run` retorna HTTP 501 com o código `NATIVE_VIDEO_ENHANCEMENT_NOT_READY`.

O adaptador nativo de restauração de frames ainda não foi validado de ponta a ponta. Portanto, o MultiAI não processa frames, não cria um novo vídeo e não substitui o ativo original por esta função. Não existe fallback para serviços externos de workflow.

## Critérios para habilitação

Antes de habilitar a função, o adaptador precisa demonstrar:
- processamento real de frames por PyTorch/Diffusers;
- preservação da ordem temporal e sincronização do áudio;
- reconstrução e exportação de vídeo por FFmpeg;
- cancelamento, recuperação de falhas e validação do arquivo final;
- testes reais em hardware suportado, sem simular uma inferência.

Os ajustes manuais de brilho, contraste, saturação e os filtros convencionais do editor continuam sendo recursos separados. Eles não devem ser apresentados como restauração generativa.
