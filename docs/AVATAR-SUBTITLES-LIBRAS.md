# Avatar superior, legendas automáticas e LIBRAS

## Estado da implementação

### Avatar da cintura para cima
- O modo imagem + áudio exige uma imagem de referência já enquadrada da cintura para cima, com cabeça completa e as duas mãos visíveis.
- O modo vídeo + áudio amplia o recorte dinâmico ao redor da pessoa rastreada para incluir cabeça, ombros e maior parte do tronco. O centro vertical do rosto é posicionado no terço superior do recorte.
- O adaptador EchoMimicV3 recebe uma instrução de plano médio/cintura para cima, mesmo quando o usuário fornece um prompt personalizado.
- A composição final depende do enquadramento da mídia de origem e das limitações do modelo. Não há detector semântico de cintura/mãos nem garantia automática de que as mãos nunca saiam do quadro.

### Legendas automáticas
- Runtime local: faster-whisper 1.1.1.
- Modelos selecionáveis: tiny, base, small, medium, large-v3 e large-v3-turbo.
- Idiomas: detecção automática, português, inglês, espanhol, francês, alemão, italiano, japonês e chinês.
- Saídas: SRT, WebVTT, ASS e JSON com segmentos e timestamps por palavra quando disponíveis.
- Áudio é transcrito diretamente; em vídeos, FFmpeg extrai áudio mono 16 kHz antes da transcrição.
- Os arquivos de legenda são publicados como assets do projeto e aparecem na biblioteca de mídia.
- O primeiro uso de cada tamanho de modelo baixa os pesos do Hugging Face sob demanda. A instalação do runtime requer Python 3.10–3.12 e FFmpeg; a inferência local não exige chave de API.
- Não há inferência simulada. A UI habilita a transcrição somente após confirmar runtime e FFmpeg instalados.

### LIBRAS
A opção LIBRAS é separada do lip-sync e das legendas. O backend possui contrato de integração e validação dos segmentos, mas não habilita um tradutor por padrão. A rota de tradução responde HTTP 409 até que sejam fornecidos:
1. Tradutor Português–LIBRAS com autorização comercial e de redistribuição adequada.
2. Dicionário e animações de sinais com direitos de uso comercial comprovados.
3. Rig superior do MultiAI compatível com mãos, dedos, face e marcadores não manuais.
4. Revisão por pessoas fluentes em LIBRAS e aprovação dos segmentos antes da renderização final.

Não se deve apresentar glosas ou gestos genéricos como tradução completa de LIBRAS.

## Referências de pesquisa

- [VLibras Player WebJS](https://github.com/spbgovbr-vlibras/vlibras-player-webjs): referência para player web e execução de sinais. Verificar termos e escopo permitido antes de qualquer uso em produção.
- [VoxLibras](https://github.com/Rodriguou/VoxLibras): referência de arquitetura de fala → texto → glosas → avatar. Não copiar código/ativos sem confirmar licença e direitos.
- [LibrasLiveEdu](https://github.com/RenatoBoranga1/LibrasLiveEdu): referência de segmentos, fila de tradução e fallback.
- [The Inclusionist Engine](https://github.com/the-inclusionist/the-inclusionist-engine): estudo técnico sobre exportação de ações de sinais para clips compatíveis com Three.js. Seu código declara AGPL-3.0-or-later, enquanto arte e conteúdo de terceiros têm regimes separados. Não incorporar sem revisão jurídica e de licença.
- [Whisper](https://github.com/openai/whisper) e [faster-whisper](https://github.com/SYSTRAN/faster-whisper): referências para reconhecimento de fala e timestamps.

## Próximas etapas

1. Validar o enquadramento cintura-para-cima com imagens e vídeos reais de proporções diferentes; adicionar landmarks de ombros/quadril e mãos para enquadramento automático robusto.
2. Validar faster-whisper em Windows, Linux e GPU/CPU, incluindo arquivos longos e retomada de jobs.
3. Criar editor de legendas com revisão textual e ajuste de timestamps na timeline.
4. Selecionar um tradutor LIBRAS comercialmente autorizado e um banco de sinais/rig licenciados; implementar retargeting de animações e validação linguística.
5. Sincronizar animações LIBRAS, expressões faciais, lip-sync e legendas no renderizador final.
