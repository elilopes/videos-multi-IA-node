# LIBRAS: dicionário, rig, retargeting e composição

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
