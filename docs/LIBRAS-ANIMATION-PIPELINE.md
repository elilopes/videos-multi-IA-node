# LIBRAS: dicionário, rig, retargeting e composição


## Modo de diagnóstico genérico do MMS-Player

A interface LIBRAS tem um bloco separado **Laboratório de animação genérica · MMS-Player**. Ele aceita um CSV MMS importado para o projeto e chama `POST /api/libras/blender/diagnostic-preview`. Esse endpoint executa Blender/MMS-Player e salva MP4 + JSON de preview como assets do projeto sem exigir aprovação linguística. Os nomes dos arquivos incluem `mms-diagnostic-not-libras-validated`.

Use um exemplo oficial do MMS-Player, como `MMS-examples/Duration-INDEX-X3.mms.csv`, para verificar se a instalação do Blender, o parser MMS, o dicionário e a renderização funcionam. O exemplo contém a glosa INDEX e é somente um teste do motor; não é um exemplo de tradução LIBRAS. O dicionário MMS instalado determina que movimento será exibido. Um dicionário de outra língua pode renderizar sinais dessa outra língua.

O modo diagnóstico não passa pelo gate de composição LIBRAS e não pode ser usado para inferir correção linguística. Para verificar se uma tradução produz sinais incorretos, é necessário usar um dicionário de clipes LIBRAS real e licenciado, mapear cada glosa ao sinal correto, renderizar a sequência e pedir revisão a pessoas surdas nativas. O MMS-Player é sintetizador de sequência, não avaliador semântico da tradução.

## Treinamento neural real

O script `tools/libras/train_ptbr_libras.py` usa por padrão `Helsinki-NLP/opus-mt-pt-gl` como inicialização. Esse checkpoint é Português→Galego, não LIBRAS. O fine-tuning ensina o modelo a gerar a representação de glosas presente no corpus. O checkpoint final só é um modelo experimental de texto→glosa; não gera pose, clipe ou animação.

1. Obtenha o CSV autorizado `pt-br2libras-gloss` e confira o cabeçalho `pt-br,libras-gloss`, a licença, a atribuição e se os pares realmente contêm anotações LIBRAS revisadas.
2. Instale PyTorch adequado à sua CPU/CUDA e as dependências: `pip install -r tools/libras/requirements-training.txt`.
3. Execute o fine-tuning:
   ```bash
   python tools/libras/train_ptbr_libras.py --csv data/libras/pt-br2libras-gloss.csv --output models/libras-neural --license "CC BY-SA 4.0"
   ```
4. O script agrupa ocorrências da mesma frase-fonte no mesmo split, separando aproximadamente 80% treino, 10% validação e 10% teste. O checkpoint e o manifesto ficam em `models/libras-neural/checkpoint` e `model-manifest.json`; o teste reservado fica em `heldout-test.jsonl`.
5. Avalie sem treinar no conjunto de teste:
   ```bash
   python tools/libras/evaluate_ptbr_libras.py --test models/libras-neural/heldout-test.jsonl --checkpoint models/libras-neural/checkpoint --output models/libras-neural/evaluation-metrics.json
   ```
6. Faça avaliação humana cega por revisores surdos nativos e profissionais fluentes. Registre adequação linguística, gramática, omissões, acréscimos, negação, perguntas, classificadores, referências espaciais, expressões não manuais, variações regionais e consistência das glosas. BLEU/chrF são apenas métricas auxiliares.
7. Só depois de avaliar o checkpoint e registrar revisão humana no manifesto o runtime local habilita inferência. A aprovação hoje é um registro declaratório no app, não certificação independente.

O script não executa treinamento automaticamente quando o usuário importa o CSV: é necessário executar o comando no ambiente de ML, com espaço em disco, memória e hardware suficientes. Não há checkpoint LIBRAS pré-treinado ou pesos treinados incluídos no repositório. O modelo OPUS-MT tem decoder/tokenizador treinado para galego; por isso, compare este baseline com outras inicializações seq2seq e com um baseline de geração de glosas antes de decidir que é o melhor ponto de partida. Não use os scores originais Português→Galego como medida de qualidade LIBRAS.

## Integrações avaliadas

### VLibras e execução local

O catálogo governamental documenta operações de dicionário (`/signs`), texto→glosa (`/translate`) e glosa→vídeo (`/video`), mas é uma referência antiga de API e não prova disponibilidade/contrato atual. Os termos oficiais atualizados em 27/08/2026 restringem a suíte a acessibilidade digital pontual e classificam usos que extrapolem essa finalidade como não autorizados; a página do Governo também desaconselha uso substitutivo em produções audiovisuais. Portanto, o MultiAI não envia textos nem usa avatar/saídas VLibras na produção de vídeos sem autorização escrita do mantenedor. A existência de código histórico GPL-3.0 no Acervo de Software Público não prova que o pacote atual, modelos, dicionário e avatar possam ser redistribuídos ou usados comercialmente. Execução local permanece uma investigação separada: exige selecionar um release mantido, auditar dependências/modelos/assets, verificar compatibilidade de SO e obter autorização para uso audiovisual.

