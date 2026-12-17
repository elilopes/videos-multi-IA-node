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

- A opção é independente das legendas e do lip-sync.
- Foi implementada a importação local do corpus **pt-br2libras-gloss**, com 127.349 pares Português Brasileiro–glosa LIBRAS, publicado no Mendeley Data sob CC BY-SA 4.0.
- O runtime faz correspondência exata normalizada (caixa, acentos e pontuação) e divide textos em frases. Frases não encontradas são marcadas como não traduzidas; sugestões aproximadas são exibidas separadamente e nunca são tratadas como tradução confirmada.
- A saída inclui glosas, origem do corpus, atribuição, licença e tempos estimados para revisão. Os tempos não são alinhamento linguístico anotado.
- O corpus não contém clipes de animação 3D. Portanto, esta etapa entrega consulta/tradução textual por correspondência exata, mas **não anima o avatar** e não deve ser apresentada como tradução livre de qualquer frase.
- A animação só poderá ser habilitada quando houver dicionário de sinais/clipes com direitos comerciais e de redistribuição verificados, rig compatível e validação de profissionais fluentes em LIBRAS.
- Não foi copiado código do VLibras, Poli-Libras ou MMS-Player. O código GPL-3.0 dos dois últimos não foi incorporado. A suíte/serviço VLibras não foi integrado porque seus termos atuais excluem expressamente produções audiovisuais.

#### Atribuição obrigatória do corpus

**Dataset:** pt-br2libras-gloss, versão 1, DOI [10.17632/ryj88ckjww.1](https://doi.org/10.17632/ryj88ckjww.1), Mendeley Data.

**Autores:** Manuella Lima; Daniel França; Diego Silva; Dilainne Albuquerque; Daniel Lacerda; Rostand Costa; Guido Souza Filho; Tiago Araújo. Universidade Federal da Paraíba (UFPB).

**Licença declarada para o conjunto de dados:** Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0). Manter esta atribuição e disponibilizar adaptações do material sob a mesma licença, nos termos aplicáveis. A licença do dataset não concede direitos sobre outros modelos, avatares, vídeos ou animações.


## Referências de pesquisa

