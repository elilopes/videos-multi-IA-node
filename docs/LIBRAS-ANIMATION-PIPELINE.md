# LIBRAS: dicionário, rig, retargeting e composição

## Integrações avaliadas

- **VLibras:** ainda não conectado como provedor de produção. A suíte oficial possui player e serviços, mas termos, endpoints de tradução, uso em produção audiovisual, disponibilidade de pacote local e direitos de avatar/dicionário precisam de validação por componente. Não há fallback automático para serviço remoto.
- **Animics (MIT):** referência de arquitetura para Script Mode (BML/SiGML), Keyframe Mode, IK, morph targets e retargeting. Os bancos incluídos são NGT/LSF-CH, não LIBRAS. Nenhum código ou banco Animics é incorporado neste estágio; compatibilidade requer exportar o rig MultiAI e comparar hierarquia, nomes, orientação, unidades, bind pose, dedos e morph targets.
- **MMS-Player (GPL-3.0):** CSV MMS já é exportado. O renderizador Blender é uma integração externa opcional. O repositório é protótipo de pesquisa e o formato/dicionário de sinais instalado deve ser verificado. Não assumir que os sinais de exemplo são LIBRAS.
- **SignAvatars/MANO:** referências de pesquisa para movimentos SMPL-X/MANO; não presumir linguagem LIBRAS nem direitos comerciais. A conversão para o rig do MultiAI exige calibração, normalização de coordenadas, retargeting e validação temporal.

## Contrato de compatibilidade do rig

Antes de habilitar retargeting, registrar:
- hierarquia e nomes de ossos de ombro, clavícula, braço, antebraço, pulso, palma e cada falange;
- pose neutra/bind pose, escala, eixos locais e unidade de comprimento;
- IK de braço/mão e limites articulares;
- face blendshapes/AUs para sobrancelhas, olhos/olhar, bochechas, boca/mouthing e mandíbula;
- sincronização de marcadores não manuais com segmentos e áudio;
- cobertura de animação, colisões entre dedos e continuidade entre sinais.

A validação de metadados do manifesto não substitui uma comparação geométrica do rig. O adaptador só deve ser habilitado após teste com clipes aprovados por revisores surdos nativos.

## Composição

A exportação MMS é intermediária. O render Blender requer uma instalação Blender, um dicionário compatível e um adapter Python externo explicitamente auditado que exponha `render_mms_sequence(job)`. A implementação atual falha de forma segura se esse adapter não estiver configurado. Revisão linguística humana aprovada é obrigatória antes do render e da composição audiovisual.