- **VLibras:** ainda não conectado como provedor de produção. A suíte oficial possui player e serviços, mas termos, endpoints de tradução, uso em produção audiovisual, disponibilidade de pacote local e direitos de avatar/dicionário precisam de validação por componente. Não há fallback automático para serviço remoto.
- **Animics (MIT):** referência de arquitetura para Script Mode (BML/SiGML), Keyframe Mode, IK, morph targets e retargeting. Os bancos incluídos são NGT/LSF-CH, não LIBRAS. Nenhum código ou banco Animics é incorporado neste estágio; compatibilidade requer exportar o rig MultiAI e comparar hierarquia, nomes, orientação, unidades, bind pose, dedos e morph targets.
- **MMS-Player (GPL-3.0):** CSV MMS já é exportado. O renderizador Blender é uma integração externa opcional. O repositório é protótipo de pesquisa e o formato/dicionário de sinais instalado deve ser verificado. Não assumir que os sinais de exemplo são LIBRAS.
- **SignAvatars/MANO:** referências de pesquisa para movimentos SMPL-X/MANO; não presumir linguagem LIBRAS nem direitos comerciais. A conversão para o rig do MultiAI exige calibração, normalização de coordenadas, retargeting e validação temporal.

## Contrato de compatibilidade do rig

Foi adicionado `tools/libras/inspect_avatar_rig.py`, que importa GLB/GLTF via Blender e reporta ombros, cotovelos, punhos/mãos, dedos articulados, tronco/cabeça e morph targets faciais. Execute `blender --background --python tools/libras/inspect_avatar_rig.py -- --input avatar.glb --output rig-report.json`. O resultado `compatible-candidate` é apenas um preflight estrutural: ainda exige mapeamento explícito de ossos/eixos, pose neutra, testes de IK, colisões dos dedos, morph targets e validação com clipes LIBRAS.

Antes de habilitar retargeting, registrar:
- hierarquia e nomes de ossos de ombro, clavícula, braço, antebraço, pulso, palma e cada falange;
- pose neutra/bind pose, escala, eixos locais e unidade de comprimento;
- IK de braço/mão e limites articulares;
- face blendshapes/AUs para sobrancelhas, olhos/olhar, bochechas, boca/mouthing e mandíbula;
- sincronização de marcadores não manuais com segmentos e áudio;
- cobertura de animação, colisões entre dedos e continuidade entre sinais.

A validação de metadados do manifesto não substitui uma comparação geométrica do rig. O adaptador só deve ser habilitado após teste com clipes aprovados por revisores surdos nativos.

## Composição

A exportação MMS é intermediária. O backend chama a CLI documentada do MMS-Player com Blender 4.2.23 LTS, `main.py`, dicionário local, `--use-relative-time`, `--export-mp4` e `--export-preview-json`. Configure `BLENDER_BIN`, `MMS_PLAYER_MAIN` e `MMS_DICTIONARY_DIR`. O vídeo e o JSON de animação são armazenados como assets do projeto. O JSON contém transformações e blendshapes do personagem do MMS-Player; o retargeting para o avatar GLB do MultiAI ainda não está implementado. Revisão linguística humana aprovada é obrigatória antes do render e da composição audiovisual.

## Upgrade do rig do avatar MultiAI (v2)