- [pt-br2libras-gloss v1 — Mendeley Data](https://data.mendeley.com/datasets/ryj88ckjww/1): corpus textual de 127.349 pares, CC BY-SA 4.0.
- [Artigo de descrição do VLibrasBD](https://doi.org/10.1016/j.dib.2025.111911): documentação científica da construção do corpus e de sua anotação por intérpretes. O artigo tem licença própria, distinta da licença do dataset.
- [VLibras Player WebJS](https://github.com/spbgovbr-vlibras/vlibras-player-webjs): referência de player, licença LGPL-3.0; não integrado devido às restrições de uso audiovisual do serviço VLibras.
- [Poli-Libras](https://github.com/poli-libras/poli-libras): pesquisa de arquitetura, GPL-3.0; código não incorporado.
- [MMS-Player](https://github.com/DFKI-SignLanguage/MMS-Player): referência para representação temporal e inflexões de sinais; GPL-3.0 e protótipo de pesquisa, não integrado.
- [Tradutor de Português para Libras — Fernando Fernandes](https://github.com/FernandesFernandes/libras): projeto MIT consultado como referência de arquitetura. A implementação usa integração com VLibras, portanto não foi reutilizada para geração audiovisual.

### Pesquisa de tradução neural Português–LIBRAS

O estudo de **José Mario De Martino e Dener Stassun Christinele**, *Exploring Pre-Trained Transformers for Translating Portuguese Text to Brazilian Sign Language* (PROPOR 2024, páginas 67–75), apresenta transferência de aprendizado de modelos OPUS-MT para geração de glosas LIBRAS. O experimento usou 4.553 pares anotados (4.096 treino e 457 teste) e avaliou dez modelos parentais; o trabalho investiga a tradução texto→glosa, não a animação do avatar. Ele é uma referência para selecionar o modelo-base e o protocolo de avaliação, mas não fornece um checkpoint LIBRAS pronto para produção. O modelo Helsinki-NLP/opus-mt-pt-gl é um candidato de inicialização (Português→Galego, Apache-2.0), não um tradutor LIBRAS; precisa ser fine-tuned no corpus LIBRAS e avaliado antes de habilitar inferência.

A base Mendeley pt-br2libras-gloss tem 127.349 pares, mas o número de pares não substitui a avaliação de qualidade, a consistência da anotação ou a validação de variantes linguísticas. O treinamento de um checkpoint derivado deve registrar o modelo-base, a versão e licença do corpus, o split, os hiperparâmetros, as métricas e os revisores linguísticos. Não foi selecionado nem ativado um checkpoint neural LIBRAS sem evidência de avaliação.

Referência: [ACL Anthology 2024.propor-1.7](https://aclanthology.org/2024.propor-1.7/), De Martino & Christinele (2024). Modelo-base candidato: [Helsinki-NLP/opus-mt-pt-gl](https://huggingface.co/Helsinki-NLP/opus-mt-pt-gl).

### Pesquisa do Poli-Libras

O repositório [poli-libras/poli-libras](https://github.com/poli-libras/poli-libras) declara GNU GPL v3 e descreve um tradutor baseado em análise sintática do português, com módulos Java `poli-libras-core`, `poli-libras-app` e `poli-libras-web`. A visualização histórica usa o avatar Virtual Jonah. O README consultado não identifica autores individuais; a atribuição pública disponível é ao projeto/organização **Poli-Libras**. O repositório contém dependências Java antigas e bibliotecas empacotadas, portanto não foi incorporado ao Node/React nem apresentado como modelo neural atual. A GPL-3.0 permite estudar e adaptar o código sob suas condições, mas qualquer incorporação futura exigirá manter avisos, identificar modificações, fornecer o código-fonte correspondente e revisar também as licenças das dependências e dos ativos do avatar.

### Preparação de animação com MMS-Player

- Foi criado um exportador de sequência no formato CSV MMS do projeto [DFKI-SignLanguage/MMS-Player](https://github.com/DFKI-SignLanguage/MMS-Player). O MultiAI não incorpora nem copia o código GPL-3.0 do MMS-Player; ele produz um arquivo de entrada para uma instalação separada.
- A interface aceita um manifesto JSON com mapeamento `gloss` → `mmsGloss` para nomes de sinais presentes no dicionário local do MMS-Player.
- O manifesto exige metadados de licença, URL da fonte, atribuição e confirmação explícita de uso comercial, redistribuição e adaptação. Essas declarações são fornecidas pelo operador e **não constituem verificação jurídica automática** dos direitos dos arquivos.
- O exportador recusa glosas sem mapeamento e não cria sinais substitutos. O CSV continua sendo o formato intermediário. O backend agora pode chamar a CLI oficial do MMS-Player/Blender quando `BLENDER_BIN`, `MMS_PLAYER_MAIN` e `MMS_DICTIONARY_DIR` estiverem configurados; gera MP4 e JSON de preview e salva ambos como assets do projeto. O preview contém o esqueleto e os blendshapes do personagem do MMS-Player e **não é retargetado automaticamente** para o rig GLB do MultiAI.
- O MMS-Player é um protótipo de pesquisa. Os próprios autores alertam que o sistema não está pronto para produzir vídeos de língua de sinais com inteligibilidade e qualidade validadas; sua animação facial ainda está em desenvolvimento.
- Requisitos documentados pelo projeto MMS-Player: Blender 4.2.23 LTS, diretório de dicionário de sinais e instalação separada do repositório. O dicionário disponibilizado pelo MMS-Player não deve ser presumido como LIBRAS; é necessário um dicionário de sinais LIBRAS compatível e com licença apropriada.

**Atribuição do MMS-Player (referência; código não incorporado):** Shailesh Mishra (autor principal), Fabrizio Nunnari (conceito original do MMS, manutenção e coordenação) e Patrick Gebhard. Projeto DFKI-SignLanguage, licença GPL-3.0. Referência acadêmica: Nunnari, Fabrizio; Mishra, Shailesh; Gebhard, Patrick. *MMS Player: an open source software for parametric data-driven animation of Sign Language avatars*. SLTAT 2025, DOI [10.1145/3742886.3756710](https://doi.org/10.1145/3742886.3756710).

**Licença do MultiAI Film Studio:** o repositório contém `LICENSE` com GNU GPL-3.0. Não existe GNU GPL-4 publicada; portanto, não se deve identificar este sistema como GPL-4. O código novo do exportador é original e permanece sob a licença do repositório. A licença dos corpora, dos clipes, do avatar e dos modelos continua sendo independente e deve ser verificada individualmente.

## Estado da etapa de integração

1. O pipeline de treinamento foi criado em `tools/libras/train_ptbr_libras.py`, com splits treino/validação/teste, e a avaliação automática em `tools/libras/evaluate_ptbr_libras.py` calcula sacreBLEU e chrF. O runtime Transformers local só habilita inferência com checkpoint e aprovação humana registrados; nenhum peso LIBRAS foi treinado ou incluído pelo commit.
2. A interface permite consultar o runtime neural, exportar as glosas para MMS e salvar a sequência no projeto. O backend oferece `/api/libras/neural/review` e `/api/libras/blender/render`; o segundo exige declaração de revisão por dois revisores independentes antes do render. A identificação dos revisores é declaratória, não uma verificação de identidade institucional.
3. O backend MMS/Blender está conectado à CLI oficial e produz MP4 + JSON preview, desde que Blender 4.2.23, `main.py` e um dicionário autorizado estejam instalados e configurados. O dicionário oficial de exemplo não deve ser tratado como LIBRAS sem confirmação linguística.
4. Foi adicionado `tools/libras/inspect_avatar_rig.py` para preflight estrutural de GLB/GLTF. O script não comprova compatibilidade sem testar pose neutra, eixos, IK, colisões, dedos e morph targets com animações reais.

## Próximas etapas

1. Treinar o checkpoint com o CSV autorizado e executar a avaliação automática no teste reservado; depois realizar revisão linguística cega por revisores surdos nativos e profissionais fluentes. Não há checkpoint pronto no repositório.
2. Obter ou produzir um dicionário de clipes LIBRAS licenciado para uso comercial e redistribuição, incluindo variações, datilologia, classificadores e marcadores não manuais.
3. Executar o preflight no GLB real do avatar superior e implementar o retargeting para o rig MultiAI (mãos/dedos, face, olhar, cabeça, ombros e tronco), com IK, transições e sincronização temporal.
4. Integrar o motor Animics apenas após confirmar o mapeamento do rig e substituir os bancos NGT/LSF-CH por conteúdo LIBRAS validado. Estudar SignAvatars/MANO apenas como referência de movimento, não como fonte de sinais LIBRAS.
5. Integrar a revisão aprovada ao gate de composição final de ponta a ponta. Não publicar como intérprete automático certificado sem avaliação linguística independente.
