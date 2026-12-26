# Super-resolução neural de vídeo

## Estado atual

A rota `GET /api/video-ai-upscaling/status` informa `available: false`, runtime pretendido `native-diffusers` e catálogo de modelos vazio. A rota `POST /api/video-ai-upscaling/run` valida os identificadores recebidos e retorna HTTP 501 com o código `NATIVE_UPSCALING_UNAVAILABLE`.

O adaptador nativo de super-resolução ainda não foi implementado e validado. Nenhum frame é processado e nenhum vídeo de saída é produzido por essa rota. Não existe fallback para serviços externos de workflow.

## Critérios para habilitação

A implementação futura precisa carregar um modelo de super-resolução por adaptador nativo, processar os frames em ordem, preservar FPS e áudio, validar resolução e duração com ffprobe e registrar o resultado como novo ativo sem sobrescrever o original. O catálogo só deve listar modelos com compatibilidade real e pesos validados.

Ajustes de escala, nitidez, contraste e filtros convencionais não substituem super-resolução neural. A função só poderá ser anunciada como disponível após testes reais de inferência.