O script \`tools/libras/upgrade_avatar_rig.py\` gera uma cópia atualizada do avatar sem substituir a malha original. Ele adiciona:
- cinco ossos metacarpais independentes por mão, entre punho/palma e a base de cada dedo;
- transferência parcial e localizada dos pesos de skinning da palma para o metacarpo mais próximo, mantendo a maior parte da influência original;
- um controle não deformável de abdução/adução (splay) para cada dedo;
- eixos locais alinhados heuristicamente ao plano da palma, com cálculo em espaço mundial e conversão explícita para o espaço local do armature (normal transformada pela transposta da matriz linear);
- alvos e polos IK para cada braço, com constraints Blender de dois segmentos;
- clipes técnicos de calibração: mão aberta, mão relaxada, punho fechado, indicador apontado e teste de estresse de oposição do polegar;\n- transferência de pesos com raio adaptado à largura da palma e ao comprimento médio dos metacarpos, em vez de um limite fixo para todos os avatares;\n- amostragem forçada das animações ao exportar para glTF, para preservar keyframes avaliados, não constraints IK;\n- clipe de movimento de alvos IK para testar a exportação de keyframes do braço.

Execute no ambiente que possui Blender 4.x e o avatar original:

\`\`\`bash
blender --background --python tools/libras/upgrade_avatar_rig.py -- --input avatar3d.glb --output avatar3d-libras-v2.glb --report avatar3d-libras-v2-report.json
\`\`\`

O script reabre o GLB exportado e confere se os novos ossos sobreviveram à exportação. Use o arquivo de saída como novo asset do avatar; mantenha o original como backup até concluir os testes visuais.

**Limitações técnicas importantes**
- O glTF/GLB não possui suporte nativo para constraints IK do Blender. O rig contém alvos e polos para autoria no Blender, e o visualizador Three.js usa `src/lib/libras-ik.ts` para resolver IK de dois segmentos durante o preview. O script solicita amostragem forçada das animações e inclui um clipe de movimento dos alvos IK para exercitar o bake em keyframes. O clipe exportado deve ser reproduzido em outro player glTF para confirmar o resultado; outros players não executarão o solver do MultiAI.
- Os clipes gerados são poses de calibração do rig, não um dicionário de sinais e não animações LIBRAS prontas/validadas. Não associe essas poses a palavras ou glosas.
- O alinhamento dos eixos é uma estimativa geométrica baseada na pose atual. Foi corrigida a mistura de coordenadas mundo/local e aplicada a transformação correta de normais para o roll local. O clipe `LIBRAS_RIG_ThumbOpposition_Calibration` estressa os eixos do polegar; confirme flexão, extensão, oposição, abertura entre dedos e colisões em Blender. O clipe não certifica anatomia nem substitui inspeção visual.
- A transferência de pesos é conservadora e parcial, agora com raio relativo à escala do avatar. O relatório registra o raio usado e a quantidade de vértices transferidos por metacarpo. Inspecione a malha em modo Weight Paint e em poses extremas; ajuste manualmente regiões de transição se houver pinçamento, volume excessivo ou deformação da palma. A inspeção visual continua necessária e não é substituída pela checagem estrutural.
- A aprovação para produção exige testes com vídeos de referência e revisão de pessoas surdas nativas e profissionais fluentes em LIBRAS.

O clipe `LIBRAS_RIG_ThumbOpposition_Calibration` é exclusivamente um teste técnico de amplitude do polegar. O clipe `LIBRAS_RIG_ArmIK_Bake_Calibration` verifica o caminho de exportação por keyframes. Nenhum deles é um sinal de palavra em LIBRAS.

**Estado da palavra de teste:** ainda não foi criada. Os cinco vídeos previamente catalogados (`signer_001` a `signer_005`) não têm uma palavra/glosa nem timecode associado no manifesto recuperado, e os arquivos brutos não estão no repositório. Para criar uma única animação de palavra sem validação humana, é necessário fornecer o vídeo-fonte específico e a palavra/glosa com seu intervalo temporal. O resultado será marcado explicitamente como `not_human_validated`, separado do dicionário de produção e bloqueado para composição final.O relatório JSON registra ossos adicionados, transferências de pesos, eixos estimados, ações exportadas e avisos. A presença dos controles é um preflight estrutural, não uma certificação anatômica ou linguística.


## Sinal de referência: “Difícil” (amostra experimental)

Foi adicionada ao visualizador a opção **Carregar sinal Difícil · experimental**, com keyframes em `src/lib/libras-signs.ts`. A amostra foi criada a partir do vídeo fornecido nesta conversa:

- Arquivo de origem: `1000040310.mp4` (não é copiado para o repositório).
- SHA-256: `b3153f5239314d549a527c628d9c9eb48534e9979818d32c75f686b68b034adf`.
- Duração: 3,237 s; 1920×1080; 29,97 fps.
- Sequência visual observada: preparação neutra; elevação da mão direita com indicador estendido; aproximação à região da sobrancelha/testa; pequeno deslocamento da mão junto à região superior do rosto; descida e retorno ao repouso.
- O vídeo exibe o rótulo “Difícil”, usado como identificação fornecida no próprio material.

O preset contém 7 poses temporais (frames 1–97 a 30 fps), deslocamento experimental do alvo IK da mão direita e flexão aproximada dos dedos. A sequência é reproduzível no viewport quando um avatar com os nomes de ossos do perfil MultiAI está carregado. A opção é isolada do dicionário e da tradução texto→glosa.

**Limitações e estado de validação:** os quadros de vídeo não fornecem coordenadas 3D, orientação articular nem landmarks de profundidade. Por isso, os deslocamentos e ângulos do preset são aproximações de autoria, não uma reconstrução cinemática medida. Os eixos locais do avatar ainda precisam de calibração visual; confirme mão direita/esquerda, orientação da palma, contato/posição em relação ao rosto, flexão de cada falange, cotovelo e ausência de colisões. O preset está marcado como `not_human_validated`: não foi aprovado por pessoa surda nativa/profissional fluente, não deve ser apresentado como tradução LIBRAS validada e permanece bloqueado para composição final/produção. O rótulo no vídeo não substitui validação linguística independente.
